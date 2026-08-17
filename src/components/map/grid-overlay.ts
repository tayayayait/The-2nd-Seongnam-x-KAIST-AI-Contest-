/**
 * 격자 오버레이 — 상세서 §5.1 / 계획서 §3.1-a
 *
 * **왜 naver.maps.Polygon을 쓰지 않는가**
 * 네이버 지도 Polygon은 fillColor + fillOpacity만 지원하고 SVG 패턴 fill을
 * 지원하지 않는다. 패턴 없이 색상만 쓰면 §2.3의 색약·흑백 대응 요구
 * (등급 3 이상 패턴 병기)를 만족할 수 없다.
 *
 * 그래서 OverlayView의 overlayLayer 페인에 <svg> 한 장을 얹고,
 * getProjection()으로 좌표를 픽셀로 변환해 <rect>를 직접 그린다.
 * 부수 효과로 폴리곤 1,200개가 오버레이 객체 1,200개가 아니라
 * SVG 노드 1장이 되어 §10.7 성능 목표에도 유리하다.
 *
 * OverlayView는 SDK 로드 후에만 존재하므로 클래스를 지연 정의한다.
 */
import { gradeOf } from "@/lib/risk";
import type { GridCell } from "@/lib/data";

const SVG_NS = "http://www.w3.org/2000/svg";

export interface GridOverlayOptions {
  cells: GridCell[];
  night: boolean;
  selectedId: string | null;
  onSelect: (cell: GridCell) => void;
}

export interface GridOverlayHandle {
  setMap(map: naver.maps.Map | null): void;
  update(next: Partial<GridOverlayOptions>): void;
  destroy(): void;
}

/**
 * OverlayView 서브클래스를 만들어 반환한다.
 * `loadNaverMaps()` 이후에만 호출할 것.
 */
export function createGridOverlay(options: GridOverlayOptions): GridOverlayHandle {
  const maps = window.naver.maps;

  class GridOverlay extends maps.OverlayView {
    private svg: SVGSVGElement;
    private layer: SVGGElement;
    private opts: GridOverlayOptions;
    /** cell_id → 도형. draw()마다 재생성하지 않고 좌표만 갱신한다 (§10.7). */
    private shapes = new Map<string, { fill: SVGRectElement; pattern: SVGRectElement | null }>();

    constructor(initial: GridOverlayOptions) {
      super();
      this.opts = initial;

      this.svg = document.createElementNS(SVG_NS, "svg");
      this.svg.setAttribute("aria-hidden", "true");
      this.svg.style.position = "absolute";
      this.svg.style.left = "0";
      this.svg.style.top = "0";
      this.svg.style.overflow = "visible";
      // 폴리곤만 클릭을 받고 빈 영역은 지도 조작을 통과시킨다.
      this.svg.style.pointerEvents = "none";

      this.layer = document.createElementNS(SVG_NS, "g");
      this.svg.appendChild(this.layer);
    }

    override onAdd(): void {
      const panes = this.getPanes();
      panes.overlayLayer.appendChild(this.svg);
    }

    override onRemove(): void {
      this.svg.remove();
      this.shapes.clear();
      this.layer.replaceChildren();
    }

    override draw(): void {
      const projection = this.getProjection();
      const map = this.getMap() as naver.maps.Map | null;
      if (!projection || !map) return;

      const { cells, night, selectedId, onSelect } = this.opts;
      const seen = new Set<string>();

      for (const cell of cells) {
        const score = night ? cell.score_night : cell.score;
        const meta = gradeOf(score, cell.confidence);

        // 좌상단 = (max_lat, min_lng), 우하단 = (min_lat, max_lng)
        const tl = projection.fromCoordToOffset(new maps.LatLng(cell.max_lat, cell.min_lng));
        const br = projection.fromCoordToOffset(new maps.LatLng(cell.min_lat, cell.max_lng));
        const w = Math.abs(br.x - tl.x);
        const h = Math.abs(br.y - tl.y);
        const selected = selectedId === cell.cell_id;

        let shape = this.shapes.get(cell.cell_id);
        if (!shape) {
          const fill = document.createElementNS(SVG_NS, "rect");
          fill.setAttribute("vector-effect", "non-scaling-stroke");
          fill.style.pointerEvents = "auto";
          fill.style.cursor = "pointer";
          fill.addEventListener("click", () => onSelect(cell));

          const title = document.createElementNS(SVG_NS, "title");
          fill.appendChild(title);

          this.layer.appendChild(fill);
          shape = { fill, pattern: null };
          this.shapes.set(cell.cell_id, shape);
        }

        const { fill } = shape;
        fill.setAttribute("x", String(Math.min(tl.x, br.x)));
        fill.setAttribute("y", String(Math.min(tl.y, br.y)));
        fill.setAttribute("width", String(w));
        fill.setAttribute("height", String(h));
        fill.setAttribute("fill", meta.fill);
        // §5.1 — 선택 시 stroke 3px + fill alpha 상향
        fill.setAttribute("stroke", selected ? "var(--primary)" : meta.stroke);
        fill.setAttribute("stroke-width", selected ? "3" : "1");
        fill.setAttribute("fill-opacity", selected ? "1" : "0.85");

        const label =
          score === null || cell.confidence < 0.5
            ? "분석 정보 부족"
            : `${score}점 ${meta.citizenLabel}`;
        const title = fill.querySelector("title");
        if (title) title.textContent = `${cell.gu} ${cell.dong} · ${label}`;

        // §2.3 규칙 2 — 등급 3 이상은 패턴을 덧그린다
        if (meta.patternId) {
          if (!shape.pattern) {
            const p = document.createElementNS(SVG_NS, "rect");
            p.style.pointerEvents = "none";
            this.layer.appendChild(p);
            shape.pattern = p;
          }
          shape.pattern.setAttribute("x", String(Math.min(tl.x, br.x)));
          shape.pattern.setAttribute("y", String(Math.min(tl.y, br.y)));
          shape.pattern.setAttribute("width", String(w));
          shape.pattern.setAttribute("height", String(h));
          shape.pattern.setAttribute("fill", `url(#${meta.patternId})`);
        } else if (shape.pattern) {
          shape.pattern.remove();
          shape.pattern = null;
        }

        seen.add(cell.cell_id);
      }

      // 뷰포트 밖으로 빠진 격자의 도형을 정리한다.
      for (const [id, shape] of this.shapes) {
        if (seen.has(id)) continue;
        shape.fill.remove();
        shape.pattern?.remove();
        this.shapes.delete(id);
      }
    }

    apply(next: Partial<GridOverlayOptions>): void {
      this.opts = { ...this.opts, ...next };
      this.draw();
    }
  }

  const overlay = new GridOverlay(options);

  return {
    setMap: (map) => overlay.setMap(map),
    update: (next) => overlay.apply(next),
    destroy: () => overlay.setMap(null),
  };
}
