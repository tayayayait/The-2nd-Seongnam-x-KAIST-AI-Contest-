/**
 * 성남시 행정경계 오버레이 — Phase 2
 *
 * 폴리곤 2장으로 구성한다.
 *   1) 마스크 — 바깥 링(세계 사각형) + 안쪽 링(성남 경계)의 도넛.
 *      `PolygonOptions.paths`가 `ArrayOfCoords[]`(다중 링)를 받으므로
 *      링 하나만 추가하면 구멍이 뚫린다 (typings L806 확인).
 *   2) 외곽선 — fill 없이 stroke만.
 *
 * 왜 grid-overlay처럼 SVG OverlayView를 쓰지 않는가:
 * 경계선은 패턴이 필요 없고 도형이 2개뿐이라 네이티브 Polygon이 더 싸다.
 * OverlayView는 draw()가 매 프레임 좌표를 다시 계산하는데,
 * 점 수천 개짜리 경계를 그렇게 처리하면 드래그가 끊긴다.
 */
import { readCssVar } from "@/lib/naver-map";

export interface BoundaryData {
  /** [lat, lng] 쌍의 링 목록. public/geo/seongnam.json 포맷 */
  rings: [number, number][][];
}

export interface BoundaryOverlayHandle {
  destroy(): void;
  /** 경계 전체가 화면에 들어오게 맞춘다 */
  fit(map: naver.maps.Map): void;
}

/** 마스크의 바깥 링. 성남시를 충분히 감싸는 사각형이면 된다. */
const WORLD_RING: [number, number][] = [
  [36.9, 126.5],
  [38.0, 126.5],
  [38.0, 127.8],
  [36.9, 127.8],
];

let cache: Promise<BoundaryData> | null = null;

/** 경계 JSON을 1회만 받아 캐싱한다. 지도 재마운트마다 다시 받지 않는다. */
export function loadBoundary(): Promise<BoundaryData> {
  if (cache) return cache;
  cache = fetch("/geo/seongnam.json")
    .then((res) => {
      if (!res.ok) throw new Error(`boundary ${res.status}`);
      return res.json() as Promise<BoundaryData>;
    })
    .catch((err: Error) => {
      // 실패해도 지도는 살아야 한다. 빈 경계를 돌려 마스크 없이 진행한다.
      cache = null;
      console.warn("[boundary] 경계 데이터를 불러오지 못했습니다.", err.message);
      return { rings: [] };
    });
  return cache;
}

export function createBoundaryOverlay(
  map: naver.maps.Map,
  data: BoundaryData,
): BoundaryOverlayHandle {
  const maps = window.naver.maps;
  const shapes: naver.maps.Polygon[] = [];

  const toPath = (ring: [number, number][]) => ring.map(([lat, lng]) => new maps.LatLng(lat, lng));

  if (data.rings.length > 0) {
    // ── 1) 마스크 (도넛) ──────────────────────────────────────────
    shapes.push(
      new maps.Polygon({
        map,
        paths: [toPath(WORLD_RING), ...data.rings.map(toPath)],
        fillColor: readCssVar("--map-mask", "rgb(15 23 42 / 0.45)"),
        fillOpacity: 1,
        strokeWeight: 0,
        // 마스크가 클릭을 먹으면 그 아래 지도 조작이 막힌다.
        clickable: false,
        zIndex: 1,
      }),
    );

    // ── 2) 외곽선 ────────────────────────────────────────────────
    for (const ring of data.rings) {
      shapes.push(
        new maps.Polygon({
          map,
          paths: [toPath(ring)],
          fillOpacity: 0,
          strokeColor: readCssVar("--map-boundary"),
          strokeWeight: 2.5,
          strokeOpacity: 0.9,
          strokeLineJoin: "round",
          clickable: false,
          zIndex: 2,
        }),
      );
    }
  }

  return {
    destroy() {
      for (const s of shapes) s.setMap(null);
      shapes.length = 0;
    },
    fit(target) {
      const all = data.rings.flat();
      if (all.length === 0) return;
      const first = all[0]!;
      const bounds = new maps.LatLngBounds(
        new maps.LatLng(first[0], first[1]),
        new maps.LatLng(first[0], first[1]),
      );
      for (const [lat, lng] of all) bounds.extend(new maps.LatLng(lat, lng));
      target.fitBounds(bounds, { top: 24, right: 24, bottom: 24, left: 24 });
    },
  };
}
