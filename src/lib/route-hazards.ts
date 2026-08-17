/**
 * 경로 위의 실제 위험 지점·구간 — 상세서 §5.2
 *
 * **왜 새로 만들었나 (2026-08-17 실측 진단)**
 *
 * 지금까지 지도의 위험 표시는 `route_risk()` RPC의 `risky_segments` 하나에
 * 의존했다. 그런데 그 필드의 조건이 **`score >= 70`**이다.
 *
 *   risk_score 410행 전수 확인 → 최고점 65점, 60점대는 4곳뿐
 *
 * 즉 `risky_segments`는 **어떤 경로에서도 항상 빈 배열**이었다. 지도에 위험
 * 표시가 하나도 뜨지 않았던 이유가 이것이다. 임계값이 데이터 분포와 맞지
 * 않았던 것이지 코드가 고장 난 것이 아니라서 오류로도 잡히지 않았다.
 *
 * 그래서 표시 대상을 두 갈래로 다시 세운다:
 *
 *   ① 위험 **구간** — 경로가 지나는 격자 중 `주의`(40점) 이상,
 *      또는 단일 요인이 두드러진 곳. 등급 기준은 §2.3 표를 그대로 쓴다.
 *   ② 위험 **지점** — 사고다발지역·어린이보호구역처럼 좌표가 있는 원천 레코드.
 *      격자 점수가 낮아도 "여기서 사고가 11건 났다"는 사실은 별개로 알려야 한다.
 *
 * ②가 특히 중요하다. 점수는 500m 격자의 평균이라 지점 하나의 위험을 희석한다.
 * 실제로 문제가 된 경로(성남시청→성남종합버스터미널)는 총점 11점 `양호`였지만
 * 도착 격자에는 사고 11건짜리 사고다발지역이 들어 있었다.
 */
import { cellIdAt, distanceM, type LatLng } from "./geo";
import { closestOnPath, distanceToPathM } from "./route-geometry";
import { gradeOf, type RiskGrade } from "./risk";
import type { AccidentRecord, GridCell, LinkFeatures, SchoolZoneRecord } from "./data";
import type { AccidentZone, GridFeature, HazardSources, SchoolZone } from "./hazards";

/** 등급 3(40점) 이상이면 구간으로 표시한다 — §2.3 `주의` */
const SEGMENT_MIN_GRADE = 3;

/**
 * 등급이 낮아도 단일 요인이 이 점수를 넘으면 알린다.
 *
 * 8대 요인의 배점 합이 100이므로 한 요인이 15점이면 그 격자 위험의 상당 부분이
 * 그 하나에서 온다. "총점은 낮지만 사고 이력만 25점"인 격자를 침묵으로 넘기면
 * 화면이 아는 것을 말하지 않는 셈이 된다.
 */
const SEGMENT_MIN_FACTOR = 15;

/** 사고다발지역 폴리곤 바깥으로 이만큼까지는 "경로가 통과한다"고 본다 */
const ACCIDENT_NEAR_M = 40;

/** 어린이보호구역은 Point뿐이라 반경으로 판정한다 (표준데이터에 경계가 없다) */
const SCHOOL_ZONE_NEAR_M = 120;

export type HazardKind = "accident" | "school_zone";

export interface RouteHazardPoint {
  id: string;
  kind: HazardKind;
  title: string;
  /** 마커 한 줄 요약. 지도에서 펼치지 않고도 무엇인지 읽히게 한다 */
  summary: string;
  position: LatLng;
  /** 경로에서 이 지점까지의 최단 거리(m) */
  distM: number;
  /** 출발지에서 몇 번째로 만나는지 정렬하기 위한 경로상 위치 */
  order: number;
  /** 사고다발지역 지정 구역 외곽선. 지도에 면으로 겹쳐 그린다 */
  ring?: LatLng[] | undefined;
  accident?: AccidentRecord | undefined;
  schoolZone?: SchoolZoneRecord | undefined;
}

export interface RouteHazardSegment {
  id: string;
  cellId: string;
  area: string;
  score: number | null;
  grade: RiskGrade;
  /** 강조해 그릴 폴리라인 토막 */
  points: LatLng[];
  /** 경고 마커를 놓을 지점 */
  marker: LatLng;
  /** 이 토막의 길이(m) */
  lengthM: number;
  order: number;
  components: Record<string, number>;
  features: LinkFeatures;
  /** 이 구간이 왜 위험한지 한 줄 */
  cause: string;
  accidents: AccidentRecord[];
  schoolZones: SchoolZoneRecord[];
}

export interface RouteHazards {
  segments: RouteHazardSegment[];
  points: RouteHazardPoint[];
}

/** 지도·패널이 함께 쓰는 선택 대상 */
export type SelectedHazard =
  { type: "segment"; value: RouteHazardSegment } | { type: "point"; value: RouteHazardPoint };

const ACCIDENT_CATEGORY: Record<string, string> = {
  pedestrian: "보행자 사고다발지역",
  oldman: "노인 보행자 사고다발지역",
  child: "어린이 보행자 사고다발지역",
  school_child: "어린이보호구역 사고다발지역",
};

function toAccidentRecord(z: AccidentZone, distM: number): AccidentRecord {
  return {
    spot_nm: z.spot_nm,
    year: z.year,
    category: z.category,
    occrrnc_cnt: z.occrrnc_cnt,
    caslt_cnt: z.caslt_cnt,
    dth_dnv_cnt: z.dth_dnv_cnt,
    se_dnv_cnt: z.se_dnv_cnt,
    dist_m: Math.max(0, Math.round(distM)),
  };
}

function toSchoolZoneRecord(z: SchoolZone, distM: number): SchoolZoneRecord {
  return {
    facility_name: z.facility_name,
    facility_kind: z.facility_kind,
    road_width_m: z.road_width_m,
    cctv_count: z.cctv_count,
    dist_m: Math.round(distM),
  };
}

/**
 * 보행로 확보 비율 — `scripts/ingest/model.mjs`의 `provision`과 **같은 식**이다.
 *
 *   provision = (보행 전용로 + 보도 있는 차도) / 차도 연장
 *
 * 산식을 여기서 다시 정의하지 않는 이유(§7.6): 같은 구간이 화면마다 다른
 * 값으로 보이면 어느 쪽도 신뢰받지 못한다. 차도가 0인 보행 전용 구간은
 * 분모가 0이라 비율을 내지 않는다 — 모델도 그 경우를 따로 처리한다.
 */
function provisionRatio(f: GridFeature): number | null {
  if (f.road_len_m <= 0) return null;
  const ratio = (f.footway_len_m + f.road_with_sidewalk_len_m) / f.road_len_m;
  return Math.round(Math.min(1, ratio) * 100) / 100;
}

/** `grid_feature` 집계를 화면이 이미 아는 모양(`LinkFeatures`)으로 옮긴다. */
function toLinkFeatures(f: GridFeature | undefined): LinkFeatures {
  if (!f) return {};
  const out: LinkFeatures = {};
  const provision = provisionRatio(f);
  if (provision !== null) out.sidewalk_provision_ratio = provision;
  if (f.mean_slope_pct !== null) out.mean_slope_pct = f.mean_slope_pct;
  if (f.crossing_count > 0) out.crossing_count = f.crossing_count;
  if (f.crossing_signal_count > 0) out.signal_count = f.crossing_signal_count;
  if (f.lamp_count > 0) out.lamp_count = f.lamp_count;
  if (f.steps_count > 0) out.steps_count = f.steps_count;
  if (f.accident_spots > 0) out.accident_spots = f.accident_spots;
  return out;
}

/**
 * 구간의 위험 원인을 **실측값이 있는 것만** 골라 한 줄로 만든다.
 *
 * 점수(`components`)가 아니라 원재료(`GridFeature`)를 우선 인용한다.
 * "인도 없음 16점"보다 "차도 1,240m 중 보도 없는 구간 890m"가 검증 가능하다.
 * 원재료가 없는 요인은 점수만이라도 말하되, 없는 근거를 지어내지 않는다.
 */
function describeCause(
  components: Record<string, number>,
  feature: GridFeature | undefined,
  accidents: AccidentRecord[],
): string {
  const parts: string[] = [];

  if (accidents.length > 0) {
    const total = accidents.reduce((s, a) => s + a.occrrnc_cnt, 0);
    parts.push(`사고다발지역 ${accidents.length}곳(사고 ${total}건)`);
  } else if ((components["accident"] ?? 0) > 0 && (feature?.accident_spots ?? 0) > 0) {
    parts.push(`사고다발지역 ${feature!.accident_spots}곳`);
  }

  if (feature && feature.road_len_m > 0 && feature.road_no_sidewalk_len_m > 0) {
    const pct = Math.round((feature.road_no_sidewalk_len_m / feature.road_len_m) * 100);
    if (pct >= 20) parts.push(`보도 없는 차도 ${pct}%`);
  }

  if (feature?.mean_slope_pct !== null && feature?.mean_slope_pct !== undefined) {
    if (feature.mean_slope_pct >= 8) parts.push(`평균 경사 ${feature.mean_slope_pct}%`);
  }

  if ((components["crosswalk"] ?? 0) >= 8 && feature) {
    parts.push(`횡단보도 ${feature.crossing_count}개`);
  }

  if (feature && feature.school_zone_count > 0) {
    parts.push(`어린이보호구역 ${feature.school_zone_count}곳`);
  }

  if (parts.length === 0) {
    // 원재료가 없으면 가장 큰 요인 이름만이라도 말한다.
    const top = Object.entries(components).sort((a, b) => b[1] - a[1])[0];
    return top && top[1] > 0 ? `주요 요인: ${top[0]}` : "세부 근거가 부족한 구간입니다.";
  }
  return parts.join(" · ");
}

/** 경로 좌표열에서 p와 가장 가까운 점의 인덱스. 정렬에만 쓰므로 근사로 충분하다. */
function nearestIndex(path: readonly LatLng[], p: LatLng): number {
  let best = 0;
  let bestD = Number.POSITIVE_INFINITY;
  for (let i = 0; i < path.length; i += 1) {
    const d = distanceM(path[i]!, p);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

function pathLength(points: readonly LatLng[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) total += distanceM(points[i - 1]!, points[i]!);
  return total;
}

/**
 * 경로가 지나는 위험 구간과 위험 지점을 모은다.
 *
 * 순수 함수다 — 네트워크를 타지 않는다. 원천은 `hazardSourcesQuery`가 미리
 * 받아 두고, 격자는 화면이 이미 들고 있다. 경로가 바뀔 때 다시 계산만 하면 된다.
 */
export function collectRouteHazards(
  path: readonly LatLng[],
  cells: readonly GridCell[],
  sources: HazardSources | undefined,
  night: boolean,
): RouteHazards {
  if (path.length < 2) return { segments: [], points: [] };

  const cellMap = new Map(cells.map((c) => [c.cell_id, c]));
  const features = sources?.features;

  // ── ① 위험 지점 ────────────────────────────────────────────────────
  const points: RouteHazardPoint[] = [];

  for (const zone of sources?.accidents ?? []) {
    // 중심까지의 거리에서 구역 반경을 빼면 "구역 경계까지의 거리"가 된다.
    const toCenter = distanceToPathM(zone.center, path);
    if (toCenter - zone.radiusM > ACCIDENT_NEAR_M) continue;

    const label = ACCIDENT_CATEGORY[zone.category] ?? "사고다발지역";
    // 구역 경계까지의 거리. 경로가 구역 안을 지나면 0이 된다.
    const edgeM = Math.max(0, Math.round(toCenter - zone.radiusM));
    points.push({
      id: `acc-${zone.afos_fid}`,
      kind: "accident",
      title: zone.spot_nm ?? label,
      summary: `${zone.year}년 ${label} · 사고 ${zone.occrrnc_cnt}건 · 사상 ${zone.caslt_cnt}명`,
      position: zone.center,
      distM: edgeM,
      order: nearestIndex(path, zone.center),
      ring: zone.ring,
      accident: toAccidentRecord(zone, edgeM),
    });
  }

  for (const zone of sources?.schoolZones ?? []) {
    const d = distanceToPathM(zone.point, path);
    if (d > SCHOOL_ZONE_NEAR_M) continue;

    const bits = [zone.facility_kind, zone.road_width_m ? `도로폭 ${zone.road_width_m}m` : null]
      .filter(Boolean)
      .join(" · ");
    points.push({
      id: `sz-${zone.id}`,
      kind: "school_zone",
      title: zone.facility_name,
      summary: bits ? `어린이보호구역 · ${bits}` : "어린이보호구역",
      position: zone.point,
      distM: Math.round(d),
      order: nearestIndex(path, zone.point),
      schoolZone: toSchoolZoneRecord(zone, d),
    });
  }

  points.sort((a, b) => a.order - b.order);

  // ── ② 위험 구간 ────────────────────────────────────────────────────
  // 경로를 훑으며 같은 격자에 연속으로 머무는 구간을 잘라낸다.
  const runs: { cellId: string; from: number; to: number }[] = [];
  let runCell: string | null = null;
  let runStart = 0;

  const closeRun = (endExclusive: number) => {
    if (runCell !== null && endExclusive > runStart) {
      runs.push({ cellId: runCell, from: runStart, to: endExclusive });
    }
    runCell = null;
  };

  for (let i = 0; i < path.length; i += 1) {
    const id = cellIdAt(path[i]!);
    if (id === null) {
      closeRun(i);
      continue;
    }
    if (id !== runCell) {
      closeRun(i);
      runCell = id;
      runStart = i;
    }
  }
  closeRun(path.length);

  const segments: RouteHazardSegment[] = [];

  for (const run of runs) {
    const cell = cellMap.get(run.cellId);
    if (!cell) continue;

    const score = night ? (cell.score_night ?? cell.score) : cell.score;
    const meta = gradeOf(score, cell.confidence);
    const components = cell.components ?? {};
    const topFactor = Math.max(0, ...Object.values(components).map((v) => Number(v) || 0));

    const gradeHit = meta.grade !== "unknown" && meta.grade >= SEGMENT_MIN_GRADE;
    const factorHit = topFactor >= SEGMENT_MIN_FACTOR;
    if (!gradeHit && !factorHit) continue;

    // 격자 경계에서 강조선이 본선과 어긋나 보이지 않도록 앞뒤로 한 점씩 넓힌다.
    const from = Math.max(0, run.from - 1);
    const to = Math.min(path.length, run.to + 1);
    const slice = path.slice(from, to);
    if (slice.length < 2) continue;

    const feature = features?.get(run.cellId);
    // 이 격자 안에 들어온 지점 위험만 구간의 근거로 붙인다.
    const inCell = points.filter((p) => cellIdAt(p.position) === run.cellId);
    const accidents = inCell.map((p) => p.accident).filter((a): a is AccidentRecord => !!a);
    const schoolZones = inCell.map((p) => p.schoolZone).filter((z): z is SchoolZoneRecord => !!z);

    segments.push({
      id: `seg-${run.cellId}-${run.from}`,
      cellId: run.cellId,
      area: `${cell.gu} ${cell.dong} 일대`,
      score,
      grade: meta.grade,
      points: slice,
      marker: slice[Math.floor(slice.length / 2)]!,
      lengthM: Math.round(pathLength(slice)),
      order: run.from,
      components,
      features: toLinkFeatures(feature),
      cause: describeCause(components, feature, accidents),
      accidents,
      schoolZones,
    });
  }

  return { segments, points };
}

/**
 * 위험 지점이 경로 위 어디쯤인지 좌표로 되돌린다.
 * 마커를 지점 자체가 아니라 **경로 위**에 붙이고 싶을 때 쓴다.
 */
export function anchorOnRoute(path: readonly LatLng[], p: LatLng): LatLng {
  return closestOnPath(p, path)?.point ?? p;
}

/** 카드·배너에 쓸 한 줄 요약 (§5.2) */
export function summarizeHazards(hazards: RouteHazards): string | null {
  const accidents = hazards.points.filter((p) => p.kind === "accident").length;
  const schools = hazards.points.filter((p) => p.kind === "school_zone").length;
  const segments = hazards.segments.length;

  const parts: string[] = [];
  if (accidents > 0) parts.push(`사고다발지역 ${accidents}곳`);
  if (schools > 0) parts.push(`어린이보호구역 ${schools}곳`);
  if (segments > 0) parts.push(`주의 구간 ${segments}곳`);
  return parts.length > 0 ? parts.join(" · ") : null;
}
