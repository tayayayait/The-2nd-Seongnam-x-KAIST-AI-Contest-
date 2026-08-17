/**
 * 화면 ① 위험 히트맵 — 상세서 §5.1
 *
 * 필터·뷰모드·선택 격자를 **URL 쿼리로 동기화**한다 (§7.3).
 * 새로고침·공유에서 그대로 복원되어야 한다.
 */
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";

import { AppShell } from "@/components/app-shell";
import {
  Button,
  ErrorState,
  SegmentedControl,
  Skeleton,
  toast,
  useLoadingPhase,
  type SheetSnap,
} from "@/components/base";
import { loadDongBoundaries, type DongBoundary } from "@/components/map/dong-overlay";
import { MapListFallback } from "@/components/map/map-list-fallback";
import {
  NaverMap,
  type DongAggregate,
  type MapControls,
  type MapViewport,
} from "@/components/map/naver-map";
import { CrosshairIcon, MoonIcon, SunIcon } from "@/components/icons";
import { CellSheet } from "@/features/heatmap/cell-sheet";
import { FilterBar, type HeatmapFilters } from "@/features/heatmap/filter-bar";
import { Legend } from "@/features/heatmap/legend";
import { useOnboarding } from "@/features/heatmap/onboarding";
import { cellsQuery, linkDetailQuery, linksQuery, type GridCell, type RoadLink } from "@/lib/data";
import { toFetchState } from "@/lib/fetch-state";
import { getCurrentPosition, isInBoundingBox, isLinkInDong, isLinkInDongCells } from "@/lib/geo";
import { MAP_DEFAULTS, NAVER_MAP_KEY_ID, SEONGNAM_VIEW } from "@/lib/naver-map";
import { gradeOf, GU_LIST, isNightNow } from "@/lib/risk";

/**
 * §7.3 URL 상태.
 * ⚠ `z`는 카카오 level이 아니라 **네이버 zoom**이다 (계획서 §3.1-b).
 *    기본 12, 범위 11~19. 클수록 확대된다.
 */
const mapSearch = z.object({
  gu: z.string().optional(),
  dong: z.string().optional(),
  grade: z.string().optional(),
  night: z.coerce.boolean().optional(),
  view: z.enum(["map", "list"]).default("map"),
  cell: z.string().optional(),
  /**
   * 선택된 도로구간(link_id). `cell`과 같은 이유로 URL에 둔다 —
   * 새로고침·공유에서 복원되어야 §7.3을 지킨다. `cell`과는 배타적이라
   * 한쪽을 쓰면 다른 쪽을 지운다.
   */
  link: z.coerce.number().int().positive().optional(),
  c: z.string().optional(),
  z: z.coerce
    .number()
    .min(SEONGNAM_VIEW.minZoom)
    .max(SEONGNAM_VIEW.maxZoom)
    .default(MAP_DEFAULTS.zoom),
});

export const Route = createFileRoute("/map")({
  validateSearch: mapSearch,
  head: () => ({ meta: [{ title: "위험지도 · 성남 세이프워크" }] }),
  component: MapScreen,
});

const ALL_GRADES = [1, 2, 3, 4, 5];

function parseList(raw: string | undefined): string[] {
  return raw ? raw.split(",").filter(Boolean) : [];
}

function MapScreen() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });

  const [selectedCellId, setSelectedCellId] = useState<string | null>(search.cell ?? null);
  const [selectedLinkId, setSelectedLinkId] = useState<number | null>(search.link ?? null);
  const [snap, setSnap] = useState<SheetSnap>("peek");
  const [sidePanelCollapsed, setSidePanelCollapsed] = useState(false);
  const [mapFailed, setMapFailed] = useState(false);
  const [viewport, setViewport] = useState<MapViewport | null>(null);
  const [locating, setLocating] = useState(false);
  const [dongBoundaries, setDongBoundaries] = useState<DongBoundary[]>([]);
  const controlsRef = useRef<MapControls | null>(null);

  useEffect(() => {
    void loadDongBoundaries().then(setDongBoundaries);
  }, []);

  // §9.2 — HTTPS가 아니면 브라우저가 Geolocation을 막는다. 버튼 자체를 숨긴다.
  const geoAvailable = useMemo(() => {
    if (typeof window === "undefined") return false;
    return (
      Boolean(navigator.geolocation) &&
      (window.location.protocol === "https:" || window.location.hostname === "localhost")
    );
  }, []);

  // §9.6 — 저사양 기기에서는 폴리곤 상한을 1,200 → 400으로 낮춘다.
  const lowEndDevice = useMemo(() => {
    if (typeof navigator === "undefined") return false;
    const cores = (navigator as Navigator & { hardwareConcurrency?: number }).hardwareConcurrency;
    return typeof cores === "number" && cores <= 4;
  }, []);
  const [center, setCenter] = useState(() => {
    const [lat, lng] = (search.c ?? "").split(",").map(Number);
    return lat && lng ? { lat, lng } : { lat: MAP_DEFAULTS.centerLat, lng: MAP_DEFAULTS.centerLng };
  });

  const { modal: onboardingModal } = useOnboarding((coords) => setCenter(coords));

  const query = useQuery(cellsQuery);
  const state = toFetchState(query, "위험도 정보를 불러오지 못했습니다.");
  const phase = useLoadingPhase(state.status === "loading");

  // 주야간 기본값은 현재 시각 기준 자동 판정 (§5.1). 중복 구현 금지 — lib/risk 재사용.
  const night = search.night ?? isNightNow();

  /**
   * 줌에 따른 도로 링크 조회 (Phase 6).
   *   ≤ 12  동 면(진하게) — 시 전체 흐름. 구간을 그리면 실타래가 된다.
   *   13–15 동 면(옅게) + 주요 도로 구간
   *   ≥ 16  동 면(옅게) + 전체 도로 구간 + 사고다발 마커
   */
  const zoom = viewport?.zoom ?? search.z ?? MAP_DEFAULTS.zoom;
  const showSegments = zoom >= MAP_DEFAULTS.segmentMinZoom;

  const linkState = useQuery({
    ...linksQuery(viewport?.bounds ?? SEONGNAM_VIEW.bounds, zoom),
    enabled: showSegments && viewport !== null,
  });

  const rawLinks = linkState.data ?? [];

  /**
   * 줌 레벨에 따른 도로 링크 LOD 필터링
   * - Zoom ≤ 13: 도로선 숨김 (동 단위 면만 표시)
   * - Zoom 14~15: 3등급 이상 (점수 40점 이상 주의·유의·매우유의) 또는 현재 선택된 도로만 선별 노출하여 지도 판독성 유지
   * - Zoom ≥ 16: 전체 세부 도로 노출
   */
  const links = useMemo(() => {
    if (!showSegments || rawLinks.length === 0) return [];
    if (zoom >= MAP_DEFAULTS.detailMinZoom) return rawLinks;

    // Zoom 14~15: 3등급 이상(주의/유의/매우유의) 또는 선택된 링크 위주로 정제
    return rawLinks.filter((l) => {
      if (selectedLinkId !== null && l.link_id === selectedLinkId) return true;
      const s = night ? (l.score_night ?? l.score) : l.score;
      return s !== null && s >= 40 && l.confidence >= 0.5;
    });
  }, [showSegments, rawLinks, zoom, selectedLinkId, night]);

  /**
   * 선택한 구간의 근거 조회 (link_detail RPC).
   *
   * 뷰포트 쿼리(`links_in_view`)와 분리한 이유: 근거는 격자 조인과 원천
   * 레코드 공간질의가 필요해 1,500개 구간에 얹으면 지도 이동이 느려진다.
   * **누른 구간 하나에만** 비용을 낸다.
   */
  const linkDetailState = useQuery({
    ...linkDetailQuery(selectedLinkId ?? 0),
    enabled: selectedLinkId !== null,
  });

  const selectedGu = parseList(search.gu);
  const selectedGrades = search.grade
    ? parseList(search.grade).map(Number).filter(Boolean)
    : ALL_GRADES;

  const selectedDong = search.dong ?? null;

  const filters: HeatmapFilters = {
    gu: selectedGu,
    dong: selectedDong,
    grades: selectedGrades,
    night,
    view: search.view,
  };

  const allCells = state.status === "success" ? state.data : [];

  /**
   * 동 드롭다운 목록 (§5.1).
   * 구를 고른 상태면 그 구의 동만 남긴다 — 49개를 통째로 보여주면 고를 수 없다.
   * 시드가 아니라 **실제 데이터에서** 뽑는다. 행정동은 F5/F15에서 재매핑됐다.
   */
  const dongOptions = useMemo(() => {
    const pool =
      selectedGu.length > 0 ? allCells.filter((c) => selectedGu.includes(c.gu)) : allCells;
    return [...new Set(pool.map((c) => c.dong).filter(Boolean))].sort((a, b) =>
      a.localeCompare(b, "ko"),
    );
  }, [allCells, selectedGu]);

  const visibleCells = useMemo(() => {
    return allCells.filter((cell) => {
      if (selectedGu.length > 0 && !selectedGu.includes(cell.gu)) return false;
      if (selectedDong !== null && cell.dong !== selectedDong) return false;
      const score = night ? cell.score_night : cell.score;
      const meta = gradeOf(score, cell.confidence);
      // 분석 정보 부족 격자는 등급 필터가 전체일 때만 보여준다.
      if (meta.grade === "unknown") return selectedGrades.length === ALL_GRADES.length;
      return selectedGrades.includes(meta.grade);
    });
  }, [allCells, selectedGu, selectedDong, selectedGrades, night]);

  /**
   * §5.1 · §10.7 — 지도에 그릴 격자를 상한 안으로 줄인다.
   *   1) 현재 뷰포트 bbox와 겹치는 격자만 남긴다
   *   2) 그래도 상한을 넘으면 **위험도 높은 순**으로 자른다
   *      (위험한 곳을 먼저 보여주는 게 이 제품의 목적이다)
   * 목록 보기는 이 상한을 적용하지 않는다. 표는 전체를 보여줘야 한다.
   */
  const renderCells = useMemo(() => {
    const cap = lowEndDevice ? MAP_DEFAULTS.maxPolygonsLowEnd : MAP_DEFAULTS.maxPolygons;

    const inView = viewport
      ? visibleCells.filter(
          (c) =>
            c.max_lat >= viewport.bounds.minLat &&
            c.min_lat <= viewport.bounds.maxLat &&
            c.max_lng >= viewport.bounds.minLng &&
            c.min_lng <= viewport.bounds.maxLng,
        )
      : visibleCells;

    if (inView.length <= cap) return inView;

    return [...inView]
      .sort((a, b) => {
        const sa = (night ? a.score_night : a.score) ?? -1;
        const sb = (night ? b.score_night : b.score) ?? -1;
        return sb - sa;
      })
      .slice(0, cap);
  }, [visibleCells, viewport, night, lowEndDevice]);

  /**
   * 동(洞) 단위 집계 — Phase 3.
   *
   * 기존과 달리 useAggregates 게이트를 두지 않는다. 동 면(面)은 zoom ≤ 12에서
   * 주 표현이고, zoom ≥ 13에서도 옅은 배경으로 계속 깔리기 때문이다.
   */
  const dongAggregates = useMemo<DongAggregate[]>(() => {
    const buckets = new Map<string, { cells: GridCell[]; lat: number; lng: number }>();
    for (const cell of visibleCells) {
      if (!cell.dong) continue;
      const bucket = buckets.get(cell.dong);
      if (bucket) {
        bucket.cells.push(cell);
        bucket.lat += cell.center_lat;
        bucket.lng += cell.center_lng;
      } else {
        buckets.set(cell.dong, { cells: [cell], lat: cell.center_lat, lng: cell.center_lng });
      }
    }

    return [...buckets.entries()].map(([dong, b]) => {
      const scored = b.cells
        .map((c) => (night ? c.score_night : c.score))
        .filter((s): s is number => s !== null);
      const avg = scored.length
        ? Math.round(scored.reduce((x, y) => x + y, 0) / scored.length)
        : null;
      // 등급 판정은 gradeOf 하나로 통일한다 (§7.6 중복 구현 금지).
      const meta = gradeOf(avg, 1);
      return {
        dong,
        gu: b.cells[0]!.gu,
        lat: b.lat / b.cells.length,
        lng: b.lng / b.cells.length,
        count: b.cells.length,
        avgScore: avg,
        grade: meta.grade,
        // §2.3 확정값. 다크 모드에서도 배경과 함께 고정이라 대비가 유지된다.
        onColor: meta.onColor,
      };
    });
  }, [visibleCells, night]);

  const selectedCell = useMemo(
    () => visibleCells.find((c) => c.cell_id === selectedCellId) ?? null,
    [visibleCells, selectedCellId],
  );

  const summary = useMemo(() => {
    const scored = visibleCells
      .map((c) => (night ? c.score_night : c.score))
      .filter((s): s is number => s !== null);
    const average = scored.length
      ? Math.round(scored.reduce((a, b) => a + b, 0) / scored.length)
      : null;
    const priorityCount = scored.filter((s) => s >= 80).length;
    return { average, priorityCount };
  }, [visibleCells, night]);

  /** 선택된 동의 공공데이터 위험 요인 및 통계 집계 */
  const selectedDongSummary = useMemo(() => {
    if (!selectedDong) return null;
    const dongCells = visibleCells.filter((c) => c.dong === selectedDong);
    if (dongCells.length === 0) return null;

    const scored = dongCells
      .map((c) => (night ? c.score_night : c.score))
      .filter((s): s is number => s !== null);
    const avgScore = scored.length
      ? Math.round(scored.reduce((a, b) => a + b, 0) / scored.length)
      : null;
    const priorityCount = scored.filter((s) => s >= 80).length;

    const compSums: Record<string, number> = {};
    for (const c of dongCells) {
      if (!c.components) continue;
      for (const [k, v] of Object.entries(c.components)) {
        if (typeof v === "number" && v > 0) {
          compSums[k] = (compSums[k] ?? 0) + v;
        }
      }
    }
    const components: Record<string, number> = {};
    for (const [k, sum] of Object.entries(compSums)) {
      components[k] = Math.round(sum / dongCells.length);
    }

    return {
      dong: selectedDong,
      gu: dongCells[0]?.gu ?? "",
      avgScore,
      cellCount: dongCells.length,
      priorityCount,
      components,
    };
  }, [visibleCells, selectedDong, night]);

  /** 현재 가시 영역 전체의 공공데이터 위험 요인 평균 집계 */
  const areaComponents = useMemo(() => {
    if (visibleCells.length === 0) return {};
    const compSums: Record<string, number> = {};
    for (const c of visibleCells) {
      if (!c.components) continue;
      for (const [k, v] of Object.entries(c.components)) {
        if (typeof v === "number" && v > 0) {
          compSums[k] = (compSums[k] ?? 0) + v;
        }
      }
    }
    const components: Record<string, number> = {};
    for (const [k, sum] of Object.entries(compSums)) {
      components[k] = Math.round(sum / visibleCells.length);
    }
    return components;
  }, [visibleCells]);

  /** 화면에 보이는 위험 구간 TOP 5 (Phase 4 & 6) */
  const topRisks = useMemo(() => {
    // 1. 특정 동이 선택된 경우: 해당 동에 포함된 위험 구간만 필터링하여 상위 최대 5개 노출
    if (selectedDong) {
      const currentDongBoundary = dongBoundaries.find((b) => b.name === selectedDong);
      const currentDongCells = visibleCells.filter((c) => c.dong === selectedDong);

      // 해당 동의 도로 링크 필터링 (도로 링크가 켜져 있고 데이터가 있는 경우)
      if (showSegments && links.length > 0) {
        const dongLinks = links.filter((l) => {
          if (currentDongBoundary) {
            return isLinkInDong(l.path, currentDongBoundary.ring);
          }
          if (currentDongCells.length > 0) {
            return isLinkInDongCells(l.path, currentDongCells);
          }
          return false;
        });

        if (dongLinks.length > 0) {
          return dongLinks
            .map((l) => ({ link: l, score: (night ? (l.score_night ?? l.score) : l.score) ?? -1 }))
            .filter((x) => x.score >= 0 && x.link.confidence >= 0.5)
            .sort((a, b) => b.score - a.score)
            .slice(0, 5)
            .map(({ link, score }) => ({
              id: String(link.link_id),
              label: link.name ?? "이름 없는 보행 구간",
              score: Math.round(score),
            }));
        }
      }

      // 도로 링크가 없거나 매칭된 링크가 아직 없는 경우: 해당 동의 격자(visibleCells) 중 상위 5개
      return [...currentDongCells]
        .map((c) => ({ cell: c, score: (night ? c.score_night : c.score) ?? -1 }))
        .filter((x) => x.score >= 0 && x.cell.confidence >= 0.5)
        .sort((a, b) => b.score - a.score)
        .slice(0, 5)
        .map(({ cell, score }) => ({
          id: cell.cell_id,
          label: `${cell.gu} ${cell.dong}`,
          score: Math.round(score),
        }));
    }

    // 2. 동이 선택되지 않은 전체 상태 (성남시/선택된 구 전체)
    if (showSegments && links.length > 0) {
      return [...links]
        .map((l) => ({ link: l, score: (night ? (l.score_night ?? l.score) : l.score) ?? -1 }))
        .filter((x) => x.score >= 0 && x.link.confidence >= 0.5)
        .sort((a, b) => b.score - a.score)
        .slice(0, 5)
        .map(({ link, score }) => ({
          id: String(link.link_id),
          label: link.name ?? "이름 없는 보행 구간",
          score: Math.round(score),
        }));
    }

    return [...visibleCells]
      .map((c) => ({ cell: c, score: (night ? c.score_night : c.score) ?? -1 }))
      .filter((x) => x.score >= 0 && x.cell.confidence >= 0.5)
      .sort((a, b) => b.score - a.score)
      .slice(0, 5)
      .map(({ cell, score }) => ({
        id: cell.cell_id,
        label: `${cell.gu} ${cell.dong}`,
        score: Math.round(score),
      }));
  }, [selectedDong, dongBoundaries, showSegments, links, visibleCells, night]);

  /**
   * 구간 선택. 격자 선택과 **상호배타**다 — 둘 다 켜져 있으면 시트가
   * 어느 것을 설명하는지 모호해지고, 사용자는 자기가 누른 구간이 아닌
   * 격자 요약을 읽게 된다.
   */
  function selectLink(linkId: number) {
    setSelectedLinkId(linkId);
    setSelectedCellId(null);
    setSidePanelCollapsed(false);
    setSnap("half");
    void navigate({
      search: (prev) => ({ ...prev, link: linkId, cell: undefined }),
      replace: true,
    });
  }

  function selectFromList(id: string) {
    const linkId = Number(id);
    const link =
      rawLinks.find((l) => l.link_id === linkId) ?? links.find((l) => l.link_id === linkId);
    if (link && link.path.length > 0) {
      controlsRef.current?.fitPath(link.path, 17);
      selectLink(link.link_id);
      return;
    }

    const cell = visibleCells.find((c) => c.cell_id === id);
    if (!cell) return;
    controlsRef.current?.morph(cell.center_lat, cell.center_lng, MAP_DEFAULTS.detailMinZoom);
    selectCell(cell);
  }

  function patchSearch(patch: Partial<HeatmapFilters>) {
    /*
     * §5.1 — 필터를 바꿔도 지도를 재중심 이동하지 않는다. 사용자가 보던 시점을
     * 빼앗지 않기 위해서다. **"동" 선택만 예외**다: 어느 동인지 모르는 채로
     * 목록만 걸러 주면 그 동이 화면 밖에 있을 때 아무것도 안 보인다.
     */
    if (patch.dong) {
      setSidePanelCollapsed(false);
      setSnap("half");
      const target = allCells.find((c) => c.dong === patch.dong);
      if (target) {
        controlsRef.current?.panTo(target.center_lat, target.center_lng);
        const currentZoom = viewport?.zoom ?? search.z ?? MAP_DEFAULTS.zoom;
        if (currentZoom < MAP_DEFAULTS.segmentMinZoom) {
          controlsRef.current?.setZoom(MAP_DEFAULTS.segmentMinZoom + 1);
        }
      }
    } else if (patch.dong === null && selectedDong !== null) {
      controlsRef.current?.panTo(MAP_DEFAULTS.centerLat, MAP_DEFAULTS.centerLng);
      controlsRef.current?.setZoom(MAP_DEFAULTS.zoom);
    }

    /*
     * 동을 새로 고르면 구간·격자 선택을 **반드시 푼다.**
     *
     * 시트는 구체적인 선택부터 표시한다(구간 → 격자 → 동). 여기서 안 풀면
     * 동을 눌러도 앞서 고른 구간 패널이 그대로 남아, 사용자가 누른 것과
     * 화면이 말하는 것이 어긋난다. 필터(구·등급·주야)에는 적용하지 않는다 —
     * 야간 토글로 보던 구간이 닫히면 그게 더 이상하다.
     */
    if (patch.dong !== undefined) {
      setSelectedLinkId(null);
      setSelectedCellId(null);
    }

    void navigate({
      search: (prev) => ({
        ...prev,
        ...(patch.gu !== undefined ? { gu: patch.gu.join(",") || undefined } : {}),
        // 동을 바꾸면 URL의 구간·격자 선택도 함께 지운다. 상태만 지우고
        // URL을 남기면 새로고침에서 지운 선택이 되살아난다.
        ...(patch.dong !== undefined
          ? { dong: patch.dong ?? undefined, link: undefined, cell: undefined }
          : {}),
        ...(patch.grades !== undefined
          ? {
              grade: patch.grades.length === ALL_GRADES.length ? undefined : patch.grades.join(","),
            }
          : {}),
        ...(patch.night !== undefined ? { night: patch.night } : {}),
        ...(patch.view !== undefined ? { view: patch.view } : {}),
      }),
      replace: true,
    });
  }

  function selectCell(cell: GridCell) {
    setSelectedCellId(cell.cell_id);
    setSelectedLinkId(null);
    setSidePanelCollapsed(false);
    setSnap("half");
    void navigate({
      search: (prev) => ({ ...prev, cell: cell.cell_id, link: undefined }),
      replace: true,
    });
  }

  /**
   * §5.1 현재위치 · §9.2 권한 분기.
   * 좌표는 지도 중심을 옮기는 데만 쓰고 **어디에도 저장하지 않는다** (§7.1).
   */
  async function goToCurrentLocation() {
    setLocating(true);
    try {
      const pos = await getCurrentPosition();
      if (!pos.ok || !pos.coords) throw new Error();
      if (!isInBoundingBox(pos.coords)) {
        toast.info("성남시 밖입니다. 지도를 성남시 중심으로 유지합니다.");
        return;
      }
      controlsRef.current?.panTo(pos.coords.lat, pos.coords.lng);
      controlsRef.current?.setZoom(16);
    } catch {
      toast.error("현재 위치를 가져오지 못했습니다. 위치 권한을 확인해 주세요.");
    } finally {
      setLocating(false);
    }
  }

  // §9.3 — SDK 로드/인증 실패 시 목록 보기로 자동 전환한다.
  function handleMapError() {
    setMapFailed(true);
    if (search.view !== "list") patchSearch({ view: "list" });
  }

  const showList = search.view === "list" || mapFailed || !NAVER_MAP_KEY_ID;

  return (
    <AppShell
      title="위험지도"
      disclaimer
      headerAction={
        <SegmentedControl
          ariaLabel="주간 야간 전환"
          value={night ? "night" : "day"}
          onChange={(v) => patchSearch({ night: v === "night" })}
          options={[
            { value: "day", label: "주간", Icon: SunIcon },
            { value: "night", label: "야간", Icon: MoonIcon },
          ]}
        />
      }
    >
      <h1 className="sr-only">성남시 보행 위험지도</h1>

      <FilterBar
        filters={filters}
        dongOptions={dongOptions}
        onChange={patchSearch}
        onToggleView={() => patchSearch({ view: search.view === "map" ? "list" : "map" })}
        resultCount={visibleCells.length}
      />

      {state.status === "error" ? (
        <ErrorState
          title="위험도 정보를 불러오지 못했습니다"
          description="네트워크 상태를 확인한 뒤 다시 시도해 주세요."
          retryable={state.retryable}
          onRetry={() => void query.refetch()}
        />
      ) : state.status === "loading" ? (
        <div className="flex flex-col gap-3 p-4" aria-busy="true">
          {phase !== "hidden" ? (
            <>
              <Skeleton style={{ height: "3rem" }} />
              <Skeleton style={{ height: "16rem" }} />
              {phase === "message" || phase === "cancellable" ? (
                <p
                  className="text-body-sm text-center"
                  style={{ color: "var(--muted-foreground)" }}
                >
                  위험도 정보를 불러오는 중입니다…
                </p>
              ) : null}
            </>
          ) : null}
        </div>
      ) : showList ? (
        <div className="pb-4">
          {mapFailed ? (
            <p
              className="text-body-sm px-4 py-3"
              style={{
                backgroundColor: "var(--badge-warning-bg)",
                color: "var(--badge-warning-fg)",
              }}
              role="status"
            >
              지도를 불러오지 못해 목록으로 표시합니다.
            </p>
          ) : null}
          <MapListFallback cells={visibleCells} night={night} onSelect={selectCell} />
        </div>
      ) : (
        <div
          className="map-wrap relative"
          style={{ height: "calc(100dvh - var(--header-h) - 3rem - 6rem)" }}
        >
          <NaverMap
            ariaLabel="성남시 보행 위험지도"
            cells={renderCells}
            links={showSegments ? links : []}
            aggregates={dongAggregates}
            selectedDong={selectedDong}
            onDongSelect={(dong) => {
              if (selectedDong === dong) {
                patchSearch({ dong: null });
              } else {
                patchSearch({ dong });
              }
            }}
            selectedLinkId={selectedLinkId}
            onLinkSelect={(link) => selectLink(link.link_id)}
            zoomLevel={viewport?.zoom ?? search.z ?? MAP_DEFAULTS.zoom}
            onAggregateSelect={(item) => {
              if (selectedDong === item.dong) {
                patchSearch({ dong: null });
              } else {
                // 집계를 누르면 그 동으로 들어간다 — 격자가 보이는 배율까지 확대한다.
                controlsRef.current?.panTo(item.lat, item.lng);
                controlsRef.current?.setZoom(MAP_DEFAULTS.segmentMinZoom + 1);
                patchSearch({ dong: item.dong });
              }
            }}
            night={night}
            selectedId={selectedCellId}
            onSelect={selectCell}
            onLoadError={handleMapError}
            onControls={(c) => {
              controlsRef.current = c;
            }}
            onIdle={(vp) => {
              // §10.7 — 지도가 멈춘 뒤에만 반영한다. 이동 중에는 아무것도 하지 않는다.
              setViewport(vp);
              void navigate({
                search: (prev) => ({
                  ...prev,
                  z: vp.zoom,
                  c: `${vp.center.lat.toFixed(5)},${vp.center.lng.toFixed(5)}`,
                }),
                replace: true,
              });
            }}
            initialCenter={center}
            initialZoom={search.z}
          />
          <Legend bottomOffset={16} sidePanelCollapsed={sidePanelCollapsed} />

          {/*
            §5.1 현재위치 FAB. §9.2에 따라 HTTPS가 아니면 버튼 자체를 숨긴다.
            (브라우저가 API를 막으므로 눌러도 실패만 한다)
          */}
          {geoAvailable ? (
            <div className="absolute bottom-4 right-4" style={{ zIndex: "var(--z-fab)" }}>
              <Button
                variant="icon"
                size="icon-md"
                aria-label="현재 위치로 이동"
                loading={locating}
                onClick={() => void goToCurrentLocation()}
                style={{ backgroundColor: "var(--card)", boxShadow: "var(--shadow-m)" }}
              >
                <CrosshairIcon size={24} aria-hidden="true" />
              </Button>
            </div>
          ) : null}

          {/* §9.4 — 뷰포트 안에 격자가 하나도 없을 때 */}
          {visibleCells.length === 0 ? (
            <div
              className="absolute inset-x-4 top-4 rounded-[10px] p-3"
              style={{ backgroundColor: "var(--card)", boxShadow: "var(--shadow-m)" }}
              role="status"
            >
              <p className="text-body-sm">
                이 조건의 분석 데이터가 없습니다. 성남시 {GU_LIST.join("·")} 지역을 확인해 주세요.
              </p>
            </div>
          ) : null}
        </div>
      )}

      {!showList && state.status === "success" ? (
        <CellSheet
          cell={selectedCell}
          linkDetail={selectedLinkId !== null ? (linkDetailState.data ?? null) : null}
          linkLoading={selectedLinkId !== null && linkDetailState.isPending}
          linkError={selectedLinkId !== null && linkDetailState.isError}
          selectedDong={selectedDong}
          dongSummary={selectedDongSummary}
          areaComponents={areaComponents}
          night={night}
          snap={snap}
          onSnapChange={setSnap}
          summary={summary}
          topRisks={topRisks}
          onSelectRisk={selectFromList}
          sidePanelCollapsed={sidePanelCollapsed}
          onToggleSidePanel={setSidePanelCollapsed}
        />
      ) : null}

      {onboardingModal}
    </AppShell>
  );
}
