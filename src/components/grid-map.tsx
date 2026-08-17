import { useMemo, useRef, useState } from "react";

import { gradeOf, SEONGNAM_BOUNDS } from "@/lib/risk";
import type { GridCell } from "@/lib/data";

const B = SEONGNAM_BOUNDS;
const VIEW_W = 1000;
const VIEW_H = 900;

export function project(lat: number, lng: number) {
  const x = ((lng - B.minLng) / (B.maxLng - B.minLng)) * VIEW_W;
  const y = ((B.maxLat - lat) / (B.maxLat - B.minLat)) * VIEW_H;
  return { x, y };
}

export interface GridMapProps {
  cells: GridCell[];
  night: boolean;
  selectedId?: string | null;
  onSelect?: (cell: GridCell) => void;
  markers?: { lat: number; lng: number; label: string }[];
  path?: { lat: number; lng: number }[];
  className?: string;
  focus?: { lat: number; lng: number; span?: number } | null;
  interactive?: boolean;
}

/**
 * 자체 SVG 격자 지도.
 * 네이버 지도 키가 없을 때의 기본 렌더러이며, 스크린리더/키보드 조작을 지원한다.
 */
export function GridMap({
  cells,
  night,
  selectedId = null,
  onSelect,
  markers = [],
  path = [],
  className,
  focus = null,
  interactive = true,
}: GridMapProps) {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const svgRef = useRef<SVGSVGElement>(null);

  const viewBox = useMemo(() => {
    if (focus) {
      const span = focus.span ?? 0.02;
      const tl = project(focus.lat + span, focus.lng - span);
      const br = project(focus.lat - span, focus.lng + span);
      return `${tl.x} ${tl.y} ${br.x - tl.x} ${br.y - tl.y}`;
    }
    const w = VIEW_W / zoom;
    const h = VIEW_H / zoom;
    const x = Math.max(0, Math.min(VIEW_W - w, (VIEW_W - w) / 2 + pan.x));
    const y = Math.max(0, Math.min(VIEW_H - h, (VIEW_H - h) / 2 + pan.y));
    return `${x} ${y} ${w} ${h}`;
  }, [zoom, pan, focus]);

  function nudge(dx: number, dy: number) {
    setPan((p) => ({ x: p.x + dx / zoom, y: p.y + dy / zoom }));
  }

  function onKeyDown(event: React.KeyboardEvent<SVGSVGElement>) {
    const step = 60;
    if (event.key === "ArrowUp") nudge(0, -step);
    else if (event.key === "ArrowDown") nudge(0, step);
    else if (event.key === "ArrowLeft") nudge(-step, 0);
    else if (event.key === "ArrowRight") nudge(step, 0);
    else if (event.key === "+" || event.key === "=") setZoom((z) => Math.min(6, z * 1.3));
    else if (event.key === "-") setZoom((z) => Math.max(1, z / 1.3));
    else return;
    event.preventDefault();
  }

  const pathD = path
    .map((p, i) => {
      const { x, y } = project(p.lat, p.lng);
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <div className={`relative h-full w-full ${className ?? ""}`}>
      <svg
        ref={svgRef}
        viewBox={viewBox}
        preserveAspectRatio="xMidYMid slice"
        className="h-full w-full"
        style={{ backgroundColor: "var(--map-canvas)", touchAction: "manipulation" }}
        role="application"
        tabIndex={interactive ? 0 : -1}
        onKeyDown={onKeyDown}
        aria-label="성남시 보행 위험도 지도. 목록으로 보기 버튼으로 표 형태 확인 가능. 방향키로 이동, 더하기/빼기로 확대 축소"
      >
        <g>
          {cells.map((cell) => {
            const score = night ? cell.score_night : cell.score;
            const meta = gradeOf(score, cell.confidence);
            const tl = project(cell.max_lat, cell.min_lng);
            const br = project(cell.min_lat, cell.max_lng);
            const selected = selectedId === cell.cell_id;
            return (
              <g key={cell.cell_id}>
                <rect
                  x={tl.x}
                  y={tl.y}
                  width={br.x - tl.x}
                  height={br.y - tl.y}
                  fill={meta.fill}
                  stroke={selected ? "var(--primary)" : meta.stroke}
                  strokeWidth={selected ? 3 : 1}
                  vectorEffect="non-scaling-stroke"
                  onClick={interactive && onSelect ? () => onSelect(cell) : undefined}
                  style={{ cursor: interactive && onSelect ? "pointer" : "default" }}
                >
                  <title>{`${cell.gu} ${cell.dong} · ${
                    score === null || cell.confidence < 0.5
                      ? "분석 정보 부족"
                      : `${score}점 ${meta.citizenLabel}`
                  }`}</title>
                </rect>
                {meta.patternId ? (
                  <rect
                    x={tl.x}
                    y={tl.y}
                    width={br.x - tl.x}
                    height={br.y - tl.y}
                    fill={`url(#${meta.patternId})`}
                    pointerEvents="none"
                  />
                ) : null}
              </g>
            );
          })}
        </g>

        {pathD ? (
          <path
            d={pathD}
            fill="none"
            stroke="var(--accent)"
            strokeWidth={5}
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        ) : null}

        {markers.map((m) => {
          const { x, y } = project(m.lat, m.lng);
          return (
            <g key={`${m.label}-${x}-${y}`}>
              <circle
                cx={x}
                cy={y}
                r={9}
                fill="var(--primary)"
                stroke="var(--map-marker-halo)"
                strokeWidth={3}
              />
              <text
                x={x + 14}
                y={y + 4}
                fontSize={20}
                fill="var(--primary)"
                style={{
                  paintOrder: "stroke",
                  stroke: "var(--map-marker-halo)",
                  strokeWidth: 4,
                }}
              >
                {m.label}
              </text>
            </g>
          );
        })}
      </svg>

      {night ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{ backgroundColor: "var(--map-dim)" }}
        />
      ) : null}

      {interactive && !focus ? (
        <div className="absolute right-4 top-4 flex flex-col gap-2" style={{ zIndex: 200 }}>
          <MapControl label="확대" onClick={() => setZoom((z) => Math.min(6, z * 1.3))}>
            +
          </MapControl>
          <MapControl label="축소" onClick={() => setZoom((z) => Math.max(1, z / 1.3))}>
            −
          </MapControl>
        </div>
      ) : null}
    </div>
  );
}

function MapControl({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="text-h4 flex h-11 w-11 items-center justify-center rounded-[10px]"
      style={{
        backgroundColor: "var(--card)",
        boxShadow: "var(--shadow-m)",
        color: "var(--primary)",
      }}
    >
      {children}
    </button>
  );
}
