/**
 * RouteProvider — 상세서 §5.2 / 계획서 §3.2
 *
 * 파이프라인:
 *   ① 격자 A* (λ 사다리 + 우회 한도) → 서로 다른 경유 격자열
 *   ② TMAP                           → 실제 보행 도로망 기하
 *   ③ 기하 정리                      → 왕복(spur) 제거·중복 경로 병합
 *   ④ route_risk() RPC               → 거리 가중 평균 위험도
 *   ⑤ 안전 종합 점수 오름차순 정렬
 *   ⑥ Gemini 선택                    → 검증된 후보 중 `안전 우선`·`균형` 지정
 *
 * TMAP이 실패해도 ①의 격자 경로를 그대로 쓴다 (§9.3 부분 실패 시 성공한 부분 유지).
 * 기하는 거칠어지지만 위험도 비교라는 화면의 목적은 살아 있다.
 *
 * ⑥에 대해 — **AI는 경로를 만들지 않는다.** ①~⑤가 만들고 검증한 후보의 id 중에서
 * 고르기만 한다. 그래서 모델이 무엇을 고르든 지도에 그려지는 선은 항상
 * TMAP 도로망 + 공공데이터 게이트를 통과한 기하다. 모델이 실패하거나 말이 안 되는
 * 것을 고르면 `relabelByMeasurement()`의 결정론적 규칙으로 그대로 되돌아간다.
 * `최단 거리`는 어느 경우에도 AI가 정하지 않는다 — 소요 시간 최솟값은 사실이지
 * 판단이 아니다.
 *
 * ⚠ **③이 없으면 지도가 깨진 것처럼 보인다** (2026-08-17 실측).
 *   경유지를 격자 중심으로 강제하면 TMAP이 그 지점까지 들어갔다 온 길로
 *   되돌아 나오는데, 왕복분이 정확히 겹쳐 그려져 도로 밖으로 튀어나온
 *   막대기처럼 보인다. 자세한 진단은 `route-geometry.ts` 머리말 참조.
 *
 * ⚠ **격자 A*는 단거리에서 아무것도 하지 못한다** (2026-08-17 실측).
 *   격자 한 칸이 557m × 442m라 1km 이하 경로는 격자 2~3칸에 불과하다.
 *   시드 데이터(410격자)로 λ 사다리를 전수 재현한 결과:
 *
 *     야탑 0.7km  λ=0~32 전 구간이 **동일한 2격자 경로** · 내부 경유지 0개
 *     야탑 1.0km  λ=0~32 전 구간이 **동일한 3격자 경로**
 *     정자→야탑   격자 경로 4.5km 이상에서 비로소 5가지로 갈라짐
 *
 *   즉 단거리에서는 `findRouteVariants()`가 draft 1개만 돌려주고, ①은 대안을
 *   하나도 만들지 못한다. 그 구간의 `안전 우선`은 전적으로 아래 **B단계
 *   위험 지점 회피**가 만든다 — ①이 조용히 놀고 있다는 사실을 모르면
 *   "λ를 올려도 경로가 안 변한다"를 영원히 디버깅하게 된다.
 */
import { fetchLinksNearRoute, fetchRouteRisk, type GridCell, type RouteRisk } from "./data";
import { cellIdAt, distanceM, pathLengthM, toLineString, type LatLng } from "./geo";
import {
  findRouteVariants,
  getAdaptiveDetourLimits,
  MAX_ROUTES,
  pickWaypoints,
  type RouteLabel,
} from "./grid-astar";
import {
  createAvoidanceWaypoints,
  distanceToPathM,
  divergenceRatio,
  removeSpurs,
  sameRoute,
  snapToLinks,
} from "./route-geometry";
import {
  ACCIDENT_EXPOSURE_M,
  describeExposureGain,
  EMPTY_EXPOSURE,
  measureHazardExposure,
  type HazardExposure,
} from "./route-exposure";
import { fetchTmapRoute } from "./tmap.server";
import {
  selectRouteWithAi,
  type RouteAiChoice,
  type RouteCandidateMetrics,
} from "./route-ai.server";
import { COMPONENT_MAP } from "./risk";
import type { HazardSources } from "./hazards";

export interface RouteEvidenceSummary {
  badgeText: string;
  items: string[];
  keyFactors: { key: string; label: string; value: number }[];
}

export interface RouteResult {
  id: string;
  label: RouteLabel;
  /** 지도에 그릴 좌표열 */
  path: LatLng[];
  distanceM: number;
  durationMin: number;
  /** 최단 경로 대비 추가 시간(분). 음수면 더 빠르다. */
  deltaMin: number;
  risk: RouteRisk | null;
  /** 경로 전체의 8대 요인별 가중 점수 */
  components: Record<string, number>;
  /**
   * 경로가 **실제로 통과하는** 사고다발지역·어린이보호구역 노출도.
   * 지도가 그리는 것과 같은 원천이다 (`route-exposure.ts` 머리말 참조).
   */
  exposure: HazardExposure;
  /** 실제 공공데이터 기반 주요 근거 목록 */
  evidence: RouteEvidenceSummary;
  /** TMAP 대신 격자 기하를 쓴 경우 true (§9.3) */
  approximate: boolean;
  /**
   * AI가 이 라벨을 고른 근거 한 문장 (§5.2).
   *
   * 결정론적 폴백이거나 `최단 거리`이면 null이다. `최단 거리`에 붙이지 않는 이유:
   * 그 라벨은 소요 시간 최솟값이라는 사실이지 모델의 판단이 아니다. 근거를 붙이면
   * 알고리즘이 정한 것까지 AI가 정한 것처럼 읽힌다.
   */
  aiReason: string | null;
}

/** 도보 속도 4km/h 가정. TMAP이 시간을 주면 그 값을 우선한다. */
const WALK_MPS = 4000 / 3600;

/**
 * 대안으로 인정할 **최소 이격 비율** — 경로 길이의 이만큼은 기준 경로와 달라야 한다.
 *
 * ⚠ **이 게이트가 없으면 카드는 두 장인데 지도의 선은 하나로 보인다**
 * (2026-08-17 사용자 보고). `sameRoute()`는 "완전히 같은가"에만 답하므로
 * 700m 중 40m만 다른 경로도 통과시킨다. 15%는 "한 블록을 실제로 다르게 걷는다"에
 * 해당하는 선이다. 더 낮추면 차이를 못 느끼고, 더 높이면 짧은 구간에서
 * 대안이 통째로 사라진다.
 */
const MIN_DIVERGENCE_RATIO = 0.15;

/**
 * 위험 지점 노출이 이만큼은 줄어야 "회피했다"고 말한다.
 *
 * `route-exposure.ts`의 벌점은 `weighted_score`와 같은 눈금(0~100)이다.
 * 사고다발지역 1곳을 완전히 벗어나면 최소 10점이 빠지므로, 2점은
 * "구역 가장자리로 몇 m 비켰을 뿐"을 거르는 하한이다.
 */
const MIN_EXPOSURE_GAIN = 2;

/** 사고다발지역 경계에서 이만큼 떨어진 곳에 경유지를 찍는다 */
const HAZARD_CLEARANCE_M = 120;

/**
 * 한 경로에서 우회를 시도할 위험 지점 수와 TMAP 호출 상한.
 * 경유지 후보 하나당 TMAP을 한 번 부르므로 무제한으로 늘릴 수 없다 (§5.2 응답 시간).
 */
const MAX_HAZARD_TARGETS = 3;
const MAX_WAYPOINT_ITEMS = 4;

/** 경로 좌표열이 지나는 격자들로부터 요인별 거리 가중 기여도 점수를 계산 */
export function aggregateRouteComponents(
  path: LatLng[],
  cells: GridCell[],
  risk: RouteRisk | null,
  exposure: HazardExposure = EMPTY_EXPOSURE,
): { components: Record<string, number>; evidence: RouteEvidenceSummary } {
  // RPC에서 이미 route_components를 계산해 주었으면 우선 채택
  if (risk?.route_components && Object.keys(risk.route_components).length > 0) {
    const comps = risk.route_components;
    return {
      components: comps,
      evidence: buildEvidenceSummary(comps, path, cells, risk, exposure),
    };
  }

  const cellMap = new Map(cells.map((c) => [c.cell_id, c]));
  const compSums: Record<string, number> = {};
  let totalLength = 0;
  const passedCells = new Set<string>();

  for (let i = 0; i < path.length - 1; i++) {
    const p1 = path[i]!;
    const p2 = path[i + 1]!;
    const id = cellIdAt(p1) ?? cellIdAt(p2);
    const segLen = distanceM(p1, p2);
    totalLength += segLen;

    if (id) {
      passedCells.add(id);
      const cell = cellMap.get(id);
      if (cell && cell.components) {
        for (const [k, v] of Object.entries(cell.components)) {
          compSums[k] = (compSums[k] ?? 0) + (Number(v) || 0) * segLen;
        }
      }
    }
  }

  const components: Record<string, number> = {};
  if (totalLength > 0) {
    for (const [k, sum] of Object.entries(compSums)) {
      const avg = Math.round(sum / totalLength);
      if (avg > 0) components[k] = avg;
    }
  }

  // 만약 통과 격자에서 components를 못 구했으면 risky_segments로부터 보완
  if (Object.keys(components).length === 0 && risk?.risky_segments) {
    for (const seg of risk.risky_segments) {
      if (seg.components) {
        for (const [k, v] of Object.entries(seg.components)) {
          components[k] = Math.max(components[k] ?? 0, Math.round(Number(v) || 0));
        }
      }
    }
  }

  const evidence = buildEvidenceSummary(components, path, cells, risk, exposure);
  return { components, evidence };
}

/**
 * 요인별 점수와 통과 격자 특성으로부터 데이터 근거 요약 생성.
 *
 * 원천 레코드(`exposure`)가 있으면 **그쪽을 먼저 인용한다.** 격자 성분에서
 * 유도한 "사고다발 이력 포함"은 500m 평균에서 나온 추정이지만, 노출도는
 * 폴리곤과 경로를 직접 교차시킨 사실이라 "몇 곳"을 셀 수 있다 (§1.3).
 */
function buildEvidenceSummary(
  components: Record<string, number>,
  path: LatLng[],
  cells: GridCell[],
  risk: RouteRisk | null,
  exposure: HazardExposure = EMPTY_EXPOSURE,
): RouteEvidenceSummary {
  const items: string[] = [];
  const cellMap = new Map(cells.map((c) => [c.cell_id, c]));

  let accidentCells = 0;
  let schoolZoneCells = 0;
  let noSidewalkCells = 0;
  let darkCells = 0;

  const passedCellIds = new Set<string>();
  for (const pt of path) {
    const id = cellIdAt(pt);
    if (id) passedCellIds.add(id);
  }

  for (const id of passedCellIds) {
    const c = cellMap.get(id);
    if (!c) continue;
    if ((c.components?.["accident"] ?? 0) >= 8) accidentCells++;
    if ((c.components?.["school_zone"] ?? 0) >= 5) schoolZoneCells++;
    if ((c.components?.["sidewalk"] ?? 0) >= 8) noSidewalkCells++;
    if ((c.components?.["lighting"] ?? 0) >= 8) darkCells++;
  }

  // 원천 레코드가 있으면 격자 추정 대신 실제로 센 값을 쓴다.
  if (!exposure.unknown && exposure.accidents.length > 0) {
    const through = exposure.passedThroughCount;
    items.push(
      through > 0
        ? `사고다발지역 ${through}곳 통과`
        : `사고다발지역 ${exposure.accidents.length}곳 인접`,
    );
  } else if ((components["accident"] ?? 0) >= 6 || accidentCells > 0) {
    items.push(`보행자 사고다발 이력 ${accidentCells > 0 ? `${accidentCells}곳` : "포함"}`);
  }
  if ((components["sidewalk"] ?? 0) >= 8 || noSidewalkCells > 0) {
    items.push("보도 미분리(보차 혼용) 구간");
  }
  if (!exposure.unknown && exposure.schoolZones.length > 0) {
    items.push(`어린이보호구역 ${exposure.schoolZones.length}곳`);
  } else if ((components["school_zone"] ?? 0) >= 5 || schoolZoneCells > 0) {
    items.push(`어린이보호구역 ${schoolZoneCells > 0 ? `${schoolZoneCells}곳` : "포함"}`);
  }
  if ((components["lighting"] ?? 0) >= 8 || darkCells > 0) {
    items.push("야간 조명 취약 구간");
  }
  if ((components["crosswalk"] ?? 0) >= 6) {
    items.push("횡단보도 설치 부족 구간");
  }
  if ((components["slope"] ?? 0) >= 6) {
    items.push("경사 5% 이상 오르막/내리막");
  }

  // 상위 요인 3개 추출
  const keyFactors = Object.entries(components)
    .filter(([_, v]) => v >= 3)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([key, value]) => ({
      key,
      label: COMPONENT_MAP[key]?.label ?? key,
      value,
    }));

  const badgeText = items.length > 0 ? items.slice(0, 2).join(" · ") : "위험 요인 양호";

  return { badgeText, items, keyFactors };
}

/** 라벨을 누가 정했는지. 화면이 "AI 선택" 배지를 붙일지 판단하는 근거다. */
export interface RouteSelection {
  source: "ai" | "deterministic";
  /** AI 종합 비교 한 줄. 폴백이면 null */
  summary: string | null;
  /**
   * 결정론적으로 되돌아온 이유. null이면 애초에 AI를 부르지 않아도 되는 경우다
   * (후보가 하나뿐이라 비교가 성립하지 않음).
   *
   * 화면에 그대로 뿌리지 않는다 — 사용자가 알아야 할 것은 "AI가 골랐는가"이지
   * 왜 못 골랐는가가 아니다. 진단용으로만 남긴다.
   */
  fallbackReason: "no-score" | "unavailable" | "rejected" | null;
}

export interface FindRoutesResult {
  routes: RouteResult[];
  /** §9.3 — 경로는 찾았지만 위험도 계산에 실패한 경우 */
  riskFailed: boolean;
  /** §5.2 — `안전 우선`·`균형`을 AI가 골랐는지 여부 */
  selection: RouteSelection;
}

/**
 * §5.2 3단계 로딩. 화면이 어느 단계인지 알아야 문구를 바꿀 수 있다.
 * 소요 시간이 셋 다 크게 다르다 — 탐색은 TMAP 왕복, 채점은 RPC, 선택은 모델 응답.
 */
export type RouteStage = "pathfinding" | "scoring" | "selecting";

export interface FindRoutesOptions {
  /** 회피할 격자 (§5.1·§5.3 "여기를 피하는 경로") */
  avoid?: ReadonlySet<string> | undefined;
  /** 단계 전환 알림. 경로 탐색과 위험도 계산은 소요 시간이 크게 다르다. */
  onStage?: ((stage: RouteStage) => void) | undefined;
  /**
   * 사고다발지역·어린이보호구역 원천 (`hazardSourcesQuery`).
   *
   * **지도가 그리는 것과 같은 데이터를 라우터도 받아야 한다.** 이 값이 없으면
   * 라우터는 500m 격자 평균만 보게 되고, 그러면 지도에 위험 마커가 6개 떠 있는
   * 구간을 `안전 우선` 경로가 그대로 통과한다 (2026-08-17 사용자 보고).
   *
   * 없어도 동작은 한다 — 격자 신호로 낮춰 잡는 폴백이 있다. 다만 그 경우
   * 회피 검증을 걸 수 없으므로 대안의 질이 떨어진다.
   */
  hazards?: HazardSources | undefined;
}

/** TMAP 좌표열([lng, lat])을 화면 좌표로 옮긴다. */
const toLatLngs = (coords: [number, number][]): LatLng[] =>
  coords.map(([lng, lat]) => ({ lat, lng }));

/**
 * TMAP이 준 거리·시간을 **정리된 기하에 맞춰** 환산한다.
 */
function rescale(
  raw: readonly LatLng[],
  cleaned: readonly LatLng[],
  tmap: { distanceM: number; durationSec: number } | null,
): { distanceM: number; durationSec: number } {
  const cleanedM = pathLengthM(cleaned);
  if (!tmap || !tmap.distanceM) {
    return { distanceM: cleanedM, durationSec: cleanedM / WALK_MPS };
  }
  const rawM = pathLengthM(raw);
  const ratio = rawM > 0 ? Math.min(1, cleanedM / rawM) : 1;
  const durationSec = tmap.durationSec ? tmap.durationSec * ratio : cleanedM / WALK_MPS;
  return { distanceM: tmap.distanceM * ratio, durationSec };
}

export async function findRoutes(
  cells: GridCell[],
  origin: LatLng,
  destination: LatLng,
  night: boolean,
  options: FindRoutesOptions = {},
): Promise<FindRoutesResult> {
  const avoid = options.avoid ?? new Set<string>();

  // ① 위험 가중치 사다리로 서로 다른 격자 경로를 모은다 (F31).
  options.onStage?.("pathfinding");
  const drafts = findRouteVariants(cells, origin, destination, night, avoid);
  if (drafts.length === 0) {
    return { routes: [], riskFailed: false, selection: NO_SELECTION };
  }

  /*
   * ② 기준 경로를 **경유지 없이** 먼저 받는다.
   */
  const shortestDraft = drafts[0]!;
  const baseTmap = await fetchTmapRoute({ data: { origin, destination } }).catch(() => null);
  const baseRaw = baseTmap ? toLatLngs(baseTmap.coordinates) : shortestDraft.path;
  const basePath = removeSpurs(baseRaw);

  const baseMeters = baseTmap?.distanceM || pathLengthM(basePath);
  const limits = getAdaptiveDetourLimits(baseMeters, avoid.size > 0);
  const budgetM = baseMeters * limits.detourRatio + limits.detourSlackM;

  /*
   * ③ 경유지를 붙일 보행 링크를 미리 받는다.
   */
  const links = await fetchLinksNearRoute([...basePath, ...drafts.flatMap((d) => d.path)]);

  type WaypointCandidate = {
    label: RouteLabel;
    waypoints: LatLng[];
    /** TMAP이 실패했을 때 대신 그릴 기하 (§9.3) */
    fallbackPath: LatLng[];
  };

  const waypointItems: WaypointCandidate[] = [];

  // A. 격자 A* 경로들에서 경유지 추출
  //    ⚠ 단거리에서는 drafts.length === 1이라 이 루프가 한 번도 돌지 않는다
  //      (파일 머리말의 λ 사다리 실측 참조). 그 구간은 B가 전부 책임진다.
  for (const draft of drafts.slice(1)) {
    const picked = pickWaypoints(draft.path, shortestDraft.path, limits.divergeMinM);
    const waypoints = picked.map((p) => snapToLinks(p, links));
    if (waypoints.length > 0) {
      waypointItems.push({ label: draft.label, waypoints, fallbackPath: draft.path });
    }
  }

  /*
   * B. 기준 경로가 **실제로 통과하는** 사고다발지역을 비켜 가는 경유지를 만든다.
   *
   * ⚠ 이전 구현은 위험 지점의 위치를 몰랐다. 격자 점수(500m 평균)로 방아쇠만
   *   당기고, 진행 방향 좌·우로 180m씩 기계적으로 찍었다. 그래서
   *     · 위험 지점 쪽으로 우회하는 경유지가 절반 확률로 나오고
   *     · 180m가 구역 반경보다 짧으면 우회로가 같은 구역을 다시 통과했다.
   *   `안전 우선` 경로가 사고다발지역을 그대로 지나던 직접 원인이다.
   *
   * 지금은 폴리곤 중심과 반경을 그대로 넘겨 **반대편으로, 구역을 벗어날 만큼**
   * 비켜 간다. 지도가 마커를 찍는 것과 같은 원천을 쓰므로 "지도에는 떴는데
   * 회피 대상이 아니다"라는 상태가 생기지 않는다.
   */
  const baseExposure = measureHazardExposure(basePath, options.hazards);

  if (links.length > 0 && baseExposure.accidents.length > 0) {
    for (const exposed of baseExposure.accidents.slice(0, MAX_HAZARD_TARGETS)) {
      if (waypointItems.length >= MAX_WAYPOINT_ITEMS) break;

      const detourCandidates = createAvoidanceWaypoints(
        { position: exposed.zone.center, radiusM: exposed.zone.radiusM },
        basePath,
        HAZARD_CLEARANCE_M,
      );

      for (const wp of detourCandidates) {
        const snapped = snapToLinks(wp, links);
        if (distanceToPathM(snapped, basePath) < limits.divergeMinM) continue;
        // 링크에 붙이다 구역 안으로 도로 들어가 버리면 우회의 의미가 없다.
        if (distanceM(snapped, exposed.zone.center) <= exposed.zone.radiusM + ACCIDENT_EXPOSURE_M) {
          continue;
        }

        waypointItems.push({
          label: "안전 우선",
          waypoints: [snapped],
          fallbackPath: [origin, snapped, destination],
        });
        break; // 지점 하나당 후보 하나. TMAP 호출을 아낀다.
      }
    }
  }

  /*
   * B-2. 원천 데이터가 아직 없을 때의 폴백 (§9.3).
   * `hazardSourcesQuery`가 로딩 중이거나 실패하면 격자 신호로라도 시도한다.
   * 이 경로로 만든 대안은 회피 여부를 검증할 수 없으므로 아래 게이트에서
   * 노출도 조건을 걸지 않는다 — 모르는 것을 안다고 말하지 않기 위해서다.
   */
  if (links.length > 0 && baseExposure.unknown && waypointItems.length === 0) {
    const cellMap = new Map(cells.map((c) => [c.cell_id, c]));
    for (let i = 1; i < basePath.length - 1; i += 2) {
      if (waypointItems.length >= MAX_WAYPOINT_ITEMS) break;
      const pt = basePath[i]!;
      const cid = cellIdAt(pt);
      if (!cid) continue;
      const cell = cellMap.get(cid);
      const score = night ? cell?.score_night : cell?.score;
      const accidentComp = cell?.components?.["accident"] ?? 0;
      if (!((score && score >= 35) || accidentComp >= 6)) continue;

      for (const wp of createAvoidanceWaypoints({ position: pt }, basePath, 180)) {
        const snapped = snapToLinks(wp, links);
        if (distanceToPathM(snapped, basePath) < limits.divergeMinM) continue;
        waypointItems.push({
          label: "안전 우선",
          waypoints: [snapped],
          fallbackPath: [origin, snapped, destination],
        });
        break;
      }
    }
  }

  // ④ 대안 기하. 경유지는 도로 링크에 스냅하여 TMAP에 전달
  const variants = await Promise.all(
    waypointItems.map(async (item) => {
      const { label, waypoints, fallbackPath } = item;
      const offBase = distanceToPathM(waypoints[0]!, basePath);
      if (offBase < limits.divergeMinM) return null;

      const tmap = await fetchTmapRoute({
        data: { origin, destination, waypoints },
      }).catch(() => null);

      const raw = tmap ? toLatLngs(tmap.coordinates) : fallbackPath;
      const path = removeSpurs(raw);
      if (path.length < 2) return null;

      const measured = rescale(raw, path, tmap);

      if (measured.distanceM > budgetM) return null;

      // 경유지를 넣었는데 결국 같은 길이면 카드를 늘리지 않는다 (계획서 F28).
      if (sameRoute(path, basePath)) return null;

      /*
       * ★ 실질적으로 다른 길인가.
       * `sameRoute()`는 "완전히 같은가"에만 답해서, 700m 중 40m만 다른 경로도
       * 통과시켰다. 그 결과가 "카드는 두 장인데 지도의 선은 하나로 보인다"였다.
       */
      if (divergenceRatio(path, basePath) < MIN_DIVERGENCE_RATIO) return null;

      /*
       * ★ 위험 지점을 실제로 피했는가.
       * 지금까지는 이 검증이 아예 없었다 — 한 블록 돌아 같은 사고다발지역으로
       * 되돌아오는 경로도 그대로 `안전 우선`이 됐다.
       *
       * ⚠ 조건이 **둘**이다 (2026-08-17 2차 수정).
       *   처음엔 "기준 경로에 위험 지점이 있을 때만" 걸었는데, 그러면 기준
       *   경로가 깨끗한 구간(penalty 0)에서 게이트가 통째로 꺼졌다. 그 결과
       *   **사고다발지역 4곳을 새로 통과하는 우회로가 `균형` 카드로 올라왔다.**
       *   더 위험해지는 우회는 어떤 이름으로도 카드가 될 수 없다.
       */
      const exposure = measureHazardExposure(path, options.hazards);
      if (!baseExposure.unknown) {
        // ① 나빠지면 무조건 탈락 — 기준 경로에 위험 지점이 없어도 마찬가지다.
        if (exposure.penalty > baseExposure.penalty) return null;
        // ② 기준 경로에 위험 지점이 있었다면 '의미 있게' 줄어야 대안이다.
        if (
          baseExposure.penalty > 0 &&
          exposure.penalty > baseExposure.penalty - MIN_EXPOSURE_GAIN
        ) {
          return null;
        }
      }

      return { label, path, exposure, approximate: !tmap, ...measured };
    }),
  );

  /*
   * ⚠ **변형끼리도 서로 비교해야 한다** (2026-08-17 2차 수정).
   *
   * `sameRoute()`와 `divergenceRatio()`를 각 변형과 **기준 경로 사이에만**
   * 걸었더니, 서로 다른 위험 지점을 피하려던 두 경유지가 결국 같은 우회로로
   * 수렴한 경우를 못 걸렀다. 화면에는 `16점 · 15분 · 1.0km` 카드가 **세 장**
   * 떴다 — 각각은 기준 경로와 충분히 다르지만 서로는 같은 길이었다.
   *
   * 채점(RPC) **전에** 거른다. 중복 경로마다 route_risk를 부르는 것은 그대로
   * 왕복 낭비다.
   */
  const candidates: {
    label: RouteLabel;
    path: LatLng[];
    exposure: HazardExposure;
    approximate: boolean;
    distanceM: number;
    durationSec: number;
  }[] = [
    {
      label: shortestDraft.label,
      path: basePath,
      exposure: baseExposure,
      approximate: !baseTmap,
      ...rescale(baseRaw, basePath, baseTmap),
    },
  ];

  for (const v of variants) {
    if (v === null) continue;
    const duplicate = candidates.some(
      (c) => sameRoute(v.path, c.path) || divergenceRatio(v.path, c.path) < MIN_DIVERGENCE_RATIO,
    );
    if (duplicate) continue;
    candidates.push(v);
  }

  // ⑤ 각 경로를 채점한다.
  options.onStage?.("scoring");
  let riskFailed = false;
  const scored = await Promise.all(
    candidates.map(async (c, index) => {
      const risk = await fetchRouteRisk(toLineString(c.path), night);
      if (risk === null) riskFailed = true;

      const { components, evidence } = aggregateRouteComponents(c.path, cells, risk, c.exposure);

      return {
        id: `${c.label}-${index}`,
        label: c.label,
        path: c.path,
        distanceM: Math.round(c.distanceM),
        durationMin: Math.max(1, Math.round(c.durationSec / 60)),
        deltaMin: 0,
        risk,
        components,
        exposure: c.exposure,
        evidence,
        approximate: c.approximate,
        aiReason: null,
      } satisfies RouteResult;
    }),
  );

  // ⑤ 안전 종합 점수 오름차순. 점수가 없는 경로는 뒤로 보낸다 (§5.2).
  scored.sort((a, b) => safetyOf(a) - safetyOf(b));

  // ⑥ 라벨 결정. AI가 후보 중에서 고르고, 실패하면 결정론적 규칙으로 돌아간다.
  const { routes, selection } = await assignLabels(scored, night, options.onStage);

  // §5.2 — `+N분`은 **최단 경로 기준**으로 계산해 모든 카드에 표시한다.
  const shortest = Math.min(...routes.map((r) => r.durationMin));
  for (const route of routes) route.deltaMin = route.durationMin - shortest;

  return { routes, riskFailed, selection };
}

// ── ⑥ 라벨 결정 (AI 선택 + 결정론적 폴백) ──────────────────────────────

const NO_SELECTION: RouteSelection = {
  source: "deterministic",
  summary: null,
  fallbackReason: null,
};

/** 모델에 넘길 집계 지표로 환산. **좌표·주소·장소명은 넣지 않는다** (README 개인정보 규칙). */
function toMetrics(r: RouteResult): RouteCandidateMetrics {
  const known = !r.exposure.unknown;
  return {
    id: r.id,
    durationMin: r.durationMin,
    distanceM: r.distanceM,
    weightedScore: r.risk?.weighted_score ?? null,
    exposurePenalty: known ? r.exposure.penalty : null,
    accidentZones: known ? r.exposure.accidents.length : null,
    accidentPassedThrough: known ? r.exposure.passedThroughCount : null,
    schoolZones: known ? r.exposure.schoolZones.length : null,
    components: r.components,
    unknownLengthM: r.risk?.unknown_length_m ?? 0,
    approximate: r.approximate,
  };
}

/**
 * `안전 우선`·`균형`을 정한다. `최단 거리`는 여기서도 알고리즘이 정한다.
 *
 * AI를 부르지 않는 경우가 둘 있다:
 *   · 후보가 1개      — 고를 것이 없다. 비교라는 행위 자체가 성립하지 않는다.
 *   · 점수 미확보     — `route_risk()`가 실패한 후보가 섞여 있으면 비교의 근거가
 *                       없다. 기존 규칙(§9.3)과 같은 판단이고, 근거 없는 표를
 *                       모델에 넘겨 그럴듯한 문장을 받아 오는 편이 더 나쁘다.
 */
async function assignLabels(
  scored: RouteResult[],
  night: boolean,
  onStage?: ((stage: RouteStage) => void) | undefined,
): Promise<{ routes: RouteResult[]; selection: RouteSelection }> {
  const fallback = (reason: RouteSelection["fallbackReason"]) => ({
    routes: relabelByMeasurement(scored),
    selection: { source: "deterministic" as const, summary: null, fallbackReason: reason },
  });

  if (scored.length < 2) return fallback(null);
  if (scored.some((r) => !Number.isFinite(scoreOf(r)))) return fallback("no-score");

  onStage?.("selecting");

  const fastest = scored.reduce((a, b) => (a.durationMin <= b.durationMin ? a : b));
  const choice = await selectRouteWithAi({
    data: { candidates: scored.map(toMetrics), night, shortestId: fastest.id },
  }).catch(() => null);

  if (!choice) return fallback("unavailable");

  const applied = applyAiChoice(scored, fastest, choice);
  if (!applied) return fallback("rejected");

  return {
    routes: applied,
    selection: { source: "ai", summary: choice.summary || null, fallbackReason: null },
  };
}

/**
 * 모델의 선택을 **제품 불변식 안에서만** 반영한다. 하나라도 어기면 null을 돌려
 * 결정론적 라벨링으로 넘긴다 — 모델을 신뢰하는 것과 검증을 생략하는 것은 다르다.
 *
 * 지키는 것:
 *   ① 고른 id가 후보 목록에 실제로 있을 것 (`route-ai.server.ts`가 1차로 거른다)
 *   ② `안전 우선`이 최단 경로보다 위험 지점 노출이 **많지 않을 것**
 *      — "더 위험해지는 우회는 어떤 이름으로도 카드가 될 수 없다"는
 *        ④단계 게이트와 같은 규칙이다. 여기서 풀면 그 게이트가 무의미해진다.
 *   ③ `균형`이 두 극단 **사이**에 실제로 있을 것 (`pickThree()`와 같은 엄격 부등호)
 *      — 조건을 못 맞추면 균형 카드만 버리고 두 장으로 돌려준다. 없는 선택지를
 *        지어내지 않는 편이 정직하다(§1.3).
 *   ④ 카드는 최대 3장, `safetyOf` 오름차순
 */
function applyAiChoice(
  scored: RouteResult[],
  fastest: RouteResult,
  choice: RouteAiChoice,
): RouteResult[] | null {
  const byId = new Map(scored.map((r) => [r.id, r]));
  const safest = byId.get(choice.safestId);
  if (!safest) return null;

  for (const route of scored) route.aiReason = null;

  /*
   * AI가 최단 경로를 그대로 골랐다 = 이 구간에는 더 안전한 대안이 없다는 판단이다.
   * 카드를 한 장만 낸다. `최단 거리`로 이름 붙이는 것은 결정론적 경로와 같다.
   */
  if (safest === fastest) {
    fastest.label = "최단 거리";
    return [fastest];
  }

  // ② 노출도 역전은 라벨 배분의 문제가 아니라 사실관계의 문제다. 통째로 폐기한다.
  if (exposureOf(safest) > exposureOf(fastest)) return null;

  const balanced = choice.balancedId ? byId.get(choice.balancedId) : undefined;
  const balancedOk =
    !!balanced &&
    balanced !== safest &&
    balanced !== fastest &&
    safetyOf(balanced) < safetyOf(fastest) &&
    balanced.durationMin < safest.durationMin;

  safest.label = "안전 우선";
  safest.aiReason = choice.safestReason || null;
  fastest.label = "최단 거리";

  if (balancedOk) {
    balanced.label = "균형";
    balanced.aiReason = choice.balancedReason;
  }

  const picked = balancedOk ? [safest, balanced, fastest] : [safest, fastest];
  return picked.slice(0, MAX_ROUTES).sort((a, b) => safetyOf(a) - safetyOf(b));
}

/** 점수가 없는 경로는 비교에서 항상 뒤로 간다 (§9.3). */
const scoreOf = (r: RouteResult) => r.risk?.weighted_score ?? Number.POSITIVE_INFINITY;

/** 위험 지점 노출 벌점. 원천을 못 받았으면 0으로 둔다 — 모름을 위험으로 세지 않는다. */
const exposureOf = (r: RouteResult) => (r.exposure.unknown ? 0 : r.exposure.penalty);

/**
 * 안전 비교용 종합 점수 = **격자 위험도 + 위험 지점 노출 벌점**.
 *
 * ⚠ **`weighted_score`만으로 안전을 판정하면 안 된다** (2026-08-17 진단).
 * `route_risk()`는 경로를 500m 격자와 교차시켜 교차 **길이**로 가중평균한다.
 * 그래서 1km 이하 경로에서는 점수가 "무엇을 피했는가"가 아니라 "어느 격자에
 * 몇 m를 머물렀는가"로 움직인다 — 야탑 일대 실측에서 이웃한 두 격자가
 * 28점과 9점이라, 200m를 저점 격자 쪽으로 옮겨 걷기만 해도 총점이 5~10점
 * 빠졌다. **아무것도 피하지 않고도.** 사용자가 "점수는 다른데 지도는 똑같다"고
 * 말한 상태가 이것이다.
 *
 * 노출 벌점을 더하면 그 착시가 사라진다. 벌점은 폴리곤과 경로를 직접
 * 교차시켜 얻은 값이고 `weighted_score`와 같은 눈금(0~100)이라 그대로 더할 수 있다.
 */
const safetyOf = (r: RouteResult) => {
  const base = scoreOf(r);
  return Number.isFinite(base) ? base + exposureOf(r) : base;
};

/**
 * 라벨과 카드 구성을 **최종 측정값으로 다시 정한다.**
 *
 * 다차원 안전성 평가: 소요 시간 · 격자 위험도 · **실제 위험 지점 노출도**의
 * 파레토 필터를 수행하고 최단 거리와 안전 우선 경로를 제공한다.
 *
 * 세 번째 축이 예전에는 `components["accident"]`였는데, 그 값 역시 500m 격자에서
 * 나온 파생값이라 세 축이 전부 같은 신호를 보고 있었다. 지금은 지도가 그리는
 * 원천(사고다발지역 폴리곤)을 직접 쓴다.
 */
function relabelByMeasurement(scored: RouteResult[]): RouteResult[] {
  if (scored.length < 2) {
    const only = scored[0];
    if (only) only.label = "최단 거리";
    return scored;
  }

  /*
   * 점수를 하나라도 못 받았으면 비교의 근거가 없다. 격자 단계의 라벨을 유지한다 (§9.3).
   * 다만 **장수 상한은 여기서도 지킨다.** 순위를 못 매기는 것과 카드를 다섯 장
   * 늘어놓는 것은 별개다 — 비교 근거가 없을수록 선택지를 늘리면 안 된다.
   */
  if (scored.some((r) => !Number.isFinite(scoreOf(r)))) return scored.slice(0, MAX_ROUTES);

  const front = scored.filter(
    (r) =>
      !scored.some((o) => {
        if (o === r) return false;
        const oTime = o.durationMin;
        const rTime = r.durationMin;
        const oScore = scoreOf(o);
        const rScore = scoreOf(r);
        const oExposure = exposureOf(o);
        const rExposure = exposureOf(r);

        const isTimeBetterOrEqual = oTime <= rTime;
        const isScoreBetterOrEqual = oScore <= rScore;
        const isExposureBetterOrEqual = oExposure <= rExposure;

        const isStrictlyBetter = oTime < rTime || oScore < rScore || oExposure < rExposure;

        return (
          isTimeBetterOrEqual && isScoreBetterOrEqual && isExposureBetterOrEqual && isStrictlyBetter
        );
      }),
  );

  return pickThree(front.length >= 2 ? front : scored);
}

/**
 * 파레토 앞면에서 **세 유형을 하나씩** 뽑는다 — `최단 거리` · `균형` · `안전 우선`.
 *
 * ⚠ **이 함수가 없으면 카드가 다섯 장 뜬다** (2026-08-17 사용자 보고).
 *   이전 구현은 파레토 앞면을 **통째로 돌려주고** 안전·최단이 아닌 나머지에
 *   전부 `균형`을 붙였다. 후보가 최대 5개(기준 1 + 변형 4)라 앞면이 넓으면
 *   `균형` 카드만 세 장이 나온다. `MAX_ROUTES = 3`은 격자 초안 단계에만
 *   적용돼 있었고 최종 목록에는 아무 상한도 없었다.
 *
 * **`균형`은 실제로 중간일 때만 만든다.** `16점 · 15분`짜리 카드가 `최단 거리`와
 * 점수·시간이 똑같은데 이름만 `균형`이면 그 이름이 거짓말이다. 조건을 통과하는
 * 후보가 없으면 **두 장만 돌려준다** — 없는 선택지를 지어내지 않는 편이 정직하다(§1.3).
 *
 * 반환 순서는 `safetyOf` 오름차순을 유지한다. 카드가 안전한 순으로 놓이는 것이
 * 이 화면의 읽기 순서이기 때문이다. 다만 `recommendation()`은 순서가 아니라
 * **라벨**로 안전 경로를 찾는다 — AI가 고르면 `safetyOf` 최솟값과 `안전 우선`이
 * 어긋날 수 있고, 그때 index 0을 안전 경로로 전제하면 배지가 엉뚱한 카드에 붙는다.
 */
function pickThree(pool: RouteResult[]): RouteResult[] {
  const safest = pool.reduce((a, b) => (safetyOf(a) <= safetyOf(b) ? a : b));
  const fastest = pool.reduce((a, b) => (a.durationMin <= b.durationMin ? a : b));

  if (safest === fastest) {
    safest.label = "최단 거리";
    return [safest];
  }

  /*
   * `균형` 후보 — 두 극단 **사이**에 실제로 있어야 한다.
   *   · 최단보다 안전하고 (safetyOf가 더 작다)
   *   · 안전 우선보다 빠르다 (durationMin이 더 작다)
   * 둘 다 **엄격 부등호**다. 하나라도 같으면 그 극단의 열등한 복사본일 뿐이다.
   */
  const middle = pool
    .filter((r) => r !== safest && r !== fastest)
    .filter((r) => safetyOf(r) < safetyOf(fastest) && r.durationMin < safest.durationMin)
    .sort((a, b) => safetyOf(a) - safetyOf(b))[0];

  safest.label = "안전 우선";
  fastest.label = "최단 거리";
  if (middle) middle.label = "균형";

  const picked = middle ? [safest, middle, fastest] : [safest, fastest];
  return picked.sort((a, b) => safetyOf(a) - safetyOf(b));
}

/**
 * §5.2 권장 배지 판정 및 구체적 데이터 기반 추천 사유 산출
 *
 * ⚠ 판정 기준이 **점수 차이 하나가 아니다.** 이전에는 `weighted_score` 폭이
 *   10점 미만이면 무조건 "차이가 크지 않습니다"로 끝냈는데, 그 사이에
 *   **사고다발지역을 실제로 2곳 피하는 경로**가 묻혔다. 500m 격자 평균은
 *   지점 하나의 위험을 희석하므로 폴리곤을 벗어나도 총점이 크게 안 움직인다.
 *   회피가 있었으면 점수 폭과 무관하게 권장한다 — 그쪽이 사용자가 실제로
 *   얻는 것이다.
 */
export function recommendation(routes: RouteResult[]): {
  recommendedId: string | null;
  shortestId: string | null;
  message: string | null;
  reasonDetail: string | null;
} {
  if (routes.length === 0) {
    return { recommendedId: null, shortestId: null, message: null, reasonDetail: null };
  }

  const shortest = routes.reduce((a, b) => (a.durationMin <= b.durationMin ? a : b));
  const scores = routes
    .map((r) => r.risk?.weighted_score)
    .filter((s): s is number => typeof s === "number");

  if (scores.length < 2) {
    return { recommendedId: null, shortestId: shortest.id, message: null, reasonDetail: null };
  }

  // 순서가 아니라 라벨로 찾는다 — `pickThree()` 머리말 참조.
  const safest = routes.find((r) => r.label === "안전 우선") ?? routes[0]!;
  const safestScore = Math.round(safest.risk?.weighted_score ?? 0);
  const shortestScore = Math.round(shortest.risk?.weighted_score ?? 0);
  const spread = Math.max(...scores) - Math.min(...scores);

  const exposureGain = describeExposureGain(shortest.exposure, safest.exposure);
  const avoidedZones = shortest.exposure.unknown
    ? 0
    : shortest.exposure.accidents.length - safest.exposure.accidents.length;

  if (spread < 10 && !exposureGain) {
    return {
      recommendedId: null,
      shortestId: shortest.id,
      message: "경로 간 위험도 차이가 크지 않습니다.",
      reasonDetail: `각 경로의 위험도 차이가 ${spread}점 이내이고, 회피되는 사고다발지역도 없어 보행 안전 수준이 유사합니다.`,
    };
  }

  const scoreDiff = shortestScore - safestScore;
  const timeDiff = safest.deltaMin;

  const reasons: string[] = [];

  // 회피 사실을 먼저 말한다. 점수보다 검증 가능한 근거다 (§1.3).
  if (exposureGain) {
    reasons.push(
      timeDiff > 0
        ? `최단 경로보다 ${timeDiff}분 더 걷는 대신 ${exposureGain}합니다.`
        : `${exposureGain}하면서도 소요 시간이 늘지 않습니다.`,
    );
  }

  if (timeDiff > 0 && scoreDiff > 0 && !exposureGain) {
    reasons.push(
      `최단 경로보다 ${timeDiff}분 더 소요되지만, 위험도가 ${scoreDiff}점 낮습니다 (${safestScore}점 vs ${shortestScore}점).`,
    );
  } else if (scoreDiff > 0) {
    reasons.push(`격자 위험도도 ${scoreDiff}점 낮습니다 (${safestScore}점 vs ${shortestScore}점).`);
  }

  if (safest.evidence.items.length > 0) {
    reasons.push(`남은 위험 요인: ${safest.evidence.badgeText}`);
  }

  const message =
    avoidedZones > 0
      ? `안전 우선 경로가 사고다발지역 ${avoidedZones}곳을 회피`
      : `안전 우선 경로가 최단 경로 대비 위험도 ${scoreDiff}점 낮음`;

  return {
    recommendedId: safest.id,
    shortestId: shortest.id,
    message,
    reasonDetail: reasons.join(" "),
  };
}

/** RouteCard의 `주요 위험` 칩 2개 (§4.3) */
export function topFactorLabels(
  risk: RouteRisk | null,
  components?: Record<string, number>,
): string[] {
  if (components && Object.keys(components).length > 0) {
    return Object.entries(components)
      .filter(([_, v]) => v >= 3)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2)
      .map(([key]) => COMPONENT_MAP[key]?.label ?? key);
  }
  if (!risk) return [];
  return risk.top_factors.slice(0, 2).map((key) => COMPONENT_MAP[key]?.label ?? key);
}

/*
 * §5.2 위험 구간 강조는 `route-hazards.ts`의 `collectRouteHazards()`가 맡는다.
 *
 * 여기 있던 `riskySubPaths()`는 `route_risk()` RPC의 `risky_segments`를
 * 폴리라인으로 환원하는 함수였다. 그런데 그 필드의 조건이 `score >= 70`인데
 * **risk_score 410행의 최고점이 65점**이라, 어떤 경로에서도 항상 빈 배열이
 * 돌아왔다 — 지도에 위험 표시가 하나도 뜨지 않은 원인이다.
 *
 * 대체 구현은 등급(§2.3)과 원천 레코드(사고다발지역·어린이보호구역)를 함께
 * 본다. 진단 경위는 `route-hazards.ts` 머리말에 적어 두었다.
 */
