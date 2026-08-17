/**
 * OpenStreetMap 보행 인프라 수집 → 격자별 집계 (Overpass API)
 *
 * KOROAD 사고다발지역은 성남 격자의 6%만 덮는다. 사고가 없는 격자는
 * "안전한" 격자가 아니라 "모르는" 격자이므로, 보행환경 자체를 실측해
 * 나머지를 채운다. OSM은 보도·횡단보도·신호등·차도 등급·조명 태그를
 * 실제로 담고 있고 라이선스(ODbL)상 출처 표기로 사용할 수 있다.
 *
 * ⚠ Overpass는 **User-Agent가 없으면 429로 막는다.** 공개 인스턴스를
 *   쓰는 이상 연락처를 밝히는 것이 예의이기도 하다.
 *
 * 원본 지오메트리는 저장하지 않는다(수십 MB). 격자별 집계만 남긴다 —
 * 이 배치의 산출물은 격자 피처이고, 재현은 이 스크립트를 다시 돌리면 된다.
 *
 *   node scripts/ingest/fetch-osm.mjs
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

import {
  loadEnv,
  fetchGrid,
  makeCellLookup,
  writeRaw,
  sleep,
  distanceM,
  RAW_DIR,
} from "./lib/common.mjs";

const env = loadEnv();
const grid = await fetchGrid(env);
const cellAt = makeCellLookup(grid);
console.log(`격자 ${grid.length}개`);

/**
 * 공개 인스턴스는 부하에 따라 504(타임아웃)·429(쿼터)를 자주 낸다.
 * 한 곳만 보고 있으면 배치가 통째로 실패하므로 순환한다.
 */
const ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.osm.ch/api/interpreter",
];
const UA =
  "SeongnamSafeWalk/1.0 (pedestrian-safety civic service; +https://github.com/seongnam-safewalk)";

/** 격자 전체를 감싸는 bbox에 여유를 준다. 경계 격자의 도로가 잘리지 않게 한다. */
const PAD = 0.004;
const bbox = [
  Math.min(...grid.map((c) => c.min_lat)) - PAD,
  Math.min(...grid.map((c) => c.min_lng)) - PAD,
  Math.max(...grid.map((c) => c.max_lat)) + PAD,
  Math.max(...grid.map((c) => c.max_lng)) + PAD,
];

/**
 * bbox를 N×N 타일로 쪼갠다. 성남 전역을 한 번에 요청하면 Overpass가
 * 504로 끊는다(실측: 4분할에서도 차도·보행로 질의가 실패했다).
 * 타일이 작을수록 요청 수는 늘지만 각각이 확실히 끝난다.
 */
const TILES = 4;
function tiles([s, w, n, e]) {
  const out = [];
  for (let i = 0; i < TILES; i++) {
    for (let j = 0; j < TILES; j++) {
      out.push([
        s + ((n - s) * i) / TILES,
        w + ((e - w) * j) / TILES,
        s + ((n - s) * (i + 1)) / TILES,
        w + ((e - w) * (j + 1)) / TILES,
      ]);
    }
  }
  return out;
}

async function overpass(query, endpoint) {
  const body = `[out:json][timeout:120];(${query});out geom;`;
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": UA },
    body: "data=" + encodeURIComponent(body),
    signal: AbortSignal.timeout(180000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);

  const json = await res.json();

  /**
   * Overpass는 실패를 **200 + `remark`**로 돌려주는 경우가 있다.
   * elements만 보고 `[]`를 정상으로 받아들이면 그 타일이 통째로 비고,
   * 캐시에 박혀서 다음 실행에서도 복구되지 않는다. 명시적으로 잡아 던진다.
   */
  if (typeof json.remark === "string" && /error|timed out|runtime/i.test(json.remark)) {
    throw new Error(`remark: ${json.remark.slice(0, 80)}`);
  }
  return json.elements ?? [];
}

/**
 * 타일마다 같은 질의를 돌려 결과를 합친다.
 *
 * 타일 단위로 디스크에 캐시한다. Overpass는 언제든 끊길 수 있는데,
 * 캐시가 없으면 마지막 타일에서 실패했을 때 앞의 수십 분을 버리게 된다.
 * 재실행하면 남은 타일만 받는다.
 */
const CACHE_DIR = resolve(RAW_DIR, "osm-cache");
mkdirSync(CACHE_DIR, { recursive: true });

async function collect(layer, buildQuery) {
  const seen = new Map();
  const list = tiles(bbox);

  for (const [i, q] of list.entries()) {
    const cachePath = resolve(CACHE_DIR, `${layer}-${i}.json`);
    if (existsSync(cachePath)) {
      for (const el of JSON.parse(readFileSync(cachePath, "utf8"))) {
        seen.set(`${el.type}/${el.id}`, el);
      }
      continue;
    }

    const bb = q.map((v) => v.toFixed(5)).join(",");
    let elements = null;
    for (let attempt = 0; attempt < 6 && elements === null; attempt++) {
      const endpoint = ENDPOINTS[attempt % ENDPOINTS.length];
      try {
        const got = await overpass(buildQuery(bb), endpoint);

        /**
         * 빈 결과는 **다른 인스턴스로 한 번 더 확인한다.**
         *
         * Overpass는 실패를 200 + `remark`로 돌려주기도 하는데, remark 없이
         * 그냥 빈 배열만 오는 경우도 있다. 실제로 분당 남부 타일이 보행로 0건으로
         * 캐시돼 전체의 15%(778개)가 조용히 사라졌다. 빈 결과가 진짜인지
         * (산지·미개발지) 장애인지는 재조회로만 구분된다.
         */
        if (got.length === 0 && attempt < 3) {
          const confirm = await overpass(
            buildQuery(bb),
            ENDPOINTS[(attempt + 1) % ENDPOINTS.length],
          );
          if (confirm.length > 0) {
            elements = confirm;
            break;
          }
        }
        elements = got;
      } catch (e) {
        // 429는 쿼터라 시간을 줘야 풀린다. 504는 다른 인스턴스가 성공할 수 있다.
        const wait = String(e.message).includes("429") ? 20000 : 6000 * (attempt + 1);
        if (attempt === 5) throw new Error(`${layer} 타일 ${i}: ${e.message}`);
        console.log(`    타일 ${i} 재시도 ${attempt + 1}/5 (${e.message}) — ${wait / 1000}s 대기`);
        await sleep(wait);
      }
    }

    writeFileSync(cachePath, JSON.stringify(elements), "utf8");
    for (const el of elements) seen.set(`${el.type}/${el.id}`, el);
    process.stdout.write(`\r  ${layer}: 타일 ${i + 1}/${list.length} · 누적 ${seen.size}   `);
    await sleep(2000);
  }

  console.log(`\r  ${layer}: ${seen.size}개${" ".repeat(30)}`);
  return [...seen.values()];
}

/**
 * 타일을 나누지 않고 전역 bbox로 한 번에 받는다. 질의문의 `BBOX`를 치환한다.
 * 응답이 가벼운 노드 레이어용이다.
 */
async function collectWhole(layer, queryTemplate) {
  const cachePath = resolve(CACHE_DIR, `${layer}-all.json`);
  if (existsSync(cachePath)) {
    const cached = JSON.parse(readFileSync(cachePath, "utf8"));
    console.log(`  ${layer}: ${cached.length}개 (캐시)`);
    return cached;
  }

  const bb = bbox.map((v) => v.toFixed(5)).join(",");
  const query = queryTemplate.replace("BBOX", bb);

  let elements = null;
  for (let attempt = 0; attempt < 6 && elements === null; attempt++) {
    const endpoint = ENDPOINTS[attempt % ENDPOINTS.length];
    try {
      elements = await overpass(query, endpoint);
    } catch (e) {
      const wait = String(e.message).includes("429") ? 20000 : 6000 * (attempt + 1);
      if (attempt === 5) throw new Error(`${layer}: ${e.message}`);
      console.log(`    ${layer} 재시도 ${attempt + 1}/5 (${e.message}) — ${wait / 1000}s 대기`);
      await sleep(wait);
    }
  }

  writeFileSync(cachePath, JSON.stringify(elements), "utf8");
  console.log(`  ${layer}: ${elements.length}개`);
  await sleep(2000);
  return elements;
}

// ── 수집 ────────────────────────────────────────────────────────────────
// 차도: service(주차장 통로 등)는 뺀다. 보행 위험 판단의 대상이 아니고 수만 늘린다.
const roads = await collect(
  "차도",
  (bb) =>
    `way[highway~"^(motorway|trunk|primary|secondary|tertiary|residential|unclassified|living_street|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$"](${bb});`,
);
const footways = await collect(
  "보행로",
  (bb) => `way[highway~"^(footway|path|pedestrian|steps|cycleway)$"](${bb});`,
);

/**
 * 노드는 **타일을 나누지 않고** 전역 bbox로 한 번에 받는다.
 *
 * way와 달리 지오메트리가 없어 응답이 가볍고, `highway=crossing` 같은
 * 정확 매칭은 태그 인덱스를 그대로 타서 성남 전역도 한 번에 끝난다.
 * 반대로 `highway~"^(crossing|...)$"` 정규식으로 3종을 묶으면 인덱스를 못 타
 * 오히려 타일마다 타임아웃이 난다(실측: 노드 타일 3개에서 진행이 멈췄다).
 */
const crossings = await collectWhole("횡단보도", `node[highway=crossing](BBOX);`);
const signals = await collectWhole("신호등", `node[highway=traffic_signals](BBOX);`);
const lamps = await collectWhole("가로등", `node[highway=street_lamp](BBOX);`);

// ── 격자별 집계 ─────────────────────────────────────────────────────────
const feature = new Map(
  grid.map((c) => [
    c.cell_id,
    {
      cell_id: c.cell_id,
      road_len_m: 0,
      road_major_len_m: 0, // 간선(차량 속도가 높은 등급)
      road_no_sidewalk_len_m: 0, // sidewalk=no/none 으로 명시된 차도
      road_with_sidewalk_len_m: 0, // sidewalk=both/left/right/yes
      road_lit_yes_len_m: 0,
      road_lit_no_len_m: 0,
      footway_len_m: 0,
      sidewalk_len_m: 0, // footway=sidewalk 로 명시된 것
      steps_count: 0,
      crossing_count: 0,
      crossing_signal_count: 0,
      signal_count: 0,
      lamp_count: 0,
    },
  ]),
);

const MAJOR = new Set([
  "motorway",
  "trunk",
  "primary",
  "secondary",
  "motorway_link",
  "trunk_link",
  "primary_link",
]);

/**
 * way를 선분 단위로 쪼개 **중점이 속한 격자**에 길이를 더한다.
 *
 * 폴리곤 클리핑을 쓰지 않는 이유: 격자 한 변이 약 450m인데 OSM 선분은
 * 대개 수십 m다. 중점 배정의 오차가 격자 크기에 비해 작고, 클리핑을
 * 직접 구현했을 때 생길 버그가 더 위험하다.
 */
function addWayLength(way, apply) {
  const geom = way.geometry ?? [];
  for (let i = 1; i < geom.length; i++) {
    const a = geom[i - 1];
    const b = geom[i];
    const len = distanceM(a.lat, a.lon, b.lat, b.lon);
    if (len === 0) continue;
    const cell = cellAt((a.lat + b.lat) / 2, (a.lon + b.lon) / 2);
    if (!cell) continue;
    apply(feature.get(cell.cell_id), len);
  }
}

for (const way of roads) {
  const t = way.tags ?? {};
  const sw = (t.sidewalk ?? t["sidewalk:both"] ?? "").toLowerCase();
  const hasSidewalk = ["both", "left", "right", "yes", "separate"].includes(sw);
  const noSidewalk = ["no", "none"].includes(sw);
  const major = MAJOR.has(t.highway);

  addWayLength(way, (f, len) => {
    f.road_len_m += len;
    if (major) f.road_major_len_m += len;
    if (hasSidewalk) f.road_with_sidewalk_len_m += len;
    if (noSidewalk) f.road_no_sidewalk_len_m += len;
    if (t.lit === "yes") f.road_lit_yes_len_m += len;
    if (t.lit === "no") f.road_lit_no_len_m += len;
  });
}

for (const way of footways) {
  const t = way.tags ?? {};
  const isSidewalk = t.footway === "sidewalk";
  addWayLength(way, (f, len) => {
    f.footway_len_m += len;
    if (isSidewalk) f.sidewalk_len_m += len;
    if (t.lit === "yes") f.road_lit_yes_len_m += len;
    if (t.lit === "no") f.road_lit_no_len_m += len;
  });
  if (t.highway === "steps") {
    const first = way.geometry?.[0];
    const cell = first ? cellAt(first.lat, first.lon) : null;
    if (cell) feature.get(cell.cell_id).steps_count += 1;
  }
}

function addNode(node, key) {
  const cell = cellAt(node.lat, node.lon);
  if (cell) feature.get(cell.cell_id)[key] += 1;
}
for (const n of crossings) {
  addNode(n, "crossing_count");
  const c = n.tags?.crossing ?? "";
  if (c.includes("traffic_signals") || n.tags?.["crossing:signals"] === "yes") {
    addNode(n, "crossing_signal_count");
  }
}
for (const n of signals) addNode(n, "signal_count");
for (const n of lamps) addNode(n, "lamp_count");

const cells = [...feature.values()].map((f) => {
  const round = (v) => Math.round(v);
  return {
    ...f,
    road_len_m: round(f.road_len_m),
    road_major_len_m: round(f.road_major_len_m),
    road_no_sidewalk_len_m: round(f.road_no_sidewalk_len_m),
    road_with_sidewalk_len_m: round(f.road_with_sidewalk_len_m),
    road_lit_yes_len_m: round(f.road_lit_yes_len_m),
    road_lit_no_len_m: round(f.road_lit_no_len_m),
    footway_len_m: round(f.footway_len_m),
    sidewalk_len_m: round(f.sidewalk_len_m),
  };
});

const withRoad = cells.filter((c) => c.road_len_m > 0);
const stats = {
  수집: {
    차도: roads.length,
    보행로: footways.length,
    횡단보도: crossings.length,
    신호등: signals.length,
    가로등: lamps.length,
  },
  차도가_있는_격자: `${withRoad.length} / ${cells.length}`,
  보행로가_있는_격자: cells.filter((c) => c.footway_len_m > 0).length,
  횡단보도가_있는_격자: cells.filter((c) => c.crossing_count > 0).length,
  조명태그가_있는_격자: cells.filter((c) => c.road_lit_yes_len_m + c.road_lit_no_len_m > 0).length,
  차도_총연장_km: Math.round(cells.reduce((s, c) => s + c.road_len_m, 0) / 1000),
  보행로_총연장_km: Math.round(cells.reduce((s, c) => s + c.footway_len_m, 0) / 1000),
};

const path = writeRaw("osm-grid.json", {
  source: "OpenStreetMap contributors (ODbL 1.0) via Overpass API",
  endpoints: ENDPOINTS,
  bbox,
  stats,
  cells,
});

console.log(`\n저장: ${path}`);
console.log(JSON.stringify(stats, null, 1));
