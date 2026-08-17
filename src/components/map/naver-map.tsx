/**
 * NaverMap — 상세서 §5.1 / v1.1
 *
 * 책임:
 *  - SDK 지연 로드와 실패 처리 (§9.3)
 *  - 지도 인스턴스 생성·정리
 *  - 격자 오버레이 부착
 *  - idle 이후에만 데이터 조회 (§10.7) — 이동 중 조회 금지
 *  - 자체 컨트롤 (§4.1 크기 규격). 단, 로고·저작권 컨트롤은 끄지 않는다
 */
import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";

import {
  createBoundaryOverlay,
  loadBoundary,
  type BoundaryOverlayHandle,
} from "./boundary-overlay";
import { createDongOverlay, loadDongBoundaries, type DongOverlayHandle } from "./dong-overlay";
import { createSegmentOverlay, type SegmentOverlayHandle } from "./segment-overlay";
import { Button } from "../base";
import { MinusIcon, PlusIcon } from "../icons";
import {
  loadNaverMaps,
  MAP_DEFAULTS,
  SEONGNAM_VIEW,
  readCssVar,
  type MapLoadError,
} from "@/lib/naver-map";
import { gradeOf } from "@/lib/risk";
import type { GridCell, RoadLink } from "@/lib/data";
import type { RouteHazardPoint, RouteHazardSegment } from "@/lib/route-hazards";

export interface MapViewport {
  zoom: number;
  center: { lat: number; lng: number };
  bounds: { minLat: number; maxLat: number; minLng: number; maxLng: number };
}

/** 부모가 지도를 조작하기 위한 핸들 */
export interface MapControls {
  panTo(lat: number, lng: number): void;
  setZoom(zoom: number): void;
  morph(lat: number, lng: number, zoom: number): void;
  fitPath(path: { lat: number; lng: number }[], maxZoom?: number): void;
}

/** 지도에 그릴 경로 (§5.2) */
export interface RouteOverlayItem {
  id: string;
  path: { lat: number; lng: number }[];
  selected: boolean;
  /** 위험 구간. **선택된 경로에만** 그린다 (§5.2) */
  risky?: RouteHazardSegment[] | undefined;
  /** 사고다발지역·어린이보호구역 같은 지점 위험. 선택된 경로에만 그린다 */
  hazards?: RouteHazardPoint[] | undefined;
}

/**
 * 폴리라인 레이어 순서 (§5.2 표의 z 열).
 * 사고 구역 면 < 비선택 < 선택 < 위험 구간 < 경고 마커.
 */
const ROUTE_Z = { zone: 0, inactive: 1, active: 2, risky: 3, marker: 4 } as const;

/** §5.2 지도 롱프레스 판정 시간 */
const LONG_PRESS_MS = 600;

/** §5.1 zoom ≤ 12에서 격자를 대신하는 동(洞) 단위 집계 */
export interface DongAggregate {
  dong: string;
  gu: string;
  lat: number;
  lng: number;
  count: number;
  /** 평균 위험도. null이면 분석 정보가 없는 동이다 */
  avgScore: number | null;
  /** 색을 고르기 위한 등급. `--risk-N` / `--risk-unknown`에 대응 */
  grade: number | "unknown";
  /**
   * 그 위에 얹을 글자색 (§2.3 표의 확정값).
   *
   * ⚠ `--color-fg`를 쓰면 안 된다. 위험도 색은 다크 모드에서도 고정인데
   * `--color-fg`는 `#020617` → `#f1f5f9`로 뒤집힌다. 등급 1(연노랑) 위에
   * 밝은 글자가 얹히면 대비 1.1로 **글자가 사라진다.**
   * 등급별 `onColor`는 배경과 함께 고정이므로 그것을 그대로 받아 쓴다.
   */
  onColor: string;
}

/**
 * 동 집계 마커 (§5.1).
 *
 * 색만으로 위험도를 전하지 않는다 (§1.3): 동 이름과 **평균 점수 숫자**를
 * 함께 적는다. 흑백으로 인쇄해도, 색약이어도 읽힌다.
 */
function dongMarkerEl(item: DongAggregate, onActivate: () => void): HTMLElement {
  const known = item.grade !== "unknown" && item.avgScore !== null;
  const bg = known ? `var(--risk-${item.grade})` : "var(--risk-unknown)";

  const button = document.createElement("button");
  button.type = "button";
  button.setAttribute(
    "aria-label",
    known
      ? `${item.dong}, 평균 위험도 ${item.avgScore}점, 100점 만점, 구간 ${item.count}곳`
      : `${item.dong}, 분석 정보 부족, 구간 ${item.count}곳`,
  );
  button.style.cssText = [
    "display:flex",
    "align-items:center",
    "gap:6px",
    "padding:4px 10px",
    "border-radius:9999px",
    `background:${bg}`,
    `color:${item.onColor}`,
    "border:2px solid var(--map-marker-halo)",
    "box-shadow:var(--shadow-m)",
    "cursor:pointer",
    "font-weight:600",
    "font-size:12px",
    "white-space:nowrap",
  ].join(";");

  const name = document.createElement("span");
  name.textContent = item.dong;
  const score = document.createElement("span");
  score.textContent = known ? String(item.avgScore) : "—";
  button.append(name, score);

  button.addEventListener("click", (event) => {
    event.stopPropagation();
    onActivate();
  });
  return button;
}

/**
 * 지도 마커 공통 껍데기 (§5.2·§8.2).
 *
 * 문자열 대신 **실제 `<button>` 엘리먼트**를 만들어 넘긴다. 마커를 마우스로만
 * 열 수 있으면 §8.2 키보드 완주가 깨진다. 버튼이면 Tab·Enter가 그냥 동작한다.
 * 색은 진짜 DOM이므로 `var()`를 그대로 쓸 수 있다 (§10.1).
 *
 * ⚠ 색만으로 종류를 구분하지 않는다 (§1.3). 아이콘 모양과 **글자**를 함께
 *   싣는다 — 흑백으로 인쇄해도, 색약이어도 무엇인지 읽힌다.
 */
function markerButton(opts: {
  label: string;
  background: string;
  foreground: string;
  icon: string;
  text?: string | undefined;
  selected: boolean;
  onActivate: () => void;
}): HTMLElement {
  const button = document.createElement("button");
  button.type = "button";
  button.setAttribute("aria-label", opts.label);
  button.title = opts.label;
  button.style.cssText = [
    "min-width:32px",
    "height:32px",
    "padding:0 8px",
    "gap:4px",
    "border-radius:9999px",
    "display:flex",
    "align-items:center",
    "justify-content:center",
    `background:${opts.background}`,
    `color:${opts.foreground}`,
    // 선택된 마커는 테두리를 두껍게 해 어느 것을 열었는지 남긴다.
    `border:${opts.selected ? "3px" : "2px"} solid var(--map-marker-halo)`,
    opts.selected ? "outline:2px solid var(--accent)" : "",
    "box-shadow:var(--shadow-m)",
    "cursor:pointer",
    "font-weight:700",
    "font-size:12px",
    "line-height:1",
    "white-space:nowrap",
  ]
    .filter(Boolean)
    .join(";");

  button.innerHTML = opts.icon + (opts.text ? `<span>${opts.text}</span>` : "");
  button.addEventListener("click", (event) => {
    // 마커 클릭이 지도 클릭으로 번지면 격자 선택까지 같이 일어난다.
    event.stopPropagation();
    opts.onActivate();
  });
  return button;
}

const WARNING_ICON =
  '<svg width="16" height="16" viewBox="0 0 256 256" aria-hidden="true" fill="none" ' +
  'stroke="currentColor" stroke-width="18" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M128 44 236 218 H20 Z" /><path d="M128 108 V152" />' +
  '<circle cx="128" cy="186" r="9" fill="currentColor" stroke="none" />' +
  "</svg>";

const COLLISION_ICON =
  '<svg width="16" height="16" viewBox="0 0 256 256" aria-hidden="true" fill="currentColor">' +
  '<path d="M128 8 152 74 214 44 184 106 250 128 184 150 214 212 152 182 128 248 ' +
  '104 182 42 212 72 150 6 128 72 106 42 44 104 74 Z" />' +
  "</svg>";

const CHILD_ICON =
  '<svg width="16" height="16" viewBox="0 0 256 256" aria-hidden="true" fill="none" ' +
  'stroke="currentColor" stroke-width="20" stroke-linecap="round" stroke-linejoin="round">' +
  '<circle cx="128" cy="64" r="36" /><path d="M128 100 V176" />' +
  '<path d="M72 128 H184" /><path d="M128 176 96 240" /><path d="M128 176 160 240" />' +
  "</svg>";

/** 위험 구간(격자) 경고 마커 — 등급 색 + 점수 숫자 */
function segmentMarkerEl(
  segment: RouteHazardSegment,
  selected: boolean,
  onActivate: () => void,
): HTMLElement {
  const grade = segment.grade === "unknown" ? "unknown" : segment.grade;
  const meta = gradeOf(segment.score, 1);
  return markerButton({
    label:
      `주의 구간 ${segment.area}, 위험도 ${segment.score ?? 0}점, 100점 만점, ` +
      `${meta.citizenLabel}. ${segment.cause}. 원인 자세히 보기`,
    background: `var(--risk-${grade})`,
    // 등급별 글자색은 배경과 함께 고정이다 (§2.3). --color-fg를 쓰면 다크 모드에서 뒤집힌다.
    foreground: meta.onColor,
    icon: WARNING_ICON,
    text: segment.score === null ? undefined : String(Math.round(segment.score)),
    selected,
    onActivate,
  });
}

/** 지점 위험 마커 — 사고다발지역 / 어린이보호구역 */
function hazardMarkerEl(
  point: RouteHazardPoint,
  selected: boolean,
  onActivate: () => void,
): HTMLElement {
  const accident = point.kind === "accident";
  return markerButton({
    label: `${accident ? "사고다발지역" : "어린이보호구역"} ${point.title}. ${point.summary}. 원인 자세히 보기`,
    background: accident ? "var(--cat-accident)" : "var(--cat-school_zone)",
    foreground: "var(--map-marker-halo)",
    icon: accident ? COLLISION_ICON : CHILD_ICON,
    text: accident ? `사고 ${point.accident?.occrrnc_cnt ?? 0}건` : "어린이",
    selected,
    onActivate,
  });
}

export interface NaverMapProps {
  cells?: GridCell[] | undefined;
  /** 도로구간 링크 목록 (Phase 6) */
  links?: RoadLink[] | undefined;
  /** 경로 폴리라인. 격자 오버레이 위에 그린다 (§5.2) */
  routes?: RouteOverlayItem[] | undefined;
  night: boolean;
  selectedId?: string | null | undefined;
  selectedLinkId?: number | null | undefined;
  onSelect?: ((cell: GridCell) => void) | undefined;
  onLinkSelect?: ((link: RoadLink) => void) | undefined;
  /** 지도가 멈춘 뒤에만 호출된다 (§10.7) */
  onIdle?: ((viewport: MapViewport) => void) | undefined;
  /** SDK 로드·인증 실패 시. 호출부는 목록 보기로 자동 전환한다 (§9.3) */
  onLoadError?: ((kind: MapLoadError) => void) | undefined;
  /** 지도가 준비되면 조작 핸들을 넘겨준다 */
  onControls?: ((controls: MapControls) => void) | undefined;
  /** §5.1 zoom ≤ 12에서 격자 대신 그릴 동 집계. 비어 있으면 격자를 그린다 */
  aggregates?: DongAggregate[] | undefined;
  /** 동 집계 마커를 눌렀을 때. 호출부가 그 동으로 확대한다 */
  onAggregateSelect?: ((item: DongAggregate) => void) | undefined;
  /** 위험 구간 경고 마커·강조선을 눌렀을 때. 호출부가 원인 패널을 연다 (§5.2) */
  onRiskSegmentSelect?: ((segment: RouteHazardSegment) => void) | undefined;
  /** 사고다발지역·어린이보호구역 마커를 눌렀을 때 (§5.2) */
  onHazardSelect?: ((point: RouteHazardPoint) => void) | undefined;
  /** 현재 열려 있는 위험 항목의 id. 마커 테두리를 두껍게 해 표시한다 */
  selectedHazardId?: string | null | undefined;
  /** 지도 롱프레스(600ms) → 그 좌표. 도착지 지정에 쓴다 (§5.2) */
  onLongPress?: ((point: { lat: number; lng: number }) => void) | undefined;
  /** 도착지 핀 */
  pin?: { lat: number; lng: number } | null | undefined;
  /** 선택된 동. 면을 강조한다 (Phase 3) */
  selectedDong?: string | null | undefined;
  /** 동 면을 눌렀을 때 (Phase 3) */
  onDongSelect?: ((dong: string) => void) | undefined;
  /** 현재 줌 레벨. 면 불투명도·표현 전환에 쓴다 (Phase 3) */
  zoomLevel?: number | undefined;
  /**
   * 지도가 무엇을 보여주는지. 화면마다 다르다 — 히트맵은 위험지도, 구간 상세는
   * 그 격자의 미니맵, 경로 화면은 경로 지도다. 전부 "위험지도"라고 읽으면 틀린다.
   */
  ariaLabel?: string | undefined;
  initialCenter?: { lat: number; lng: number } | undefined;
  initialZoom?: number | undefined;
  className?: string | undefined;
}

export function NaverMap({
  // 경로 화면처럼 격자를 안 그리는 호출부가 있다. 기본값이 없으면
  // 아래 키보드 순회에서 `cells.filter`가 그대로 터진다.
  cells = [],
  links,
  routes,
  night,
  selectedId,
  selectedLinkId,
  onSelect,
  onLinkSelect,
  onIdle,
  onLoadError,
  onControls,
  aggregates,
  onAggregateSelect,
  onRiskSegmentSelect,
  onHazardSelect,
  selectedHazardId,
  onLongPress,
  pin,
  selectedDong,
  onDongSelect,
  zoomLevel = MAP_DEFAULTS.zoom,
  ariaLabel = "지도",
  initialCenter,
  initialZoom,
  className = "",
}: NaverMapProps) {
  // 한 화면에 지도가 둘 이상 뜰 수 있으므로 안내문 id를 고정하지 않는다.
  const helpId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<naver.maps.Map | null>(null);
  const boundaryRef = useRef<BoundaryOverlayHandle | null>(null);
  const dongOverlayRef = useRef<DongOverlayHandle | null>(null);
  const segmentOverlayRef = useRef<SegmentOverlayHandle | null>(null);
  /** 경로별 본선. id로 재사용해 선택이 바뀔 때 다시 만들지 않는다. */
  const baseLinesRef = useRef(new Map<string, naver.maps.Polyline>());
  const riskLinesRef = useRef<naver.maps.Polyline[]>([]);
  const riskMarkersRef = useRef<naver.maps.Marker[]>([]);
  /** 사고다발지역 지정 구역 면 */
  const hazardZonesRef = useRef<naver.maps.Polygon[]>([]);
  const pinRef = useRef<naver.maps.Marker | null>(null);
  const [ready, setReady] = useState(false);

  // 콜백을 ref에 담아, 부모 리렌더가 지도를 다시 만들지 않게 한다.
  const dongMarkersRef = useRef<naver.maps.Marker[]>([]);
  const handlers = useRef({
    onSelect,
    onLinkSelect,
    onIdle,
    onLoadError,
    onRiskSegmentSelect,
    onHazardSelect,
    onLongPress,
    onAggregateSelect,
    onDongSelect,
  });
  handlers.current = {
    onSelect,
    onLinkSelect,
    onIdle,
    onLoadError,
    onRiskSegmentSelect,
    onHazardSelect,
    onLongPress,
    onAggregateSelect,
    onDongSelect,
  };

  useEffect(() => {
    let disposed = false;

    void loadNaverMaps()
      .then((maps) => {
        if (disposed || !containerRef.current) return;

        const map = new maps.Map(containerRef.current, {
          center: new maps.LatLng(
            initialCenter?.lat ?? MAP_DEFAULTS.centerLat,
            initialCenter?.lng ?? MAP_DEFAULTS.centerLng,
          ),
          zoom: initialZoom ?? MAP_DEFAULTS.zoom,

          // ── Phase 1: 성남시 밖으로 나가지 못하게 한다 ─────────────────
          minZoom: SEONGNAM_VIEW.minZoom,
          maxZoom: SEONGNAM_VIEW.maxZoom,
          maxBounds: new maps.LatLngBounds(
            new maps.LatLng(SEONGNAM_VIEW.bounds.minLat, SEONGNAM_VIEW.bounds.minLng),
            new maps.LatLng(SEONGNAM_VIEW.bounds.maxLat, SEONGNAM_VIEW.bounds.maxLng),
          ),

          // 자체 컨트롤(§4.1 48px)로 대체한다.
          zoomControl: false,
          mapTypeControl: false,
          // ⚠ 로고·저작권 표기는 네이버 지도 이용약관상 제거 금지 (계획서 §3.1-c)
          logoControl: true,
          mapDataControl: true,
          scaleControl: true,
        });
        mapRef.current = map;

        // ── Phase 2: 성남시 행정경계 + 외부 마스크 오버레이 ───────────
        void loadBoundary().then((data) => {
          if (disposed || !mapRef.current) return;
          boundaryRef.current = createBoundaryOverlay(mapRef.current, data);
          // 초기 진입(부모가 중심을 지정하지 않은 경우)에만 경계에 맞춘다.
          if (!initialCenter) boundaryRef.current.fit(mapRef.current);
        });

        // ── Phase 3: 동(洞) Choropleth 오버레이 ─────────────────────────
        void loadDongBoundaries().then((boundaries) => {
          if (disposed || !mapRef.current) return;
          dongOverlayRef.current = createDongOverlay(mapRef.current, boundaries, {
            aggregates: aggregates ?? [],
            selectedDong: selectedDong ?? null,
            fillOpacity: zoomLevel >= MAP_DEFAULTS.segmentMinZoom ? 0.3 : 0.6,
            onSelect: (dong) => handlers.current.onDongSelect?.(dong),
          });
        });

        // ── Phase 6: 도로구간 폴리라인 오버레이 ─────────────────────────
        segmentOverlayRef.current = createSegmentOverlay(map, {
          links: links ?? [],
          night,
          selectedId: selectedLinkId ?? null,
          zoomLevel: zoomLevel ?? map.getZoom(),
          onSelect: (link) => handlers.current.onLinkSelect?.(link),
        });

        const emitViewport = () => {
          const b = map.getBounds() as naver.maps.LatLngBounds;
          const c = map.getCenter();
          handlers.current.onIdle?.({
            zoom: map.getZoom(),
            center: { lat: c.y, lng: c.x },
            bounds: {
              minLat: b.getMin().y,
              maxLat: b.getMax().y,
              minLng: b.getMin().x,
              maxLng: b.getMax().x,
            },
          });
        };

        // §10.7 — 드래그·줌 중에는 조회하지 않고 멈춘 뒤에만 알린다.
        maps.Event.addListener(map, "idle", emitViewport);

        /*
         * §5.2 지도 롱프레스(600ms) → 도착지 지정.
         *
         * SDK의 `longtap`은 터치 전용이라 데스크톱 마우스에서는 오지 않는다.
         * 데모는 대부분 데스크톱 브라우저에서 이뤄지므로 mousedown 타이머를
         * 함께 건다. 드래그(=지도 이동) 중에는 취소해야 오작동하지 않는다.
         */
        let pressTimer: number | null = null;
        const cancelPress = () => {
          if (pressTimer !== null) window.clearTimeout(pressTimer);
          pressTimer = null;
        };
        const armPress = (e: naver.maps.PointerEvent) => {
          cancelPress();
          const coord = e.coord as naver.maps.LatLng;
          const lat = coord.y;
          const lng = coord.x;
          pressTimer = window.setTimeout(() => {
            pressTimer = null;
            handlers.current.onLongPress?.({ lat, lng });
          }, LONG_PRESS_MS);
        };

        maps.Event.addListener(map, "mousedown", armPress);
        maps.Event.addListener(map, "mouseup", cancelPress);
        maps.Event.addListener(map, "dragstart", cancelPress);
        maps.Event.addListener(map, "zoom_changed", cancelPress);
        // 터치 기기는 SDK가 판정을 대신해 준다.
        maps.Event.addListener(map, "longtap", (e: naver.maps.PointerEvent) => {
          cancelPress();
          const coord = e.coord as naver.maps.LatLng;
          handlers.current.onLongPress?.({ lat: coord.y, lng: coord.x });
        });

        // 첫 뷰포트는 idle을 기다리지 않고 즉시 알린다.
        // idle만 믿으면 초기 렌더에서 폴리곤 상한(§5.1)이 적용되지 않고,
        // 타일 로딩이 끝나지 않는 환경에서는 영원히 적용되지 않는다.
        emitViewport();

        setReady(true);
      })
      .catch((err: Error) => {
        if (disposed) return;
        handlers.current.onLoadError?.((err.message || "network") as MapLoadError);
      });

    return () => {
      disposed = true;
      boundaryRef.current?.destroy();
      boundaryRef.current = null;
      dongOverlayRef.current?.destroy();
      dongOverlayRef.current = null;
      segmentOverlayRef.current?.destroy();
      segmentOverlayRef.current = null;
      for (const line of baseLinesRef.current.values()) line.setMap(null);
      baseLinesRef.current.clear();
      for (const line of riskLinesRef.current) line.setMap(null);
      riskLinesRef.current = [];
      for (const marker of riskMarkersRef.current) marker.setMap(null);
      riskMarkersRef.current = [];
      for (const zone of hazardZonesRef.current) zone.setMap(null);
      hazardZonesRef.current = [];
      for (const marker of dongMarkersRef.current) marker.setMap(null);
      dongMarkersRef.current = [];
      pinRef.current?.setMap(null);
      pinRef.current = null;
      mapRef.current?.destroy();
      mapRef.current = null;
    };
    // 지도는 1회만 만든다. 이후 변경은 아래 effect들이 반영한다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 동 Choropleth 집계·선택 반영 (Phase 3)
  useEffect(() => {
    if (!ready) return;
    dongOverlayRef.current?.update({
      aggregates: aggregates ?? [],
      selectedDong: selectedDong ?? null,
      fillOpacity: (zoomLevel ?? MAP_DEFAULTS.zoom) >= MAP_DEFAULTS.segmentMinZoom ? 0.3 : 0.6,
    });
  }, [ready, aggregates, selectedDong, zoomLevel]);

  // 도로구간 폴리라인 갱신 (Phase 6)
  useEffect(() => {
    if (!ready) return;
    segmentOverlayRef.current?.update({
      links: links ?? [],
      night,
      selectedId: selectedLinkId ?? null,
      zoomLevel: zoomLevel ?? MAP_DEFAULTS.zoom,
    });
  }, [ready, links, night, selectedLinkId, zoomLevel]);

  /**
   * 경로 본선 (§5.2 표)
   *   선택   --accent          7px  opacity 1.0  z 2
   *   비선택 --route-inactive  5px  opacity 0.6  z 1
   *
   * 패턴이 필요 없으므로 격자와 달리 네이티브 Polyline을 쓴다.
   * 색은 `readCssVar()`로 토큰에서 읽는다 — SDK가 직접 그리므로 `var()`를 못 쓰고,
   * hex를 적으면 §10.1을 어기는 데다 다크 모드에서 `--accent`만 따로 논다.
   *
   * **선택이 바뀌어도 인스턴스를 다시 만들지 않는다.** 재생성하면 한 프레임 동안
   * 선이 사라졌다 나타나 깜빡인다. 스타일만 갈아끼운다.
   */
  useEffect(() => {
    if (!ready || !window.naver?.maps) return;
    const maps = window.naver.maps;
    const map = mapRef.current;
    if (!map) return;

    const lines = baseLinesRef.current;
    const accent = readCssVar("--accent");
    const inactive = readCssVar("--route-inactive");
    const alive = new Set<string>();

    for (const route of routes ?? []) {
      if (route.path.length < 2) continue;
      alive.add(route.id);

      const color = route.selected ? accent : inactive;
      const weight = route.selected ? 7 : 5;
      const opacity = route.selected ? 1 : 0.6;
      const z = route.selected ? ROUTE_Z.active : ROUTE_Z.inactive;

      const existing = lines.get(route.id);
      if (existing) {
        existing.setStyles("strokeColor", color);
        existing.setStyles("strokeWeight", weight);
        existing.setStyles("strokeOpacity", opacity);
        existing.setOptions("zIndex", z);
        continue;
      }

      lines.set(
        route.id,
        new maps.Polyline({
          map,
          path: route.path.map((p) => new maps.LatLng(p.lat, p.lng)),
          strokeColor: color,
          strokeWeight: weight,
          strokeOpacity: opacity,
          strokeLineCap: "round",
          strokeLineJoin: "round",
          zIndex: z,
        }),
      );
    }

    for (const [id, line] of lines) {
      if (alive.has(id)) continue;
      line.setMap(null);
      lines.delete(id);
    }

    // 선택 경로가 화면에 다 들어오게 맞춘다 (§5.2 fitBounds, 40px 패딩)
    const active = routes?.find((r) => r.selected);
    if (active && active.path.length >= 2) {
      const first = active.path[0]!;
      const bounds = new maps.LatLngBounds(
        new maps.LatLng(first.lat, first.lng),
        new maps.LatLng(first.lat, first.lng),
      );
      for (const p of active.path) bounds.extend(new maps.LatLng(p.lat, p.lng));
      map.fitBounds(bounds, { top: 40, right: 40, bottom: 40, left: 40 });
    }
  }, [ready, routes]);

  /**
   * 위험 구간 강조 + 위험 지점 마커 (§5.2)
   *
   *   위험 구간   등급색(--risk-N)  9px  opacity 1.0  z 3 — 본선 위
   *   사고다발구역 --cat-accident 면  z 0 — 본선 **아래**. 경로를 가리면 안 된다
   *   마커        z 4 — 최상단
   *
   * **선택된 경로에만** 표시한다. 세 경로의 위험을 한꺼번에 그리면
   * 어느 경로의 위험인지 읽을 수 없다.
   *
   * ⚠ 구간 색은 `--risk-5` 고정이 아니라 **등급별 색**을 쓴다. 40점 구간과
   *   90점 구간을 같은 빨강으로 칠하면 색이 정보를 잃는다 (§2.3). 굵기는
   *   그대로 두어 "여기가 위험 구간"이라는 신호는 색과 독립으로 남긴다.
   */
  useEffect(() => {
    if (!ready || !window.naver?.maps) return;
    const maps = window.naver.maps;
    const map = mapRef.current;
    if (!map) return;

    for (const line of riskLinesRef.current) line.setMap(null);
    riskLinesRef.current = [];
    for (const marker of riskMarkersRef.current) marker.setMap(null);
    riskMarkersRef.current = [];
    for (const zone of hazardZonesRef.current) zone.setMap(null);
    hazardZonesRef.current = [];

    const active = routes?.find((r) => r.selected);
    if (!active) return;

    // ── 위험 구간 ────────────────────────────────────────────────────
    for (const seg of active.risky ?? []) {
      const grade = seg.grade === "unknown" ? "unknown" : seg.grade;
      const line = new maps.Polyline({
        map,
        path: seg.points.map((p) => new maps.LatLng(p.lat, p.lng)),
        strokeColor: readCssVar(`--risk-${grade}`),
        strokeWeight: 9,
        strokeOpacity: 1,
        strokeLineCap: "round",
        strokeLineJoin: "round",
        clickable: true,
        zIndex: ROUTE_Z.risky,
      });
      // 마커가 작아 놓치기 쉽다. 굵은 강조선 자체도 누를 수 있게 한다.
      maps.Event.addListener(line, "click", () => handlers.current.onRiskSegmentSelect?.(seg));
      riskLinesRef.current.push(line);

      riskMarkersRef.current.push(
        new maps.Marker({
          map,
          position: new maps.LatLng(seg.marker.lat, seg.marker.lng),
          zIndex: ROUTE_Z.marker,
          icon: {
            // HTMLElement로 넘겨야 진짜 <button>이 남아 키보드로도 열 수 있다.
            // 문자열로 넘기면 SDK가 다시 파싱해 리스너를 붙일 자리가 없어진다.
            content: segmentMarkerEl(seg, selectedHazardId === seg.id, () =>
              handlers.current.onRiskSegmentSelect?.(seg),
            ),
            anchor: new maps.Point(24, 16),
          },
        }),
      );
    }

    // ── 위험 지점 ────────────────────────────────────────────────────
    const accidentColor = readCssVar("--cat-accident");

    for (const point of active.hazards ?? []) {
      if (point.ring && point.ring.length >= 3) {
        hazardZonesRef.current.push(
          new maps.Polygon({
            map,
            paths: [point.ring.map((p) => new maps.LatLng(p.lat, p.lng))],
            fillColor: accidentColor,
            fillOpacity: 0.18,
            strokeColor: accidentColor,
            strokeWeight: 2,
            strokeOpacity: 0.7,
            clickable: false,
            zIndex: ROUTE_Z.zone,
          }),
        );
      }

      riskMarkersRef.current.push(
        new maps.Marker({
          map,
          position: new maps.LatLng(point.position.lat, point.position.lng),
          zIndex: ROUTE_Z.marker,
          icon: {
            content: hazardMarkerEl(point, selectedHazardId === point.id, () =>
              handlers.current.onHazardSelect?.(point),
            ),
            anchor: new maps.Point(28, 16),
          },
        }),
      );
    }
  }, [ready, routes, selectedHazardId]);

  /**
   * §5.1 동 집계 마커 — `zoom ≤ 12`에서 격자 대신 그린다.
   * 격자 480개를 축소된 화면에 흩뿌리면 색 얼룩만 보이고 어디가 어디인지 읽히지 않는다.
   */
  useEffect(() => {
    if (!ready || !window.naver?.maps) return;
    const maps = window.naver.maps;
    const map = mapRef.current;
    if (!map) return;

    for (const marker of dongMarkersRef.current) marker.setMap(null);
    dongMarkersRef.current = [];

    for (const item of aggregates ?? []) {
      dongMarkersRef.current.push(
        new maps.Marker({
          map,
          position: new maps.LatLng(item.lat, item.lng),
          zIndex: ROUTE_Z.marker,
          icon: {
            content: dongMarkerEl(item, () => handlers.current.onAggregateSelect?.(item)),
            anchor: new maps.Point(28, 12),
          },
        }),
      );
    }
  }, [ready, aggregates]);

  /** 도착지 핀 (§5.2 롱프레스 결과) */
  useEffect(() => {
    if (!ready || !window.naver?.maps) return;
    const maps = window.naver.maps;
    const map = mapRef.current;
    if (!map) return;

    if (!pin) {
      pinRef.current?.setMap(null);
      pinRef.current = null;
      return;
    }
    const position = new maps.LatLng(pin.lat, pin.lng);
    if (pinRef.current) {
      pinRef.current.setPosition(position);
      return;
    }
    pinRef.current = new maps.Marker({
      map,
      position,
      title: "도착지",
      zIndex: ROUTE_Z.marker,
    });
  }, [ready, pin]);

  function zoomBy(delta: number) {
    const map = mapRef.current;
    if (!map) return;
    map.setZoom(map.getZoom() + delta, true);
  }

  /**
   * §5.1 지도 키보드 조작 (§8.2 키보드 완주 요건).
   *
   *   ←↑→↓  패닝 (Shift와 함께 누르면 크게)
   *   + / -  확대·축소
   *   Tab    이 컨테이너로 포커스 진입 (`tabIndex=0`)
   *   n / p  **등급 4·5 격자만** 순회 — 위험한 곳을 찾는 것이 이 화면의 목적이다
   *   Enter  현재 순회 중인 격자 선택
   *
   * 표 대안(`MapListFallback`)이 이미 접근성 요건을 충족하지만, 그것은
   * "지도를 포기한 사람"을 위한 길이다. 지도를 쓰면서 마우스를 못 쓰는 경우는
   * 여전히 남는다.
   */
  const focusIdxRef = useRef(-1);

  function onMapKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
    const map = mapRef.current;
    if (!map || !window.naver?.maps) return;

    const step = e.shiftKey ? 240 : 80;
    const pan = (dx: number, dy: number) => {
      e.preventDefault();
      map.panBy(new window.naver!.maps.Point(dx, dy));
    };

    switch (e.key) {
      case "ArrowLeft":
        return pan(-step, 0);
      case "ArrowRight":
        return pan(step, 0);
      case "ArrowUp":
        return pan(0, -step);
      case "ArrowDown":
        return pan(0, step);
      case "+":
      case "=":
        e.preventDefault();
        return zoomBy(1);
      case "-":
      case "_":
        e.preventDefault();
        return zoomBy(-1);
      default:
        break;
    }

    // 등급 4·5만 모아 순회한다. 점수 높은 순이라 가장 위험한 곳이 먼저 온다.
    const hot = cells
      .filter((c) => {
        const score = night ? c.score_night : c.score;
        return score !== null && c.confidence >= 0.5 && score >= 60;
      })
      .sort(
        (a, b) =>
          ((night ? b.score_night : b.score) ?? 0) - ((night ? a.score_night : a.score) ?? 0),
      );

    if (hot.length === 0) return;

    if (e.key === "n" || e.key === "p") {
      e.preventDefault();
      const delta = e.key === "n" ? 1 : -1;
      focusIdxRef.current = (focusIdxRef.current + delta + hot.length) % hot.length;
      const target = hot[focusIdxRef.current]!;
      map.panTo(new window.naver.maps.LatLng(target.center_lat, target.center_lng));
      handlers.current.onSelect?.(target);
      return;
    }

    if (e.key === "Enter" && focusIdxRef.current >= 0) {
      e.preventDefault();
      const target = hot[focusIdxRef.current];
      if (target) handlers.current.onSelect?.(target);
    }
  }

  /** 부모가 지도를 조작할 수 있게 노출한다 (현재위치·동 선택 §5.1). */
  useEffect(() => {
    if (!ready || !onControls) return;
    onControls({
      panTo(lat, lng) {
        const map = mapRef.current;
        if (!map || !window.naver?.maps) return;
        map.panTo(new window.naver.maps.LatLng(lat, lng));
      },
      setZoom(zoom) {
        mapRef.current?.setZoom(zoom, true);
      },
      morph(lat, lng, zoom) {
        const map = mapRef.current;
        if (!map || !window.naver?.maps) return;
        map.morph(new window.naver.maps.LatLng(lat, lng), zoom);
      },
      fitPath(path, maxZoom = 17) {
        const map = mapRef.current;
        if (!map || !window.naver?.maps || path.length === 0) return;
        if (path.length === 1) {
          map.morph(new window.naver.maps.LatLng(path[0]!.lat, path[0]!.lng), maxZoom);
          return;
        }
        const bounds = new window.naver.maps.LatLngBounds(
          new window.naver.maps.LatLng(path[0]!.lat, path[0]!.lng),
          new window.naver.maps.LatLng(path[0]!.lat, path[0]!.lng),
        );
        for (const p of path) {
          bounds.extend(new window.naver.maps.LatLng(p.lat, p.lng));
        }
        map.fitBounds(bounds, { top: 80, right: 80, bottom: 80, left: 80 });
        const z = map.getZoom();
        if (z < 15) map.setZoom(16);
        else if (z > maxZoom) map.setZoom(maxZoom);
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  return (
    <div className={`relative h-full w-full ${className}`}>
      {/*
        role="application"으로 두어야 스크린리더가 방향키를 가로채지 않고
        아래 핸들러로 넘겨준다. 대신 조작법을 반드시 알려야 하므로
        `aria-describedby`로 안내문을 연결한다.
      */}
      <div
        ref={containerRef}
        tabIndex={0}
        role="application"
        aria-label={ariaLabel}
        aria-describedby={helpId}
        onKeyDown={onMapKeyDown}
        className="h-full w-full"
        style={{ backgroundColor: "var(--map-canvas)" }}
      />
      {/*
        안내문은 **실제로 되는 것만** 말한다.
        격자가 0개(경로 화면)거나 1개(구간 상세 미니맵)면 순회할 대상이 없다.
        그런 화면에서 `n`/`p`를 알려주면 눌러도 아무 일이 없는 조작을 안내하는
        셈이다. 없는 기능을 알리는 것은 안내가 아니라 방해다.
      */}
      <p id={helpId} className="sr-only">
        방향키로 지도를 움직이고, 더하기 · 빼기 키로 확대 · 축소합니다.
        {cells.length > 1
          ? " n 키와 p 키로 위험 구간을 차례로 둘러보고 Enter 키로 선택합니다."
          : ""}
      </p>

      {/* 야간 모드 딤 레이어 (§5.1) */}
      {night ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{ backgroundColor: "var(--map-dim)" }}
        />
      ) : null}

      {ready ? (
        <div
          className="absolute right-4 top-4 flex flex-col gap-2"
          style={{ zIndex: "var(--z-map-control)" }}
        >
          <Button
            variant="icon"
            size="icon-md"
            aria-label="지도 확대"
            onClick={() => zoomBy(1)}
            style={{ backgroundColor: "var(--card)", boxShadow: "var(--shadow-m)" }}
          >
            <PlusIcon size={24} aria-hidden="true" />
          </Button>
          <Button
            variant="icon"
            size="icon-md"
            aria-label="지도 축소"
            onClick={() => zoomBy(-1)}
            style={{ backgroundColor: "var(--card)", boxShadow: "var(--shadow-m)" }}
          >
            <MinusIcon size={24} aria-hidden="true" />
          </Button>
        </div>
      ) : null}
    </div>
  );
}
