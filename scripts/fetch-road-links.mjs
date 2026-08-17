/**
 * OSM Overpass에서 성남시 보행 관련 도로 링크를 수집한다 — Phase 5
 *
 * 출력: scripts/out/road-links.sql (INSERT 문)
 * 실행: node scripts/fetch-road-links.mjs
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";

const RAW = "scripts/out/road-links.raw.json";
const OUT = "scripts/out/road-links.sql";

/** Phase 1의 SEONGNAM_VIEW.bounds와 같은 값 */
const BBOX = { s: 37.31, w: 127.0, n: 37.52, e: 127.25 };

/**
 * 보행자가 실제로 통행하는 링크만 받는다.
 * motorway/trunk는 보행 불가라 제외한다.
 */
const QUERY = `
[out:json][timeout:180];
(
  way["highway"~"^(footway|path|pedestrian|living_street|residential|unclassified|tertiary|secondary|primary)$"]
     (${BBOX.s},${BBOX.w},${BBOX.n},${BBOX.e});
);
out geom;
`;

async function fetchOverpass() {
  const endpoints = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
  ];
  let lastErr;
  for (const ep of endpoints) {
    try {
      console.log(`Overpass 요청 중… (${ep})`);
      const res = await fetch(ep, {
        method: "POST",
        body: "data=" + encodeURIComponent(QUERY),
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": "SeongnamSafeWalk-DataPipeline/1.0 (github.com/seongnam-safewalk)",
        },
      });
      if (!res.ok) throw new Error(`Overpass ${res.status}: ${await res.text()}`);
      return await res.json();
    } catch (e) {
      lastErr = e;
      console.warn(`엔드포인트 ${ep} 실패:`, e.message);
    }
  }
  throw lastErr;
}

mkdirSync("scripts/out", { recursive: true });

let data;
if (existsSync(RAW)) {
  console.log("캐시 사용:", RAW);
  data = JSON.parse(readFileSync(RAW, "utf8"));
} else {
  data = await fetchOverpass();
  writeFileSync(RAW, JSON.stringify(data));
}

const escape = (s) => (s == null ? "null" : `'${String(s).replace(/'/g, "''")}'`);
const rows = [];

for (const el of data.elements) {
  if (el.type !== "way" || !el.geometry || el.geometry.length < 2) continue;

  // PostGIS LineString WKT — 경도 먼저
  const wkt = el.geometry.map((p) => `${p.lon} ${p.lat}`).join(",");

  rows.push(
    `(${el.id}, ${escape(el.tags?.name ?? null)}, ${escape(el.tags?.highway ?? null)}, ` +
      `st_setsrid(st_geomfromtext('LINESTRING(${wkt})'), 4326))`,
  );
}

const sql = `-- OSM 도로 링크 ${rows.length}건 (생성: ${new Date().toISOString()})
BEGIN;
truncate public.road_link;
insert into public.road_link (link_id, name, highway, geom) values
${rows.join(",\n")};
COMMIT;
`;

writeFileSync(OUT, sql);
console.log(
  `✓ ${OUT} — ${rows.length}개 링크, ${(Buffer.byteLength(sql) / 1024 / 1024).toFixed(1)}MB`,
);
