/**
 * 경로 기하 정리 — 상세서 §5.2 / 계획서 §3.2-B
 *
 * **왜 이 파일이 생겼나 (2026-08-17 실측 진단)**
 *
 * `안전 우선` 경로가 지도에서 중간에 끊긴 것처럼 보이고, 실제 도로와 맞지 않는
 * 선분이 튀어나오는 현상이 있었다. TMAP 응답을 그대로 받아 확인한 결과
 * **폴리라인은 끊겨 있지 않았다.** 구간 사이 간격은 전부 0m였다.
 *
 * 진짜 원인은 `왕복(spur)`이다. 성남시청 → 성남종합버스터미널(직선 987m) 실측:
 *
 *   #9  Line 372m  ──▶ 경유지(PP1)에 도착
 *   #11 Line 372m  ◀── **같은 좌표열을 그대로 되짚어 돌아온다**
 *   #13 Line 141m  ◀── 앞서 지나온 142m 구간을 반대로 되짚는다
 *   #15 Line 125m  ◀── 여수대로 394m 중 125m를 되짚는다
 *
 * 폴리라인이 자기 자신을 되짚으면 화면에서는 **도로에서 튀어나온 막대기 하나**로
 * 보인다. 왕복분이 정확히 겹쳐 그려지므로 갈 때와 올 때가 구분되지 않고,
 * 접히는 지점에서 선이 끊긴 것처럼 읽힌다. 사용자가 본 것이 바로 이것이다.
 *
 * 왕복이 생긴 이유는 `pickWaypoints()`가 **격자 중심 좌표를 TMAP passList로
 * 그대로 넘겼기** 때문이다. 격자는 0.005°(약 555m × 440m)라 그 중심은
 * 건물 한복판·하천·공원처럼 보행로가 아닌 곳인 경우가 흔하다. TMAP은 경유지를
 * **반드시 지나야 하는 지점**으로 취급하므로, 가장 가까운 보행 노드가 막다른
 * 골목이면 거기까지 들어갔다가 온 길로 되돌아 나온다.
 *
 * 그래서 두 겹으로 막는다:
 *   ① `snapToLinks()`  — 경유지를 실제 보행 링크 위로 당겨 막다른 스냅을 예방
 *   ② `removeSpurs()`  — 그럼에도 남은 왕복은 기하에서 잘라낸다
 */
import { distanceM, type LatLng } from "./geo";

/** 위도 1° 당 미터. 경도는 여기에 cos(위도)를 곱한다. */
const DEG_M = 111_320;
const toRad = (deg: number) => (deg * Math.PI) / 180;

interface XY {
  x: number;
  y: number;
}

/**
 * 국소 평면 투영. 성남시 정도의 범위(20km)에서는 정거원통도법의 오차가
 * 0.1% 미만이라 스냅·수선 계산에 충분하다. 최종 거리는 항상 하버사인
 * (`distanceM`)으로 다시 잰다.
 */
function projector(ref: LatLng) {
  const k = Math.cos(toRad(ref.lat));
  return {
    to: (p: LatLng): XY => ({ x: (p.lng - ref.lng) * k * DEG_M, y: (p.lat - ref.lat) * DEG_M }),
    from: (q: XY): LatLng => ({
      lat: ref.lat + q.y / DEG_M,
      lng: ref.lng + q.x / (k * DEG_M),
    }),
  };
}

/** 선분 ab 위에서 p에 가장 가까운 점과 그 거리(m) */
function closestOnSegment(p: LatLng, a: LatLng, b: LatLng): { point: LatLng; distM: number } {
  const proj = projector(p);
  const pa = proj.to(a);
  const pb = proj.to(b);
  const dx = pb.x - pa.x;
  const dy = pb.y - pa.y;
  const len2 = dx * dx + dy * dy;

  // 길이 0인 선분(중복점)은 끝점 자체가 답이다.
  if (len2 === 0) return { point: a, distM: distanceM(p, a) };

  // p는 원점이므로 t = -(pa·d)/|d|²
  const t = Math.max(0, Math.min(1, -(pa.x * dx + pa.y * dy) / len2));
  const point = proj.from({ x: pa.x + t * dx, y: pa.y + t * dy });
  return { point, distM: distanceM(p, point) };
}

/** 폴리라인 위에서 p에 가장 가까운 점 */
export function closestOnPath(
  p: LatLng,
  path: readonly LatLng[],
): { point: LatLng; distM: number } | null {
  if (path.length === 0) return null;
  if (path.length === 1) return { point: path[0]!, distM: distanceM(p, path[0]!) };

  let best: { point: LatLng; distM: number } | null = null;
  for (let i = 1; i < path.length; i += 1) {
    const hit = closestOnSegment(p, path[i - 1]!, path[i]!);
    if (!best || hit.distM < best.distM) best = hit;
  }
  return best;
}

/** 점에서 폴리라인까지의 최단 거리(m). 폴리라인이 비면 무한대. */
export function distanceToPathM(p: LatLng, path: readonly LatLng[]): number {
  return closestOnPath(p, path)?.distM ?? Number.POSITIVE_INFINITY;
}

/**
 * 경유지를 실제 보행 링크 위로 당긴다.
 *
 * `maxSnapM`보다 먼 링크밖에 없으면 **원래 좌표를 그대로 돌려준다.** 억지로
 * 먼 링크에 붙이면 경유지가 다른 골목으로 옮겨가 경로의 의미가 바뀐다.
 */
export function snapToLinks(
  point: LatLng,
  links: readonly { path: LatLng[] }[],
  maxSnapM = 120,
): LatLng {
  let best: { point: LatLng; distM: number } | null = null;

  for (const link of links) {
    if (link.path.length < 2) continue;
    // 링크 전체를 훑기 전에 첫 점으로 값싸게 거른다. 링크는 보통 100m 미만이라
    // 첫 점이 500m 밖이면 그 링크 위 어떤 점도 후보가 되지 못한다.
    if (distanceM(point, link.path[0]!) > 500) continue;

    const hit = closestOnPath(point, link.path);
    if (hit && (!best || hit.distM < best.distM)) best = hit;
  }

  return best && best.distM <= maxSnapM ? best.point : point;
}

/** 같은 지점으로 볼 거리(m). TMAP 좌표는 소수점 7자리라 완전 일치가 오히려 드물다. */
const SAME_POINT_M = 6;

/** 연속 중복점 제거 임계(m) */
const DUPLICATE_M = 0.5;

/**
 * 왕복(spur) 제거.
 *
 * 스택을 쌓아 가다가 새 점이 **직전-직전 점**과 사실상 같으면, 사이에 낀
 * 점을 뾰족한 가지의 끝으로 보고 걷어낸다. 이를 반복하면 길이에 상관없이
 * 되짚어 온 구간 전체가 접혀 사라진다.
 *
 *   A B C D C B A E  →  A E
 *
 * 임계를 6m로 잡은 이유: 실측한 왕복은 **좌표가 완전히 동일**했다(간격 0m).
 * 값을 키우면 횡단보도 중앙분리대처럼 좁게 꺾이는 정상 구간까지 접힌다.
 *
 * ⚠ 이 함수는 기하를 바꾼다. 따라서 거리·소요시간은 TMAP이 준 값을 그대로
 *    쓰면 안 되고 **정리된 기하에서 다시 계산해야 한다** (route-provider 참조).
 */
export function removeSpurs(path: readonly LatLng[], epsM = SAME_POINT_M): LatLng[] {
  const out: LatLng[] = [];

  for (const p of path) {
    const last = out[out.length - 1];
    if (last && distanceM(last, p) <= DUPLICATE_M) continue;

    while (out.length >= 2 && distanceM(out[out.length - 2]!, p) <= epsM) {
      out.pop();
    }

    const top = out[out.length - 1];
    // 가지를 걷어낸 뒤 꼭대기가 곧 이 점이면 다시 넣지 않는다.
    if (top && distanceM(top, p) <= epsM) continue;
    out.push(p);
  }

  return out;
}

/**
 * 경로가 기준선에서 가장 크게 벗어나는 지점.
 *
 * `안전 우선` 경로의 성격은 결국 "기준(최단) 경로에서 어디로 얼마나 비켰는가"
 * 하나로 요약된다. 그 한 점만 경유지로 넘기면 TMAP이 나머지를 자연스럽게
 * 이어 준다 — 경유지를 여러 개 박을수록 왕복이 생길 자리만 늘어난다.
 */
export function farthestFromPath(
  path: readonly LatLng[],
  reference: readonly LatLng[],
): { point: LatLng; distM: number } | null {
  if (path.length === 0 || reference.length === 0) return null;

  let best: { point: LatLng; distM: number } | null = null;
  // 양 끝은 출발·도착과 붙어 있어 항상 편차가 작다. 안쪽만 본다.
  for (let i = 1; i < path.length - 1; i += 1) {
    const p = path[i]!;
    const d = distanceToPathM(p, reference);
    if (!best || d > best.distM) best = { point: p, distM: d };
  }
  return best;
}

/**
 * 두 경로가 사실상 같은 길인지.
 *
 * A의 각 점이 B에서 `toleranceM` 안에 있고 그 반대도 성립하면 같다고 본다.
 * 경유지를 다르게 넣어도 TMAP이 같은 길을 돌려주는 경우가 흔한데
 * (계획서 F28), 같은 선을 카드 두 장으로 늘어놓으면 없는 선택지를
 * 있는 것처럼 보이게 한다.
 */
export function sameRoute(a: readonly LatLng[], b: readonly LatLng[], toleranceM = 40): boolean {
  if (a.length < 2 || b.length < 2) return false;
  const covered = (from: readonly LatLng[], to: readonly LatLng[]) =>
    from.every((p) => distanceToPathM(p, to) <= toleranceM);
  return covered(a, b) && covered(b, a);
}

/**
 * `a`가 `b`에서 실제로 갈라져 있는 길이의 **비율**(0~1).
 *
 * **왜 `sameRoute()`만으로는 부족한가 (2026-08-17 진단)**
 *
 * `sameRoute()`는 "완전히 같은가"에만 답한다. 그래서 700m 중 40m만 다른 경로도
 * "다른 길"로 통과시킨다. 그 결과가 사용자가 본 화면이다 — 카드는 두 장인데
 * 지도에 그려진 두 선이 거의 겹쳐 **"안전 우선과 최단 거리의 차이가 느껴지지
 * 않는다."** 카드가 두 장이라는 사실 자체가 "선택지가 있다"는 주장인데,
 * 95%를 공유하는 선은 그 주장을 뒷받침하지 못한다.
 *
 * 비율로 재면 "얼마나 다른가"에 임계를 걸 수 있다. 선분 중점이 `toleranceM`
 * 밖이면 그 선분 전체를 갈라진 것으로 세는 근사를 쓴다 — TMAP 좌표는 촘촘해
 * (보통 10m 미만 간격) 중점 하나로 선분을 대표해도 오차가 작고, 점 단위로
 * 세는 것보다 **길이 기준**이라 짧은 지그재그가 비율을 부풀리지 않는다.
 */
export function divergenceRatio(
  a: readonly LatLng[],
  b: readonly LatLng[],
  toleranceM = 40,
): number {
  if (a.length < 2 || b.length < 2) return 0;

  let total = 0;
  let diverged = 0;

  for (let i = 1; i < a.length; i += 1) {
    const p1 = a[i - 1]!;
    const p2 = a[i]!;
    const segLen = distanceM(p1, p2);
    if (segLen <= 0) continue;
    total += segLen;

    const mid = { lat: (p1.lat + p2.lat) / 2, lng: (p1.lng + p2.lng) / 2 };
    if (distanceToPathM(mid, b) > toleranceM) diverged += segLen;
  }

  return total > 0 ? diverged / total : 0;
}

/**
 * 위험 지점을 **비켜 가는** 경유지 후보를 만든다.
 *
 * ⚠ **이전 구현은 위험 지점이 어디 있는지 몰랐다** (2026-08-17 진단).
 *   인자가 좌표 하나뿐이라 진행 방향의 좌·우로 180m씩 기계적으로 찍었고,
 *   위험 지점이 어느 쪽에 있는지·구역이 얼마나 큰지를 보지 않았다. 그래서
 *   **위험 지점 쪽으로 우회하는 경유지**가 절반의 확률로 나왔고, 180m가
 *   구역 반경보다 짧으면 우회로가 같은 구역을 다시 통과했다. `안전 우선`
 *   경로가 사고다발지역을 그대로 지나던 직접 원인이다.
 *
 * 지금은 세 가지를 고친다:
 *   ① 위험 지점이 경로의 **어느 쪽**에 있는지 법선 방향 부호로 판정하고
 *   ② 그 **반대쪽**을 첫 후보로 돌려주며
 *   ③ 비켜 갈 거리를 `구역 반경 + 여유`로 잡아 구역을 확실히 벗어나게 한다
 *
 * 반대쪽이 하천·옹벽이라 보행 링크가 없을 수 있으므로 원래 쪽도 후보로 남긴다
 * — 호출부가 `snapToLinks()`로 거른다.
 */
export function createAvoidanceWaypoints(
  hazard: { position: LatLng; radiusM?: number | undefined },
  path: readonly LatLng[],
  clearanceM = 120,
): LatLng[] {
  if (path.length < 2) return [];
  const hit = closestOnPath(hazard.position, path);
  if (!hit) return [];

  const proj = projector(hit.point);

  // 앵커가 놓인 선분의 진행 방향. 가장 가까운 선분 하나를 대표로 쓴다.
  let dirX = 1;
  let dirY = 0;
  let bestD = Number.POSITIVE_INFINITY;

  for (let i = 1; i < path.length; i += 1) {
    const p1 = path[i - 1]!;
    const p2 = path[i]!;
    const d = closestOnSegment(hit.point, p1, p2).distM;
    if (d >= bestD) continue;

    const xy1 = proj.to(p1);
    const xy2 = proj.to(p2);
    const dx = xy2.x - xy1.x;
    const dy = xy2.y - xy1.y;
    const len = Math.hypot(dx, dy);
    if (len <= 0.1) continue;

    bestD = d;
    dirX = dx / len;
    dirY = dy / len;
  }

  // 진행 방향에 수직인 단위 법선
  const nx = -dirY;
  const ny = dirX;

  // 위험 지점이 법선의 어느 쪽에 있는지. 양수면 법선 방향, 음수면 반대편.
  const hazardXY = proj.to(hazard.position);
  const side = hazardXY.x * nx + hazardXY.y * ny;

  // 구역을 확실히 벗어날 거리. 반경을 모르면 여유만으로 잡는다.
  const offsetM = (hazard.radiusM ?? 0) + clearanceM;

  const at = (sign: number) => proj.from({ x: nx * sign * offsetM, y: ny * sign * offsetM });

  // 위험 지점이 사실상 경로 위에 있으면 어느 쪽으로 비켜도 같다. 둘 다 후보로 낸다.
  const ON_PATH_M = 5;
  if (Math.abs(side) < ON_PATH_M) return [at(1), at(-1)];

  // 위험 지점의 반대쪽이 첫 후보다.
  const away = side > 0 ? -1 : 1;
  return [at(away), at(-away)];
}
