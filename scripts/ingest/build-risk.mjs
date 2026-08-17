/**
 * 실데이터 → 격자 위험도 산출 → 적용 SQL 생성
 *
 * 입력: data/raw/*.json (fetch-*.mjs 산출물)
 * 출력: scripts/out/real-data/*.sql  (순서대로 적용)
 *
 * 왜 SQL 파일로 뽑는가: risk_grid·risk_score는 anon에게 SELECT만 허용된다(RLS).
 * 쓰기는 service_role뿐이므로, **사람이 읽고 검토할 수 있는 SQL**로 내보내
 * 적용은 별도 단계로 분리한다. 점수를 바꾸는 일은 되돌리기 번거로우므로
 * 무엇이 바뀌는지 눈으로 보고 적용하는 편이 안전하다.
 *
 *   node scripts/ingest/build-risk.mjs
 *   node scripts/apply-sql.mjs scripts/out/real-data/*.sql
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { loadEnv, fetchGrid, makeCellLookup, readRaw, sqlEscape, ROOT } from "./lib/common.mjs";
import {
  BUDGET,
  UNMEASURED,
  MODEL_VERSION,
  PUBLISH_MIN_CONFIDENCE,
  scoreAccident,
  scoreSidewalk,
  scoreCrosswalk,
  scoreSlope,
  scoreSchoolZone,
  scoreLighting,
  combine,
} from "./model.mjs";

const env = loadEnv();
const grid = await fetchGrid(env);
const cellAt = makeCellLookup(grid);

const koroad = readRaw("koroad-accident.json");
const schoolzone = readRaw("schoolzone.json");
const osm = readRaw("osm-grid.json");
const elevation = readRaw("elevation.json");

console.log(
  `입력 — 격자 ${grid.length} · 사고 ${koroad.records.length} · 보호구역 ${schoolzone.records.length} · OSM ${osm.cells.length} · 표고 ${elevation.cells.length}`,
);

const osmBy = new Map(osm.cells.map((c) => [c.cell_id, c]));
const elevBy = new Map(elevation.cells.map((c) => [c.cell_id, c]));

// ── 사고 폴리곤을 격자에 배분 ───────────────────────────────────────────
/**
 * KOROAD는 반경 100m 폴리곤을 준다(계획서 F1). 격자 한 변이 약 450m라
 * 폴리곤이 두 격자에 걸치는 경우가 실제로 있다.
 *
 * 폴리곤 꼭짓점이 어느 격자에 떨어지는지 세어 **비율대로 나눠 준다.**
 * 원에 가까운 도형이라 꼭짓점 분포가 면적 분포의 좋은 근사가 된다.
 * 중심점 하나로 몰아주면 경계에 걸친 사고가 이웃 격자에서 사라진다.
 */
function distribute(geomJson) {
  let geom;
  try {
    geom = JSON.parse(geomJson);
  } catch {
    return new Map();
  }

  /**
   * KOROAD는 Polygon과 **MultiPolygon을 섞어서** 준다(성남 93건 중 2건).
   * Polygon이라고 단정하고 `coordinates[0]`을 읽으면 MultiPolygon에서는
   * 좌표가 아니라 링 배열이 나와 조용히 매핑에 실패한다.
   * 외곽 링만 모은다 — 내부 구멍은 반경 100m 원형에서 의미가 없다.
   */
  const rings =
    geom?.type === "MultiPolygon"
      ? (geom.coordinates ?? []).map((poly) => poly?.[0] ?? [])
      : [geom?.coordinates?.[0] ?? []];

  const hits = new Map();
  for (const [lng, lat] of rings.flat()) {
    const cell = cellAt(lat, lng);
    if (!cell) continue;
    hits.set(cell.cell_id, (hits.get(cell.cell_id) ?? 0) + 1);
  }
  const total = [...hits.values()].reduce((a, b) => a + b, 0);
  if (total === 0) return new Map();
  return new Map([...hits].map(([id, n]) => [id, n / total]));
}

const maxYear = Math.max(...koroad.records.map((r) => r.year));
const minYear = Math.min(...koroad.records.map((r) => r.year));
const accidentBy = new Map(grid.map((c) => [c.cell_id, []]));
let accidentOutside = 0;

for (const rec of koroad.records) {
  const share = distribute(rec.geom_json);
  if (share.size === 0) {
    // 폴리곤이 격자 밖이면 중심 좌표로 한 번 더 시도한다.
    const c = cellAt(rec.lat, rec.lng);
    if (c) accidentBy.get(c.cell_id).push({ ...rec, weight: 1 });
    else accidentOutside += 1;
    continue;
  }
  for (const [cellId, w] of share) {
    accidentBy.get(cellId).push({
      ...rec,
      weight: w,
      occrrnc_cnt: rec.occrrnc_cnt * w,
      caslt_cnt: rec.caslt_cnt * w,
      dth_dnv_cnt: rec.dth_dnv_cnt * w,
      se_dnv_cnt: rec.se_dnv_cnt * w,
    });
  }
}

// ── 어린이보호구역을 격자에 배분 ────────────────────────────────────────
const schoolBy = new Map(grid.map((c) => [c.cell_id, []]));
let schoolOutside = 0;
for (const z of schoolzone.records) {
  const c = cellAt(z.lat, z.lng);
  if (c) schoolBy.get(c.cell_id).push(z);
  else schoolOutside += 1;
}

console.log(
  `격자 밖 — 사고 ${accidentOutside}건 · 보호구역 ${schoolOutside}건 (격자가 성남 전역을 덮지 않는다)`,
);

// ── 격자별 산출 ─────────────────────────────────────────────────────────
const EMPTY_OSM = {
  road_len_m: 0,
  road_major_len_m: 0,
  road_no_sidewalk_len_m: 0,
  road_with_sidewalk_len_m: 0,
  road_lit_yes_len_m: 0,
  road_lit_no_len_m: 0,
  footway_len_m: 0,
  sidewalk_len_m: 0,
  steps_count: 0,
  crossing_count: 0,
  crossing_signal_count: 0,
  signal_count: 0,
  lamp_count: 0,
};

/** 실제 수치를 담은 근거 문장. 단정적 표현을 피하고 관측값만 적는다. */
function buildReasoning(cell, factors, result) {
  const parts = [];
  const a = factors.accident;

  if (a.spots > 0) {
    const death = a.death >= 1 ? `, 사망 ${Math.round(a.death)}명` : "";
    parts.push(
      `최근 ${minYear}~${maxYear}년 보행자 사고다발지역 ${a.spots}곳이 포함됩니다(사고 ${Math.round(a.occrrnc)}건${death}).`,
    );
  } else if (a.spotsTouching > 0) {
    // 폴리곤이 이웃 격자에서 조금 넘어온 경우. "포함"이라고 쓰면 사실보다 세다.
    parts.push(`인접 사고다발지역 ${a.spotsTouching}곳의 경계가 이 구간에 일부 걸칩니다.`);
  } else {
    parts.push("보행자 사고다발지역 지정 이력은 없습니다.");
  }

  const s = factors.sidewalk;
  if (s.evidence && s.roadKm > 0) {
    parts.push(
      `차도 ${s.roadKm}km 대비 보행로 ${s.footwayKm}km로 보차 분리 비율은 ${s.provisionRatio}입니다.`,
    );
  }

  const c = factors.crosswalk;
  if (c.evidence && c.crossings !== undefined) {
    parts.push(`횡단보도는 차도 1km당 ${c.perKm}개(총 ${c.crossings}개)입니다.`);
  }

  const sl = factors.slope;
  if (sl.evidence) parts.push(`평균 경사는 ${sl.meanSlopePct}%입니다.`);

  const sz = factors.school_zone;
  if (sz.count > 0) {
    const w = sz.minWidthM ? `(최소 도로폭 ${sz.minWidthM}m)` : "";
    parts.push(`어린이보호구역 ${sz.count}곳이 있습니다${w}.`);
  }

  const li = factors.lighting;
  parts.push(
    li.evidence
      ? `조명 미설치 표기 구간 비율은 ${li.darkRatio}입니다.`
      : "야간 조도는 근거 데이터가 부족해 평가하지 않았습니다.",
  );

  if (result.confidence < PUBLISH_MIN_CONFIDENCE) {
    parts.push("근거 데이터가 부족해 종합 위험도를 산출하지 않았습니다.");
  }

  return parts.join(" ");
}

const rows = [];
const featureRows = [];

for (const cell of grid) {
  const f = { ...EMPTY_OSM, ...(osmBy.get(cell.cell_id) ?? {}) };
  const e = elevBy.get(cell.cell_id) ?? null;
  const acc = accidentBy.get(cell.cell_id) ?? [];
  const sz = schoolBy.get(cell.cell_id) ?? [];

  const factors = {
    accident: scoreAccident(acc, maxYear),
    sidewalk: scoreSidewalk(f),
    crosswalk: scoreCrosswalk(f),
    slope: scoreSlope(e),
    school_zone: scoreSchoolZone(sz),
    lighting: scoreLighting(f),
  };

  const result = combine(factors);

  // §9.4 — 근거가 모자라면 점수를 내보내지 않는다.
  // 낮은 confidence만 붙여 내보내면 화면 어딘가에서 숫자가 새어 나간다.
  const publish = result.confidence >= PUBLISH_MIN_CONFIDENCE;

  rows.push({
    cell,
    score: publish ? result.score : null,
    scoreNight: publish ? result.scoreNight : null,
    confidence: result.confidence,
    components: result.components,
    reasoning: buildReasoning(cell, factors, result),
    /**
     * 행마다 남기는 것은 **이 격자에만 해당하는 사실**뿐이다.
     * 배점표·미측정 요인 같은 모델 상수를 410행에 복사하면 SQL이 두 배가 되고,
     * 모델을 고칠 때 행마다 손대야 한다. 모델 정의는 `model_version`이 가리키고
     * 실물은 scripts/ingest/model.mjs 한 곳에 있다.
     */
    sources: {
      night: result.nightBasis,
      accident: {
        source: "도로교통공단 사고다발지역",
        years: `${minYear}~${maxYear}`,
        spots: factors.accident.spots ?? 0,
        occrrnc: Math.round(factors.accident.occrrnc ?? 0),
        death: Math.round(factors.accident.death ?? 0),
        evidence: factors.accident.evidence,
      },
      sidewalk: {
        source: "OpenStreetMap",
        evidence: factors.sidewalk.evidence,
        why: factors.sidewalk.why,
      },
      crosswalk: {
        source: "OpenStreetMap",
        evidence: factors.crosswalk.evidence,
        why: factors.crosswalk.why,
      },
      slope: {
        source: "SRTM 30m",
        evidence: factors.slope.evidence,
        meanSlopePct: factors.slope.meanSlopePct,
      },
      school_zone: {
        source: "공공데이터포털 어린이보호구역",
        evidence: factors.school_zone.evidence,
        count: factors.school_zone.count ?? 0,
      },
      lighting: {
        source: "OpenStreetMap lit",
        evidence: factors.lighting.evidence,
        why: factors.lighting.why,
      },
    },
  });

  const accAgg = acc.reduce(
    (s, r) => ({
      occ: s.occ + r.occrrnc_cnt,
      cas: s.cas + r.caslt_cnt,
      dth: s.dth + r.dth_dnv_cnt,
      se: s.se + r.se_dnv_cnt,
      year: Math.max(s.year, r.year),
    }),
    { occ: 0, cas: 0, dth: 0, se: 0, year: 0 },
  );

  featureRows.push({
    cell_id: cell.cell_id,
    ...f,
    mean_slope_pct: e?.mean_slope_pct ?? null, // 점수에 쓰는 대표값
    max_slope_pct: e?.max_slope_pct ?? null, // 참고용
    relief_m: e?.relief_m ?? null,
    mean_elev_m: e?.mean_elev_m ?? null,
    accident_spots: factors.accident.spots ?? 0,
    accident_occrrnc: Math.round(accAgg.occ),
    accident_caslt: Math.round(accAgg.cas),
    accident_death: Math.round(accAgg.dth),
    accident_severe: Math.round(accAgg.se),
    accident_recent_year: accAgg.year || null,
    school_zone_count: sz.length,
    school_zone_min_width_m:
      sz
        .map((z) => z.road_width_m)
        .filter((w) => w > 0)
        .sort((a, b) => a - b)[0] ?? null,
  });
}

// ── SQL 생성 ────────────────────────────────────────────────────────────
const OUT = resolve(ROOT, "scripts/out/real-data");
mkdirSync(OUT, { recursive: true });
const stamp = new Date().toISOString();

function header(title, note) {
  return [
    `-- ${title}`,
    `-- 생성: ${stamp} · scripts/ingest/build-risk.mjs`,
    ...note.map((n) => `-- ${n}`),
    "",
    "BEGIN;",
    "",
  ];
}

// 1) 사고다발지역
const accidentSql = header("사고다발지역 적재 (도로교통공단)", [
  `레코드 ${koroad.records.length}건 · 고유 지점 ${koroad.stats.고유지점}곳`,
  "폴리곤(반경 100m)을 그대로 넣는다. 격자 매핑은 ST_Intersects로 다시 계산할 수 있다.",
]);
accidentSql.push("DELETE FROM public.accident_zone;");
for (const r of koroad.records) {
  accidentSql.push(
    `INSERT INTO public.accident_zone (afos_fid,year,category,sido_sgg_nm,spot_nm,occrrnc_cnt,caslt_cnt,dth_dnv_cnt,se_dnv_cnt,geom) VALUES (` +
      `${r.afos_fid},${r.year},'${sqlEscape(r.category)}','${sqlEscape(r.sido_sgg_nm)}','${sqlEscape(r.spot_nm)}',` +
      `${r.occrrnc_cnt},${r.caslt_cnt},${r.dth_dnv_cnt},${r.se_dnv_cnt},` +
      // 원본이 Polygon/MultiPolygon 둘 다 오므로 ST_Multi로 통일한다.
      `ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON('${sqlEscape(r.geom_json)}'),4326)));`,
  );
}
accidentSql.push("", "COMMIT;", "");

// 2) 어린이보호구역
const schoolSql = header("어린이보호구역 적재 (공공데이터포털 표준데이터)", [
  `성남시 ${schoolzone.records.length}건 (전국 ${schoolzone.stats.전국}건 중)`,
]);
schoolSql.push("DELETE FROM public.school_zone;");
for (const z of schoolzone.records) {
  const w = z.road_width_m === null ? "NULL" : z.road_width_m;
  const d = z.reference_date ? `'${sqlEscape(z.reference_date)}'` : "NULL";
  schoolSql.push(
    `INSERT INTO public.school_zone (facility_kind,facility_name,road_address,land_address,gu,road_width_m,has_cctv,cctv_count,police_station,reference_date,geom) VALUES (` +
      `'${sqlEscape(z.facility_kind ?? "")}','${sqlEscape(z.facility_name ?? "")}',` +
      `'${sqlEscape(z.road_address ?? "")}','${sqlEscape(z.land_address ?? "")}','${sqlEscape(z.gu ?? "")}',` +
      `${w},${z.has_cctv},${z.cctv_count},'${sqlEscape(z.police_station ?? "")}',${d},` +
      `ST_SetSRID(ST_MakePoint(${z.lng},${z.lat}),4326)) ON CONFLICT (facility_name, land_address) DO NOTHING;`,
  );
}
schoolSql.push("", "COMMIT;", "");

// 3) 격자 피처
const num = (v) => (v === null || v === undefined || Number.isNaN(v) ? "NULL" : v);
const featureSql = header("격자 피처 적재 (OSM · SRTM · 집계)", [
  `격자 ${featureRows.length}개`,
  "산식을 바꿔도 재수집 없이 다시 계산할 수 있도록 집계 원값을 보존한다.",
]);
featureSql.push("DELETE FROM public.grid_feature;");
for (const f of featureRows) {
  featureSql.push(
    `INSERT INTO public.grid_feature (cell_id,road_len_m,road_major_len_m,road_no_sidewalk_len_m,road_with_sidewalk_len_m,road_lit_yes_len_m,road_lit_no_len_m,footway_len_m,sidewalk_len_m,steps_count,crossing_count,crossing_signal_count,signal_count,lamp_count,mean_slope_pct,max_slope_pct,relief_m,mean_elev_m,accident_spots,accident_occrrnc,accident_caslt,accident_death,accident_severe,accident_recent_year,school_zone_count,school_zone_min_width_m,osm_fetched_at) VALUES (` +
      `'${f.cell_id}',${f.road_len_m},${f.road_major_len_m},${f.road_no_sidewalk_len_m},${f.road_with_sidewalk_len_m},` +
      `${f.road_lit_yes_len_m},${f.road_lit_no_len_m},${f.footway_len_m},${f.sidewalk_len_m},${f.steps_count},` +
      `${f.crossing_count},${f.crossing_signal_count},${f.signal_count},${f.lamp_count},` +
      `${num(f.mean_slope_pct)},${num(f.max_slope_pct)},${num(f.relief_m)},${num(f.mean_elev_m)},` +
      `${f.accident_spots},${f.accident_occrrnc},${f.accident_caslt},${f.accident_death},${f.accident_severe},${num(f.accident_recent_year)},` +
      `${f.school_zone_count},${num(f.school_zone_min_width_m)},'${osm.fetchedAt}');`,
  );
}
featureSql.push("", "COMMIT;", "");

// 4) 위험도 점수 — 더미 교체
const published = rows.filter((r) => r.score !== null);
const scoreSql = header("위험도 점수 교체 — 해시 더미 → 실데이터 산출", [
  `모델 ${MODEL_VERSION} · 격자 ${rows.length}개 중 점수 산출 ${published.length}개`,
  "기존 risk_score는 md5(cell_id) 기반 더미였다. 전량 교체한다.",
  "",
  `배점: ${Object.entries(BUDGET)
    .map(([k, v]) => `${k} ${v}`)
    .join(" · ")} (합 100)`,
  `미측정 요인: ${Object.keys(UNMEASURED).join(", ")} — components에 0으로 두어 화면에서 숨긴다`,
  "confidence = 근거가 있었던 요인의 배점 합 / 100. 0.5 미만이면 score를 NULL로 둔다.",
]);
scoreSql.push("DELETE FROM public.risk_score;");
for (const r of rows) {
  scoreSql.push(
    `INSERT INTO public.risk_score (cell_id,score,score_night,confidence,components,reasoning,analyzed_at,model_version,sources) VALUES (` +
      `'${r.cell.cell_id}',${r.score ?? "NULL"},${r.scoreNight ?? "NULL"},${r.confidence},` +
      `'${sqlEscape(JSON.stringify(r.components))}'::jsonb,'${sqlEscape(r.reasoning)}',` +
      `current_date,'${MODEL_VERSION}','${sqlEscape(JSON.stringify(r.sources))}'::jsonb);`,
  );
}
scoreSql.push("", "COMMIT;", "");

const files = [
  ["01-accident-zone.sql", accidentSql],
  ["02-school-zone.sql", schoolSql],
  ["03-grid-feature.sql", featureSql],
  ["04-risk-score.sql", scoreSql],
];
for (const [name, lines] of files) {
  writeFileSync(resolve(OUT, name), lines.join("\n"), "utf8");
}

// ── 리포트 ──────────────────────────────────────────────────────────────
const scored = published.map((r) => r.score).sort((a, b) => a - b);
const q = (p) => scored[Math.floor(scored.length * p)] ?? null;
const gradeOf = (s) => (s < 20 ? 1 : s < 40 ? 2 : s < 60 ? 3 : s < 80 ? 4 : 5);
const dist = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, unknown: rows.length - published.length };
for (const s of scored) dist[gradeOf(s)] += 1;

const evidenceCount = {};
for (const key of Object.keys(BUDGET)) {
  evidenceCount[key] = rows.filter((r) => r.sources[key]?.evidence !== false).length;
}

console.log(`\n생성: ${OUT}`);
console.log(`  ${files.map(([n]) => n).join(" · ")}`);
console.log(`\n점수 산출 ${published.length} / ${rows.length} 격자`);
console.log(`  중앙값 ${q(0.5)} · 90분위 ${q(0.9)} · 최대 ${scored.at(-1)}`);
console.log(
  `  등급 분포 — 1(양호) ${dist[1]} · 2(보통) ${dist[2]} · 3(주의) ${dist[3]} · 4(유의) ${dist[4]} · 5(매우유의) ${dist[5]} · 정보부족 ${dist.unknown}`,
);
console.log(`\n요인별 근거가 있는 격자:`);
for (const [k, v] of Object.entries(evidenceCount)) {
  console.log(`  ${k.padEnd(12)} ${v} / ${rows.length}`);
}

console.log(`\n상위 10개 격자:`);
for (const r of [...published].sort((a, b) => b.score - a.score).slice(0, 10)) {
  const a = r.sources.accident;
  console.log(
    `  ${r.cell.cell_id} ${r.cell.gu} ${r.cell.dong}`.padEnd(34) +
      `${r.score}점 (야간 ${r.scoreNight}) 신뢰도 ${r.confidence} · 사고다발 ${a.spots}곳/${a.occrrnc}건`,
  );
}
