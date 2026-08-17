/**
 * TMAP 보행자 경로 프록시 — 상세서 §5.2 / 계획서 §3.2
 *
 * **서버 전용이다.** `TMAP_APP_KEY`에는 VITE_ 접두어가 없으므로 클라이언트 번들에
 * 들어가지 않는다. 키는 핸들러 안에서만 읽는다.
 *
 * ⚠ **이 파일을 `src/lib/server/`로 옮기지 말 것 (계획서 F30).**
 * 빌드 프리셋이 `importProtection.client.files = ["**\/server\/**"]`를 걸어두어
 * 그 디렉터리는 클라이언트 그래프에서 import하는 순간 **500으로 막힌다.**
 * `createServerFn`이어도 예외가 아니다 — 검사는 RPC 변환보다 먼저 돈다.
 * 계획서 §3-8의 `server/…` 경로는 이 프리셋에서 성립하지 않는다.
 *
 * 실측으로 확인한 TMAP의 성질 (계획서 F28):
 *  - searchOption 0·4·30은 **같은 경로**를 준다. 10만 근소하게 다르다.
 *    → 대안경로 API가 아니다. 이것만으로는 §5.2의 3경로 비교가 성립하지 않는다.
 *  - `passList`(경유지)를 주면 경로가 실제로 크게 달라진다. (2688m → 4317m 확인)
 *    → 격자 A*가 고른 경유지를 넘겨 서로 다른 경로를 만든다.
 */
import { createServerFn } from "@tanstack/react-start";

export interface TmapRouteResult {
  /** WGS84 [lng, lat] 좌표열 */
  coordinates: [number, number][];
  distanceM: number;
  durationSec: number;
}

interface TmapFeature {
  geometry: { type: string; coordinates: unknown };
  properties?: { totalDistance?: number; totalTime?: number };
}

const ENDPOINT = "https://apis.openapi.sk.com/tmap/routes/pedestrian?version=1";

/** 경유지는 "x,y_x,y" 형식으로 최대 5개 */
function toPassList(waypoints: { lat: number; lng: number }[]): string | undefined {
  if (waypoints.length === 0) return undefined;
  return waypoints
    .slice(0, 5)
    .map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`)
    .join("_");
}

export const fetchTmapRoute = createServerFn({ method: "POST" })
  .inputValidator(
    (input: {
      origin: { lat: number; lng: number };
      destination: { lat: number; lng: number };
      waypoints?: { lat: number; lng: number }[];
    }) => input,
  )
  .handler(async ({ data }): Promise<TmapRouteResult | null> => {
    const key = process.env["TMAP_APP_KEY"];
    if (!key) return null;

    const passList = toPassList(data.waypoints ?? []);

    try {
      const res = await fetch(ENDPOINT, {
        method: "POST",
        headers: { appKey: key, "Content-Type": "application/json" },
        body: JSON.stringify({
          startX: String(data.origin.lng),
          startY: String(data.origin.lat),
          endX: String(data.destination.lng),
          endY: String(data.destination.lat),
          ...(passList ? { passList } : {}),
          startName: "출발",
          endName: "도착",
          reqCoordType: "WGS84GEO",
          resCoordType: "WGS84GEO",
        }),
      });

      if (!res.ok) return null;
      const body = (await res.json()) as { features?: TmapFeature[] };
      const features = body.features ?? [];
      if (features.length === 0) return null;

      // 응답은 Point(안내 지점)와 LineString(구간)이 섞여 온다. 선분만 이어 붙인다.
      const coordinates: [number, number][] = [];
      for (const f of features) {
        if (f.geometry.type !== "LineString") continue;
        for (const c of f.geometry.coordinates as [number, number][]) {
          const last = coordinates[coordinates.length - 1];
          // 구간 경계에서 같은 점이 중복된다. 연속 중복만 제거한다.
          if (last && last[0] === c[0] && last[1] === c[1]) continue;
          coordinates.push(c);
        }
      }
      if (coordinates.length < 2) return null;

      const head = features[0]?.properties ?? {};
      return {
        coordinates,
        distanceM: Number(head.totalDistance ?? 0),
        durationSec: Number(head.totalTime ?? 0),
      };
    } catch {
      // §9.3 — 공급자 실패는 예외로 던지지 않는다. 호출부가 폴백을 결정한다.
      return null;
    }
  });
