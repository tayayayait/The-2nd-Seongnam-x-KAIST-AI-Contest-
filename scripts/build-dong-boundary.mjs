/**
 * 성남시 행정동 경계 GeoJSON을 앱이 쓸 최소 포맷으로 변환한다 — Phase 3
 *
 * 입력: scripts/in/skorea-submunicipalities-2018-geo.json
 * 출력: public/geo/seongnam-dong.json
 *
 * 출력 포맷:
 *   { "dongs": [ { "name": "판교동", "gu": "분당구", "ring": [[lat, lng], ...] }, ... ] }
 *
 * 실행: node scripts/build-dong-boundary.mjs
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname } from "node:path";

const SRC = "scripts/in/skorea-submunicipalities-2018-geo.json";
const OUT = "public/geo/seongnam-dong.json";
const REMOTE_URL =
  "https://raw.githubusercontent.com/southkorea/southkorea-maps/master/kostat/2018/json/skorea-submunicipalities-2018-geo.json";

/** 통계청 성남시 3개 구 코드 접두사: 31021(수정), 31022(중원), 31023(분당) */
const GU_CODE_MAP = {
  31021: "수정구",
  31022: "중원구",
  31023: "분당구",
};

/** GeoJSON 동 표기 → 앱/DB 표기 보정 매핑 (필요 시) */
const NAME_FIX = {
  구미1동: "구미동",
};

function pointToSegmentDist(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  if (dx === 0 && dy === 0) {
    return Math.hypot(p[0] - a[0], p[1] - a[1]);
  }
  const t = Math.max(
    0,
    Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)),
  );
  const projX = a[0] + t * dx;
  const projY = a[1] + t * dy;
  return Math.hypot(p[0] - projX, p[1] - projY);
}

function simplifyOpen(points, tolerance) {
  if (points.length <= 2) return points;
  let maxDist = 0;
  let index = 0;
  const a = points[0];
  const b = points[points.length - 1];
  for (let i = 1; i < points.length - 1; i += 1) {
    const dist = pointToSegmentDist(points[i], a, b);
    if (dist > maxDist) {
      maxDist = dist;
      index = i;
    }
  }
  if (maxDist <= tolerance) return [points[0], points[points.length - 1]];
  return [
    ...simplifyOpen(points.slice(0, index + 1), tolerance).slice(0, -1),
    ...simplifyOpen(points.slice(index), tolerance),
  ];
}

function simplifyRing(ring, tolerance) {
  if (ring.length <= 3) return ring;
  const mid = Math.floor(ring.length / 2);
  const part1 = simplifyOpen(ring.slice(0, mid + 1), tolerance);
  const part2 = simplifyOpen(ring.slice(mid), tolerance);
  return [...part1.slice(0, -1), ...part2];
}

const TOLERANCE = 0.0001;

mkdirSync("scripts/in", { recursive: true });

let geoText;
if (existsSync(SRC)) {
  geoText = readFileSync(SRC, "utf8");
} else {
  console.log("읍면동 경계 GeoJSON 다운로드 중…", REMOTE_URL);
  const res = await fetch(REMOTE_URL);
  if (!res.ok) throw new Error(`다운로드 실패: ${res.status}`);
  geoText = await res.text();
  writeFileSync(SRC, geoText, "utf8");
}

const geo = JSON.parse(geoText);
const dongs = [];

for (const feature of geo.features) {
  const code = String(feature.properties.code ?? feature.properties.EMD_CD ?? "");
  const rawName = String(feature.properties.name ?? feature.properties.EMD_KOR_NM ?? "");

  // 구 판정: 5자리 접두사 확인
  let gu = "";
  for (const [prefix, guName] of Object.entries(GU_CODE_MAP)) {
    if (code.startsWith(prefix)) {
      gu = guName;
      break;
    }
  }

  if (!gu) continue;

  const dongName = NAME_FIX[rawName] ?? rawName;
  const { type, coordinates } = feature.geometry;
  const polygons = type === "Polygon" ? [coordinates] : coordinates;

  for (const poly of polygons) {
    const outer = simplifyRing(poly[0], TOLERANCE);
    const ring = outer.map(([lng, lat]) => [Number(lat.toFixed(6)), Number(lng.toFixed(6))]);
    dongs.push({
      name: dongName,
      gu,
      ring,
    });
  }
}

if (dongs.length === 0) {
  console.error("성남시 행정동 feature를 찾지 못했습니다.");
  process.exit(1);
}

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify({ dongs }));

const bytes = Buffer.byteLength(JSON.stringify({ dongs }));
console.log(`✓ ${OUT} — 동 ${dongs.length}개, ${(bytes / 1024).toFixed(1)}KB`);
