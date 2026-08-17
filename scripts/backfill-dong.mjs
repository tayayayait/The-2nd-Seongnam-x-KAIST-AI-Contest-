/**
 * 격자 행정동 재매핑 — 계획서 F5
 *
 * 문제: 시드 마이그레이션이 risk_grid.gu / dong을 **위도 밴드로 가짜 배정**한다.
 *       실제 성남시 수정구·중원구·분당구는 위도로 나뉘지 않는다.
 *       예) 격자 SN-1216은 실제로 중원구 성남동인데 시드는 상대원동으로 넣는다.
 *
 * 해결: 각 격자 중심 좌표를 네이버 Reverse Geocoding으로 조회해 실제
 *       시군구·행정동을 얻고, UPDATE SQL을 생성한다.
 *
 * 실행:
 *   node scripts/backfill-dong.mjs
 *   → scripts/out/backfill-dong.sql 생성 → Supabase에서 실행
 *
 * 왜 직접 UPDATE하지 않는가: risk_grid는 anon에게 SELECT만 허용된다(RLS).
 * 쓰기는 service_role만 가능하므로, 검토 가능한 SQL로 뽑아 사람이 적용한다.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");

/** .env를 최소 파싱한다. 의존성을 추가하지 않기 위해 직접 읽는다. */
function loadEnv() {
  const raw = readFileSync(resolve(ROOT, ".env"), "utf8");
  const env = {};
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?([^"]*)"?\s*$/);
    if (m) env[m[1]] = m[2];
  }
  return env;
}

const env = loadEnv();
const KEY_ID = env.VITE_NAVER_MAP_KEY_ID;
const KEY_SECRET = env.NAVER_MAP_CLIENT_SECRET;
const SUPABASE_URL = env.VITE_SUPABASE_URL;
const SUPABASE_KEY = env.VITE_SUPABASE_PUBLISHABLE_KEY;

if (!KEY_ID || !KEY_SECRET) {
  console.error("VITE_NAVER_MAP_KEY_ID / NAVER_MAP_CLIENT_SECRET 이 .env에 없습니다.");
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 좌표 → { gu, dong }. 실패하면 null. */
async function reverseGeocode(lat, lng) {
  const url =
    `https://maps.apigw.ntruss.com/map-reversegeocode/v2/gc` +
    `?coords=${lng},${lat}&orders=admcode&output=json`;

  const res = await fetch(url, {
    headers: {
      "X-NCP-APIGW-API-KEY-ID": KEY_ID,
      "X-NCP-APIGW-API-KEY": KEY_SECRET,
    },
  });
  if (!res.ok) return null;

  const body = await res.json();
  const region = body?.results?.[0]?.region;
  if (!region) return null;

  // area2 = "성남시 중원구" → 뒤쪽 "중원구"만 취한다
  const area2 = region.area2?.name ?? "";
  const gu = area2.split(" ").filter(Boolean).pop() ?? "";
  const dong = region.area3?.name ?? "";

  if (!gu.endsWith("구") || !dong) return null;
  // 격자 bbox가 서울(강남·서초·송파)까지 걸친다. 성남시인지 명시적으로 판정한다.
  const inSeongnam = area2.startsWith("성남시");
  return { gu, dong, inSeongnam, area2 };
}

async function fetchGrid() {
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/risk_grid?select=cell_id,center_lat,center_lng,gu,dong&limit=2000`,
    { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` } },
  );
  if (!res.ok) throw new Error(`risk_grid 조회 실패: ${res.status}`);
  return res.json();
}

function sqlEscape(s) {
  return String(s).replace(/'/g, "''");
}

async function main() {
  const cells = await fetchGrid();
  console.log(`격자 ${cells.length}개 조회 완료. 역지오코딩 시작…`);

  const updates = [];
  const outside = []; // 성남시가 아닌 격자 (서울 강남·서초·송파 등)
  let changed = 0;
  let failed = 0;
  const outsideAreas = new Map();

  for (const [i, cell] of cells.entries()) {
    const result = await reverseGeocode(cell.center_lat, cell.center_lng);

    if (!result) {
      failed += 1;
    } else if (!result.inSeongnam) {
      // 격자 bbox가 서울까지 걸쳐 있다. 이 격자들은 제품 범위 밖이므로 지운다.
      // 남겨두면 §5.1 구 필터에 '강남구' 같은 항목이 뜨고,
      // §9.2 "성남시 밖" 판정과도 어긋난다.
      outside.push(cell.cell_id);
      outsideAreas.set(result.area2, (outsideAreas.get(result.area2) ?? 0) + 1);
    } else {
      if (result.gu !== cell.gu || result.dong !== cell.dong) changed += 1;
      updates.push(
        `UPDATE public.risk_grid SET gu='${sqlEscape(result.gu)}', ` +
          `dong='${sqlEscape(result.dong)}' WHERE cell_id='${sqlEscape(cell.cell_id)}';`,
      );
    }

    if ((i + 1) % 50 === 0) console.log(`  ${i + 1}/${cells.length}`);
    // 쿼터를 배려해 간격을 둔다. 480건이면 약 1분.
    await sleep(120);
  }

  const outDir = resolve(HERE, "out");
  mkdirSync(outDir, { recursive: true });
  const outPath = resolve(outDir, "backfill-dong.sql");

  const deleteStmt = outside.length
    ? [
        "",
        "-- 성남시 밖 격자 삭제. risk_score는 ON DELETE CASCADE로 함께 지워진다.",
        `DELETE FROM public.risk_grid WHERE cell_id IN (${outside
          .map((id) => `'${sqlEscape(id)}'`)
          .join(", ")});`,
      ]
    : [];

  writeFileSync(
    outPath,
    [
      "-- 격자 행정동 재매핑 (계획서 F5)",
      "-- 네이버 Reverse Geocoding 결과로 risk_grid.gu / dong을 실제 행정구역으로 교정하고,",
      "-- 격자 bbox가 서울까지 걸쳐 생긴 성남시 밖 격자를 제거한다.",
      `-- 생성: ${new Date().toISOString()}`,
      `-- 갱신 ${updates.length}행 (시드와 달랐던 격자 ${changed}개) / 삭제 ${outside.length}행 / 판정 실패 ${failed}행`,
      "",
      "BEGIN;",
      ...updates,
      ...deleteStmt,
      "COMMIT;",
      "",
    ].join("\n"),
    "utf8",
  );

  console.log(`\n완료: ${outPath}`);
  console.log(`  갱신 ${updates.length}행 (그중 시드와 달랐던 격자 ${changed}개)`);
  console.log(`  삭제 ${outside.length}행 — 성남시 밖`);
  for (const [area, n] of [...outsideAreas].sort((a, b) => b[1] - a[1])) {
    console.log(`      ${area}: ${n}`);
  }
  console.log(`  판정 실패 ${failed}행 (건드리지 않음)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
