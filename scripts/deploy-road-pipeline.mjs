/**
 * 도로 링크 파이프라인 전체 자동 배포 및 검증 스크립트
 */
import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");

const TOKEN = process.env.SUPABASE_ACCESS_TOKEN;
const REF = process.env.PROJECT_REF || "uiicojusesssaqurlnos";

if (!TOKEN) {
  console.error("SUPABASE_ACCESS_TOKEN 이 필요합니다.");
  process.exit(1);
}

async function runSql(query, label = "") {
  process.stdout.write(`▶ ${label} … `);
  const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ query }),
  });

  const text = await res.text();
  if (res.ok) {
    console.log("성공");
    try {
      return { ok: true, data: JSON.parse(text) };
    } catch {
      return { ok: true, text };
    }
  } else {
    console.log(`실패 (HTTP ${res.status})`);
    console.error("  " + text.slice(0, 500));
    return { ok: false, status: res.status, text };
  }
}

async function main() {
  console.log("==========================================");
  console.log("  도로 링크 데이터베이스 자동 배포 시작");
  console.log("==========================================\n");

  // 1. 테이블 및 RPC 생성
  const migration1 = readFileSync(
    resolve(ROOT, "supabase/migrations/20260817000000_road_link.sql"),
    "utf8",
  );
  const r1 = await runSql(migration1, "1. road_link 테이블 및 RPC 함수 생성");
  if (!r1.ok) process.exit(1);

  // 2. 분할된 도로 링크 데이터 적재 (Part 1 ~ Part 6)
  for (let i = 1; i <= 6; i++) {
    const partFile = resolve(ROOT, `scripts/out/parts/road-links-part${i}.sql`);
    if (!existsSync(partFile)) {
      console.error(`파일 없음: ${partFile}`);
      process.exit(1);
    }
    const partSql = readFileSync(partFile, "utf8");
    const rPart = await runSql(partSql, `2.${i} 도로 링크 데이터 적재 Part ${i}/6`);
    if (!rPart.ok) process.exit(1);
  }

  // 3. 도로 링크 위험도 공간 가중평균 점수 계산
  const migration2 = readFileSync(
    resolve(ROOT, "supabase/migrations/20260817000001_score_road_links.sql"),
    "utf8",
  );
  const r3 = await runSql(migration2, "3. 도로 링크 위험도 점수 계산 배치 실행");
  if (!r3.ok) process.exit(1);

  // 4. 검증 쿼리 실행
  console.log("\n==========================================");
  console.log("  배포 결과 검증");
  console.log("==========================================\n");

  const check1 = await runSql(
    `select count(*) as total_links, count(score) as scored_links, round(avg(score), 1) as avg_score from public.road_link;`,
    "적재 및 점수 계산 통계 확인",
  );
  if (check1.ok) {
    console.log("  결과:", JSON.stringify(check1.data));
  }

  const check2 = await runSql(
    `select link_id, name, highway, score, confidence from public.road_link where score is not null order by score desc limit 5;`,
    "위험도 상위 5개 도로 링크 확인",
  );
  if (check2.ok) {
    console.log("  TOP 5 도로:", JSON.stringify(check2.data, null, 2));
  }

  const check3 = await runSql(
    `select count(*) from public.links_in_view(37.40, 127.10, 37.45, 127.15, 15, 1500);`,
    "links_in_view() RPC 동작 확인",
  );
  if (check3.ok) {
    console.log("  RPC 반환 링크 수:", JSON.stringify(check3.data));
  }

  console.log("\n✓ 모든 데이터 적재 및 검증이 완료되었습니다!");
}

main().catch((err) => {
  console.error("오류 발생:", err);
  process.exit(1);
});
