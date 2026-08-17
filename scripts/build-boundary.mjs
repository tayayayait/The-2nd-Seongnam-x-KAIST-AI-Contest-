/**
 * 성남시 행정경계 GeoJSON을 앱이 쓸 최소 포맷으로 변환한다.
 *
 * 입력:  scripts/in/skorea-municipalities-2018-geo.json (또는 자동 fetch)
 * 출력:  public/geo/seongnam.json
 *
 * 출력 포맷:
 *   { "rings": [ [ [lat, lng], ... ], ... ] }
 *
 * 실행: node scripts/build-boundary.mjs
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname } from "node:path";

const SRC = "scripts/in/skorea-municipalities-2018-geo.json";
const OUT = "public/geo/seongnam.json";
const REMOTE_URL =
  "https://raw.githubusercontent.com/southkorea/southkorea-maps/master/kostat/2018/json/skorea-municipalities-2018-geo.json";

/** 시군구 코드. 성남시 3개 구: 41131 수정 / 41133 중원 / 41135 분당 */
const SEONGNAM_CODES = new Set(["41131", "41133", "41135"]);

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

/** 닫힌 링에 대한 간소화 */
function simplifyRing(ring, tolerance) {
  if (ring.length <= 3) return ring;
  // 시작점과 끝점이 같으면 중간점을 찾아 두 개의 열린 호로 나눈 후 단순화
  const mid = Math.floor(ring.length / 2);
  const part1 = simplifyOpen(ring.slice(0, mid + 1), tolerance);
  const part2 = simplifyOpen(ring.slice(mid), tolerance);
  return [...part1.slice(0, -1), ...part2];
}

/** 약 10m. 위도 1° ≈ 111km 이므로 0.0001° ≈ 11m */
const TOLERANCE = 0.0001;

mkdirSync("scripts/in", { recursive: true });

let geoText;
if (existsSync(SRC)) {
  geoText = readFileSync(SRC, "utf8");
} else {
  console.log("시군구 경계 GeoJSON 다운로드 중…", REMOTE_URL);
  const res = await fetch(REMOTE_URL);
  if (!res.ok) throw new Error(`다운로드 실패: ${res.status}`);
  geoText = await res.text();
  writeFileSync(SRC, geoText, "utf8");
}

const geo = JSON.parse(geoText);
const rings = [];

for (const feature of geo.features) {
  const code = String(feature.properties.code ?? feature.properties.SIG_CD ?? "");
  const name = String(feature.properties.name ?? "");
  // 코드 또는 이름이 성남시 구인지 매칭
  const isSeongnam =
    SEONGNAM_CODES.has(code) ||
    name.includes("성남시") ||
    name.includes("수정구") ||
    name.includes("중원구") ||
    name.includes("분당구");
  if (!isSeongnam) continue;

  const { type, coordinates } = feature.geometry;
  const polygons = type === "Polygon" ? [coordinates] : coordinates;

  for (const poly of polygons) {
    const outer = simplifyRing(poly[0], TOLERANCE);
    rings.push(outer.map(([lng, lat]) => [Number(lat.toFixed(6)), Number(lng.toFixed(6))]));
  }
}

if (rings.length === 0) {
  console.error("성남시 feature를 찾지 못했습니다. properties를 확인하세요.");
  process.exit(1);
}

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify({ rings }));

const bytes = Buffer.byteLength(JSON.stringify({ rings }));
console.log(
  `✓ ${OUT} — 링 ${rings.length}개, 점 ${rings.flat().length}개, ${(bytes / 1024).toFixed(1)}KB`,
);
if (bytes > 120 * 1024) console.warn("⚠ 120KB 초과. TOLERANCE를 키우세요.");
