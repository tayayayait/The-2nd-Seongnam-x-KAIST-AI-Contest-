/**
 * 동(洞) Choropleth 오버레이 — Phase 3
 *
 * 격자(grid-overlay.ts)를 대체한다. 500m 사각형 대신 행정동 경계로 칠하면
 *   - base map 도로명·지명이 살아나 위치 인지가 회복되고
 *   - "우리 동"이라는 시민 언어와 단위가 맞는다
 *
 * ⚠ 격자와 달리 **패턴(해칭)을 쓸 수 없다.** naver.maps.Polygon은
 *    fillColor + fillOpacity만 지원하고 SVG 패턴 fill을 받지 않는다.
 *    §2.3 "색 단독 인코딩 금지"는 **동 이름 + 평균 점수 숫자 라벨**로 충족한다
 *    (기존 dongMarkerEl과 같은 전략).
 */
import { gradeOf } from "@/lib/risk";
import { readCssVar } from "@/lib/naver-map";
import type { DongAggregate } from "./naver-map";

export interface DongBoundary {
  name: string;
  gu: string;
  ring: [number, number][];
}

export interface DongOverlayOptions {
  aggregates: DongAggregate[];
  selectedDong: string | null;
  /** 면 불투명도. zoom ≥ 13에서는 낮춰 도로가 비치게 한다 */
  fillOpacity: number;
  onSelect: (dong: string) => void;
}

export interface DongOverlayHandle {
  update(next: Partial<DongOverlayOptions>): void;
  destroy(): void;
}

let boundaryCache: Promise<DongBoundary[]> | null = null;

export function loadDongBoundaries(): Promise<DongBoundary[]> {
  if (boundaryCache) return boundaryCache;
  boundaryCache = fetch("/geo/seongnam-dong.json")
    .then((r) => {
      if (!r.ok) throw new Error(`dong ${r.status}`);
      return r.json() as Promise<{ dongs: DongBoundary[] }>;
    })
    .then((j) => j.dongs)
    .catch((err: Error) => {
      boundaryCache = null;
      console.warn("[dong] 동 경계를 불러오지 못했습니다.", err.message);
      return [];
    });
  return boundaryCache;
}

export function createDongOverlay(
  map: naver.maps.Map,
  boundaries: DongBoundary[],
  options: DongOverlayOptions,
): DongOverlayHandle {
  const maps = window.naver.maps;
  let opts = options;

  /** 동 이름 → 폴리곤. 갱신 시 재생성하지 않고 스타일만 갈아끼운다. */
  const polygons = new Map<string, naver.maps.Polygon>();

  for (const b of boundaries) {
    const polygon = new maps.Polygon({
      map,
      paths: [b.ring.map(([lat, lng]) => new maps.LatLng(lat, lng))],
      fillColor: readCssVar("--risk-unknown"),
      fillOpacity: 0.4,
      strokeColor: readCssVar("--map-boundary"),
      strokeWeight: 1,
      strokeOpacity: 0.35,
      clickable: true,
      zIndex: 3,
    });
    maps.Event.addListener(polygon, "click", () => opts.onSelect(b.name));
    polygons.set(b.name, polygon);
  }

  function paint() {
    const byName = new Map(opts.aggregates.map((a) => [a.dong, a]));

    for (const [name, polygon] of polygons) {
      const agg = byName.get(name);
      const selected = opts.selectedDong === name;

      const targetPolygon = polygon as unknown as {
        setOptions: (opts: Record<string, unknown>) => void;
      };

      if (!agg) {
        // 필터에 걸러졌거나 데이터가 없는 동 — 회색 + 거의 투명
        targetPolygon.setOptions({
          fillColor: readCssVar("--risk-unknown"),
          fillOpacity: opts.fillOpacity * 0.4,
          strokeWeight: 1,
          strokeOpacity: 0.25,
        });
        continue;
      }

      const meta = gradeOf(agg.avgScore, 1);
      targetPolygon.setOptions({
        fillColor: readCssVar(meta.grade === "unknown" ? "--risk-unknown" : `--risk-${meta.grade}`),
        fillOpacity: selected ? Math.min(1, opts.fillOpacity + 0.2) : opts.fillOpacity,
        strokeColor: selected ? readCssVar("--primary") : readCssVar("--map-boundary"),
        strokeWeight: selected ? 3 : 1,
        strokeOpacity: selected ? 1 : 0.35,
      });
    }
  }

  paint();

  return {
    update(next) {
      opts = { ...opts, ...next };
      paint();
    },
    destroy() {
      for (const p of polygons.values()) p.setMap(null);
      polygons.clear();
    },
  };
}
