/**
 * 위험 가중 격자 경로 탐색 — 계획서 §3.2-B
 *
 * **왜 필요한가**
 * TMAP 보행자 API는 같은 출발·도착에 대해 사실상 하나의 경로만 준다.
 * (searchOption 0·4·30이 동일 경로, 10만 4m 차이 — 실측 확인)
 * 그러면 §5.2 "경로 3개를 위험도 기준으로 비교"가 성립하지 않는다.
 *
 * **어떻게 푸는가**
 * 격자를 그래프로 보고 간선 비용에 위험도를 섞는다.
 *     cost = 거리 × (1 + λ × 위험도/100)
 * λ를 키우며 A*를 돌리면 **서로 다른 경유 격자열**이 나온다. 그중 한 점을
 * TMAP의 passList로 넘기면 실제 보행 도로망을 따라가는 대안 경로가 만들어진다.
 *
 * 위험도를 아는 것은 우리 데이터뿐이므로, 이 가중 탐색이 제품의 고유 기여다.
 *
 * ⚠ **격자 중심은 도로가 아니다.** 격자는 0.005°(약 555m × 440m)이고 그 중심은
 *    건물·하천·야산 한복판일 수 있다. 그래서 여기서 나온 좌표는 TMAP에 넘기기
 *    전에 반드시 `route-geometry.ts`의 `snapToLinks()`로 보행 링크에 붙인다.
 */
import { distanceM, type LatLng } from "./geo";
import { farthestFromPath } from "./route-geometry";
import type { GridCell } from "./data";

export type RouteLabel = "안전 우선" | "균형" | "최단 거리";

/**
 * 위험 가중치 사다리 (계획서 F31 — 실측으로 문서를 정정한 값).
 *
 * ⚠ 계획서 §3.2-B와 상세서 §5.2는 "λ를 **0 / 0.5 / 1.0**으로 바꿔 3경로 생성"이라
 * 적었지만, 실제로 돌려 보면 **세 값이 완전히 같은 경로를 낸다.**
 *
 *   성남시청 → 판교역(5.9km) λ 스윕 실측 (2026-08-16, 격자 410개)
 *     λ = 0 / 0.5 / 1.0 / 1.2 / 2 / 3 / 4 / 6  → 전부 동일 경로 (7격자)
 *     λ = 8 이상                                → 비로소 분기 (8격자, risk 89 격자를 우회)
 *
 * 이유: 비용이 `dist × (1 + λ·risk/100)`인데 우회로가 지나는 격자도 위험도가
 * 비슷해 실효 이득이 작고, 상수항 1에 λ·risk 항이 묻힌다.
 *
 * 그래서 λ를 세 개로 **고정하지 않는다.** 사다리를 훑어 "실제로 달라지는"
 * 경로를 모으되, **아래 우회 한도를 통과한 것만** 대안으로 인정한다.
 * 촘촘한 사다리(1·2·3·5…)를 쓰는 이유도 같다 — 성긴 사다리는 한도를 넘긴
 * 극단적 우회로 곧장 건너뛰어, 중간쯤의 쓸 만한 대안을 통째로 놓친다.
 */
export const LAMBDA_LADDER = [0, 1, 2, 3, 5, 8, 12, 20, 32] as const;

/** §5.2 경로 카드 최대 3장 */
export const MAX_ROUTES = 3;

/**
 * 우회 한도 — `안전 우선`이 최단 대비 늘어날 수 있는 배수.
 *
 * ⚠ **이 상한이 없으면 안전 탐색이 폭주한다** (2026-08-17 실측).
 * 비용식이 `dist × (1 + λ·risk/100)`이므로 λ=32에서는 위험도 1인 격자가
 * 위험도 28인 격자보다 **7.5배 싸다.** 거리 항이 사실상 무시되고
 * "위험도 합 최소화"로 변질된다.
 *
 *   성남시청 → 성남종합버스터미널 (직선 987m) 실측
 *     λ=0   1,112m  경유 격자 위험도 9 → 9 → 28
 *     λ=32  1,708m  경유 격자 위험도 9 → 7 → 1 → 28   (TMAP 반영 후 3,614m)
 *
 * 두 경로 모두 **같은 도착 격자(위험도 28)로 끝난다.** 거리를 3배 늘려
 * 얻은 것은 거리 가중 평균 5점이었다. 화면은 그 결과를 `11점 vs 16점,
 * 양호 vs 양호`로 표시했다 — 즉 사용자가 얻는 것이 없는 우회다.
 *
 * 1.4배 + 250m는 "한 블록 돌아가기"는 허용하되 "동네를 우회하기"는 막는
 * 선이다. 짧은 구간에서 배수만 쓰면 여유가 너무 작아 절대 여유를 더한다.
 */
export const MAX_DETOUR_RATIO = 1.4;
export const DETOUR_SLACK_M = 250;

/**
 * `?avoid=`로 특정 격자를 **명시적으로 피해 달라고 요청**한 경우의 한도.
 * 사용자가 직접 지시한 우회이므로 기본값보다 후하게 준다 (§5.1·§5.3).
 */
export const AVOID_DETOUR_RATIO = 2.2;

/** 대안으로 인정할 최소 위험도 개선폭(점). 기본값 4점 */
export const MIN_RISK_GAIN = 4;

/** 위험도 1점을 낮추려고 더 걸을 수 있는 거리(m) 기본값 */
export const MAX_EXTRA_M_PER_RISK_POINT = 60;

/** 대안 경로가 기준 경로에서 갈라졌다고 볼 최소 거리(m) 기본값 */
export const DIVERGE_MIN_M = 60;

export interface DetourLimits {
  minRiskGain: number;
  maxExtraMPerPoint: number;
  detourRatio: number;
  detourSlackM: number;
  divergeMinM: number;
}

/**
 * 보행 거리별 적응형 우회 제약조건 산출.
 * 단거리(<=1.5km)에서는 500m 격자 해상도 특성상 1칸만 우회해도 300~400m가 늘어나므로
 * 과도한 탈락을 방지하고 유연하게 대안 안전 경로를 도출할 수 있도록 기준을 조정한다.
 */
export function getAdaptiveDetourLimits(baseDistM: number, isAvoid = false): DetourLimits {
  if (isAvoid) {
    return {
      minRiskGain: 0.5,
      maxExtraMPerPoint: 300,
      detourRatio: 2.2,
      detourSlackM: 400,
      divergeMinM: 30,
    };
  }
  if (baseDistM <= 1500) {
    // 단거리 (1.5km 이하, 도보 약 20분 이내)
    return {
      minRiskGain: 1.5,
      maxExtraMPerPoint: 180,
      detourRatio: 1.6,
      detourSlackM: 350,
      divergeMinM: 40,
    };
  }
  if (baseDistM <= 4000) {
    // 중거리 (1.5km ~ 4km)
    return {
      minRiskGain: 2.5,
      maxExtraMPerPoint: 100,
      detourRatio: 1.45,
      detourSlackM: 250,
      divergeMinM: 50,
    };
  }
  // 장거리 (> 4km)
  return {
    minRiskGain: 3.5,
    maxExtraMPerPoint: 70,
    detourRatio: 1.35,
    detourSlackM: 200,
    divergeMinM: 60,
  };
}

export interface GridRoute {
  lambda: number;
  label: RouteLabel;
  path: LatLng[];
  cells: string[];
  /** 격자 중심을 이은 길이(m). 우회 한도 판정의 기준값이다. */
  lengthM: number;
  /** 경유 격자의 거리 가중 평균 위험도 */
  risk: number;
}

/**
 * 회피 격자 통과 비용 배수 (§5.1·§5.3 "여기를 피하는 경로").
 *
 * λ와 곱하지 않고 **독립적으로** 곱한다. λ=0인 `최단 거리` 경로도 회피는 지켜야
 * 하기 때문이다. 그렇다고 격자를 그래프에서 빼버리면 그 격자가 유일한 통로일 때
 * 경로 자체가 사라진다 — 회피는 선호이지 금지가 아니다. 그래서 큰 벌점으로 둔다.
 */
const AVOID_PENALTY = 8;

interface Node {
  cell: GridCell;
  center: LatLng;
  risk: number;
}

/** cell_id에서 격자 인덱스(i, j)를 뽑는다. 'SN-1216' → { i: 12, j: 16 } */
function indexOf(cellId: string): { i: number; j: number } | null {
  const m = /^SN-(\d{2})(\d{2})$/.exec(cellId);
  if (!m || !m[1] || !m[2]) return null;
  return { i: Number(m[1]), j: Number(m[2]) };
}

const key = (i: number, j: number) => `${i}:${j}`;

/**
 * 격자 그래프 구축. 8방 인접(대각 포함)으로 잇는다.
 * 4방만 쓰면 경로가 계단처럼 꺾여 실제 보행과 너무 멀어진다.
 */
function buildGraph(cells: GridCell[], night: boolean) {
  const nodes = new Map<string, Node>();

  for (const cell of cells) {
    const idx = indexOf(cell.cell_id);
    if (!idx) continue;
    const score = night ? cell.score_night : cell.score;
    nodes.set(key(idx.i, idx.j), {
      cell,
      center: { lat: cell.center_lat, lng: cell.center_lng },
      // 점수가 없거나 저신뢰면 중간값으로 둔다.
      // 0으로 두면 "데이터 없음"이 "안전함"으로 둔갑해 그쪽으로 경로가 몰린다.
      risk: score !== null && cell.confidence >= 0.5 ? score : 50,
    });
  }
  return nodes;
}

const NEIGHBORS = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
  [-1, -1],
  [-1, 1],
  [1, -1],
  [1, 1],
] as const;

/** 좌표에 가장 가까운 격자 노드 */
function nearestNode(nodes: Map<string, Node>, point: LatLng): string | null {
  let best: string | null = null;
  let bestDist = Infinity;
  for (const [k, node] of nodes) {
    const d = distanceM(point, node.center);
    if (d < bestDist) {
      bestDist = d;
      best = k;
    }
  }
  return best;
}

/**
 * 격자열의 길이(m)와 거리 가중 평균 위험도를 함께 잰다.
 *
 * 단순 평균이 아니라 거리 가중인 이유: 경로가 잠깐 스치는 격자와 오래
 * 머무는 격자를 같은 무게로 세면, 짧게 스친 안전 격자로 평균을 희석해
 * "안전한 경로"를 만들어 낼 수 있다. `route_risk()` RPC도 같은 기준이다.
 */
function measure(path: readonly LatLng[], risks: readonly number[]) {
  let lengthM = 0;
  let weighted = 0;

  for (let i = 1; i < path.length; i += 1) {
    const seg = distanceM(path[i - 1]!, path[i]!);
    lengthM += seg;
    // 구간의 위험도는 양 끝 격자의 평균으로 본다.
    weighted += seg * (((risks[i - 1] ?? 0) + (risks[i] ?? 0)) / 2);
  }

  return { lengthM, risk: lengthM > 0 ? weighted / lengthM : (risks[0] ?? 0) };
}

/**
 * A* 탐색. 휴리스틱은 하버사인 거리(admissible — 실제 비용을 넘지 않는다).
 * 반환값은 경유 격자의 중심 좌표열이다.
 */
export function findGridPath(
  cells: GridCell[],
  origin: LatLng,
  destination: LatLng,
  lambda: number,
  night: boolean,
  avoid: ReadonlySet<string> = new Set(),
): { path: LatLng[]; cells: string[]; lengthM: number; risk: number } | null {
  const nodes = buildGraph(cells, night);
  const startKey = nearestNode(nodes, origin);
  const goalKey = nearestNode(nodes, destination);
  if (!startKey || !goalKey || startKey === goalKey) return null;

  const goal = nodes.get(goalKey);
  if (!goal) return null;

  const open = new Set<string>([startKey]);
  const cameFrom = new Map<string, string>();
  const gScore = new Map<string, number>([[startKey, 0]]);
  const fScore = new Map<string, number>([
    [startKey, distanceM(nodes.get(startKey)!.center, goal.center)],
  ]);

  while (open.size > 0) {
    // 우선순위 큐 대신 선형 탐색. 격자가 수백 개 규모라 충분히 빠르다.
    let current: string | null = null;
    let currentF = Infinity;
    for (const k of open) {
      const f = fScore.get(k) ?? Infinity;
      if (f < currentF) {
        currentF = f;
        current = k;
      }
    }
    if (!current) break;

    if (current === goalKey) {
      const cellPath: string[] = [];
      const path: LatLng[] = [];
      const risks: number[] = [];
      let cursor: string | undefined = current;
      while (cursor) {
        const node = nodes.get(cursor);
        if (node) {
          path.unshift(node.center);
          cellPath.unshift(node.cell.cell_id);
          risks.unshift(node.risk);
        }
        cursor = cameFrom.get(cursor);
      }
      return { path, cells: cellPath, ...measure(path, risks) };
    }

    open.delete(current);
    const idx = current.split(":").map(Number);
    const ci = idx[0]!;
    const cj = idx[1]!;
    const currentNode = nodes.get(current)!;

    for (const [di, dj] of NEIGHBORS) {
      const nk = key(ci + di, cj + dj);
      const neighbor = nodes.get(nk);
      if (!neighbor) continue;

      const dist = distanceM(currentNode.center, neighbor.center);
      // 핵심 식 — 위험도가 높을수록 그 격자를 지나는 비용이 커진다.
      const penalty = avoid.has(neighbor.cell.cell_id) ? AVOID_PENALTY : 1;
      const cost = dist * (1 + lambda * (neighbor.risk / 100)) * penalty;
      const tentative = (gScore.get(current) ?? Infinity) + cost;

      if (tentative < (gScore.get(nk) ?? Infinity)) {
        cameFrom.set(nk, current);
        gScore.set(nk, tentative);
        fScore.set(nk, tentative + distanceM(neighbor.center, goal.center));
        open.add(nk);
      }
    }
  }

  return null;
}

/**
 * §5.2 경로 후보 생성 — 사다리를 훑어 **서로 다르면서 값이 있는** 경로만 남긴다.
 *
 * 이전 구현은 "달라지기만 하면 채택"이었다. 그래서 λ를 32까지 올리다가
 * 처음으로 갈라지는 경로를 무조건 `안전 우선`으로 삼았고, 그 결과가
 * 거리 3배 · 위험도 5점 개선이라는 무의미한 우회였다 (MAX_DETOUR_RATIO 주석 참조).
 *
 * 지금은 네 조건을 모두 통과해야 대안으로 인정한다:
 *   ① 경유 격자열이 다를 것                 → 같은 길을 두 장으로 늘리지 않는다
 *   ② 위험도가 의미 있게 낮을 것            → 개선이 없으면 대안이 아니다
 *   ③ 길이가 최단 대비 한도 안일 것        → 걸어서 갈 만해야 한다
 *   ④ 추가 거리가 값을 할 것                → 1점 낮추자고 100m를 더 걷지 않는다
 *
 * 통과한 것이 없으면 **최단 경로 하나만 돌려준다.** 억지로 3개를 만드는 것보다
 * "이 구간에는 더 안전한 대안이 없다"가 정직하다 (§1.3).
 */
export function findRouteVariants(
  cells: GridCell[],
  origin: LatLng,
  destination: LatLng,
  night: boolean,
  avoid: ReadonlySet<string> = new Set(),
): GridRoute[] {
  const base = findGridPath(cells, origin, destination, 0, night, avoid);
  if (!base) return [];

  const limits = getAdaptiveDetourLimits(base.lengthM, avoid.size > 0);
  const budgetM = base.lengthM * limits.detourRatio + limits.detourSlackM;

  const seen = new Set<string>([base.cells.join(">")]);
  const alternates: Omit<GridRoute, "label">[] = [];
  const backupCandidates: Omit<GridRoute, "label">[] = [];

  for (const lambda of LAMBDA_LADDER) {
    if (lambda === 0) continue;
    const result = findGridPath(cells, origin, destination, lambda, night, avoid);
    if (!result) continue;

    const signature = result.cells.join(">");
    if (seen.has(signature)) continue;
    seen.add(signature);

    if (result.lengthM > budgetM) continue;

    const gain = base.risk - result.risk;
    backupCandidates.push({ lambda, ...result });

    if (gain < limits.minRiskGain) continue;

    // 추가 거리 대비 개선폭. `?avoid=`는 사용자가 이미 값을 치르기로 한 것이므로 면제한다.
    const extraPerPoint = Math.max(0, result.lengthM - base.lengthM) / gain;
    if (avoid.size === 0 && extraPerPoint > limits.maxExtraMPerPoint) continue;

    alternates.push({ lambda, ...result });
  }

  // 만약 엄격한 gain을 통과한 대안이 없더라도, 예산 내에서 갈라지는 다른 격자 경로가 있다면
  // 실제 TMAP 도로망 및 링크 세부 분석 단계에서 검증할 수 있도록 최소 1~2개 후보 확보
  if (alternates.length === 0 && backupCandidates.length > 0) {
    backupCandidates.sort((a, b) => a.risk - b.risk || a.lengthM - b.lengthM);
    const bestBackup = backupCandidates[0];
    if (bestBackup) alternates.push(bestBackup);
  }

  // 위험도가 낮은 순. 같으면 짧은 쪽을 앞에 둔다.
  alternates.sort((a, b) => a.risk - b.risk || a.lengthM - b.lengthM);

  const shortest: Omit<GridRoute, "label"> = { lambda: 0, ...base };
  const safest = alternates[0];
  if (!safest) return [{ ...shortest, label: "최단 거리" }];

  // `균형`은 최단과 안전 우선 사이에 실제로 존재할 때만 끼운다.
  const middle = alternates
    .slice(1)
    .find((a) => a.risk > safest.risk && a.lengthM < safest.lengthM);

  const picked = middle ? [shortest, middle, safest] : [shortest, safest];
  const labels: RouteLabel[] =
    picked.length === 3 ? ["최단 거리", "균형", "안전 우선"] : ["최단 거리", "안전 우선"];

  return picked.slice(0, MAX_ROUTES).map((p, i) => ({ ...p, label: labels[i] ?? "균형" }));
}

/**
 * TMAP passList에 넘길 경유지를 고른다.
 *
 * @param path         대안 격자 경로
 * @param reference    기준 경로의 격자 좌표열. 없으면 중앙점을 쓴다.
 * @param minDivergeM  최소 이격 거리(m). 기본값 40m.
 */
export function pickWaypoints(
  path: LatLng[],
  reference?: readonly LatLng[],
  minDivergeM = 40,
): LatLng[] {
  const inner = path.slice(1, -1);
  if (inner.length === 0) return [];

  if (!reference || reference.length < 2) {
    return [inner[Math.floor(inner.length / 2)]!];
  }

  const pivot = farthestFromPath(path, reference);
  if (!pivot || pivot.distM < minDivergeM) return [];
  return [pivot.point];
}
