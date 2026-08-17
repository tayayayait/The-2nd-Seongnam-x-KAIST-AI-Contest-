/**
 * 도로구간 위험도 오버레이 — Phase 6
 *
 * 이 프로젝트의 핵심 표현이다. "어느 길이 위험한가"에 직접 답한다.
 *
 * 화면 ②(안전경로)가 이미 같은 언어를 쓴다 (route-provider.ts RiskySubPath →
 * --risk-5 9px 폴리라인). 두 화면의 표현을 통일하면 학습비용이 0이 된다.
 *
 * ⚠ 색 단독 인코딩 금지 (§2.3): Polyline은 패턴 fill을 못 쓰므로
 *    **굵기**를 2차 채널로 쓴다. strokeWeightOf() 참조.
 */
import { gradeOf, strokeStyleOf, strokeWeightOf } from "@/lib/risk";
import { readCssVar } from "@/lib/naver-map";
import type { RoadLink } from "@/lib/data";

export interface SegmentOverlayOptions {
  links: RoadLink[];
  night: boolean;
  selectedId: number | null;
  zoomLevel?: number | undefined;
  onSelect: (link: RoadLink) => void;
}

export interface SegmentOverlayHandle {
  update(next: Partial<SegmentOverlayOptions>): void;
  destroy(): void;
}

/** 폴리라인 z 순서. 위험할수록 위에 그려야 교차점에서 가려지지 않는다. */
const Z_BASE = 10;

export function createSegmentOverlay(
  map: naver.maps.Map,
  options: SegmentOverlayOptions,
): SegmentOverlayHandle {
  const maps = window.naver.maps;
  let opts = options;

  /** link_id → 폴리라인. 뷰포트가 겹치면 재사용해 깜빡임을 막는다. */
  const lines = new Map<number, naver.maps.Polyline>();

  function paint() {
    const alive = new Set<number>();
    const hasSelection = opts.selectedId !== null;
    const currentZoom = opts.zoomLevel ?? 14;

    // 줌 레벨에 따른 굵기 스케일링 (LOD): 저배율에서 너무 두껍게 덮이지 않도록 방지
    const zoomScale = currentZoom <= 14 ? 0.65 : currentZoom === 15 ? 0.85 : 1.0;

    for (const link of opts.links) {
      if (link.path.length < 2) continue;
      alive.add(link.link_id);

      const score = opts.night ? (link.score_night ?? link.score) : link.score;
      const meta = gradeOf(score, link.confidence);
      const selected = opts.selectedId === link.link_id;

      const color = readCssVar(
        meta.grade === "unknown" ? "--risk-unknown" : `--risk-${meta.grade}`,
      );

      // 선택된 링크는 매우 두껍고(최소 10px) 선명하게, 비선택 링크는 줌에 맞게 스케일
      const baseWeight = strokeWeightOf(meta.grade);
      const weight = selected
        ? Math.max(10, Math.round(baseWeight * 1.5) + 4)
        : Math.max(2, Math.round(baseWeight * zoomScale));

      const style = strokeStyleOf(meta.grade);

      // 선택된 링크가 있을 때 비선택 링크는 0.35로 딤 처리하여 선택 링크를 부각
      const opacity = selected ? 1.0 : hasSelection ? 0.35 : 0.85;

      // 선택된 링크는 최상단(z=100)
      const z = selected ? 100 : Z_BASE + (meta.grade === "unknown" ? 0 : (meta.grade as number));

      const existing = lines.get(link.link_id);
      if (existing) {
        existing.setStyles("strokeColor", color);
        existing.setStyles("strokeWeight", weight);
        existing.setStyles("strokeOpacity", opacity);
        existing.setStyles("strokeStyle", style);
        existing.setOptions("zIndex", z);
        continue;
      }

      const line = new maps.Polyline({
        map,
        path: link.path.map((p) => new maps.LatLng(p.lat, p.lng)),
        strokeColor: color,
        strokeWeight: weight,
        strokeOpacity: opacity,
        strokeStyle: style,
        strokeLineCap: "round",
        strokeLineJoin: "round",
        clickable: true,
        zIndex: z,
      });

      maps.Event.addListener(line, "click", () => opts.onSelect(link));
      lines.set(link.link_id, line);
    }

    // 뷰포트 밖으로 빠진 링크를 정리한다.
    for (const [id, line] of lines) {
      if (alive.has(id)) continue;
      line.setMap(null);
      lines.delete(id);
    }
  }

  paint();

  return {
    update(next) {
      opts = { ...opts, ...next };
      paint();
    },
    destroy() {
      for (const line of lines.values()) line.setMap(null);
      lines.clear();
    },
  };
}
