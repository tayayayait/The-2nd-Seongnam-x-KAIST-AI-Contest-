/**
 * 화면 ② 안전 경로 — 상세서 §5.2
 *
 * 핵심:
 *  - 3단계 로딩 문구를 사용자에게 명시한다 (경로 탐색 → 위험도 계산 → AI 비교)
 *  - **부분 실패 시 성공한 부분은 유지한다**: route_risk가 실패해도 경로는 그린다 (§9.3)
 *  - 위험도 차이 10점 미만이면 `권장` 배지를 붙이지 않는다 (§5.2)
 *  - `?avoid=SN-XXXX`로 들어오면 그 격자를 피해 탐색한다 (§5.1·§5.3의 CTA 수신부)
 */
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";

import { AppShell } from "@/components/app-shell";
import { Badge, Button, Card, Chip, ErrorState, Skeleton, toast } from "@/components/base";
import { NaverMap, type RouteOverlayItem } from "@/components/map/naver-map";
import { CrosshairIcon, HistoryIcon, SwapIcon } from "@/components/icons";
import { PlaceField, type Place } from "@/features/route/place-field";
import { RouteCard } from "@/features/route/route-card";
import { HAZARD_PANEL_ID, HazardPanel } from "@/features/route/hazard-panel";
import { RouteHazardLegend, RouteHazardList } from "@/features/route/hazard-list";
import { RouteHistoryList } from "@/features/route/route-history-list";
import { useSession } from "@/hooks/use-session";
import { cellsQuery } from "@/lib/data";
import { distanceM, getCurrentPosition, isInBoundingBox, type LatLng } from "@/lib/geo";
import { hazardSourcesQuery } from "@/lib/hazards";
import { NAVER_MAP_KEY_ID, reverseGeocode } from "@/lib/naver-map";
import {
  findRoutes,
  recommendation,
  type RouteResult,
  type RouteSelection,
  type RouteStage,
} from "@/lib/route-provider";
import { collectRouteHazards, summarizeHazards, type SelectedHazard } from "@/lib/route-hazards";
import {
  clearAllRouteHistory,
  deleteRouteHistoryItem,
  routeHistoryQuery,
  saveRouteHistory,
  type RouteHistoryItem,
} from "@/lib/route-history";
import { isNightNow } from "@/lib/risk";
import { SEONGNAM_LANDMARKS } from "@/lib/seongnam-priority";
import { pushRecentSearch, readJson, SW_KEYS, type RecentSearch } from "@/lib/storage-keys";

const routeSearch = z.object({
  /** §5.1 "여기를 피하는 경로"에서 넘어올 때 회피 격자 */
  avoid: z.string().optional(),
  originLat: z.number().optional(),
  originLng: z.number().optional(),
  originLabel: z.string().optional(),
  destLat: z.number().optional(),
  destLng: z.number().optional(),
  destLabel: z.string().optional(),
  night: z.boolean().optional(),
});

export const Route = createFileRoute("/route/")({
  validateSearch: routeSearch,
  head: () => ({ meta: [{ title: "안전경로 · 성남 세이프워크" }] }),
  component: RouteScreen,
});

type Stage = "idle" | RouteStage | "done";

/** §5.2 3단계 로딩 문구 */
const STAGE_MESSAGE: Record<Stage, string> = {
  idle: "",
  pathfinding: "경로를 찾고 있습니다…",
  scoring: "위험도를 계산하고 있습니다…",
  selecting: "AI가 후보 경로를 비교하고 있습니다…",
  done: "",
};

/** §5.2 — 3초를 넘기면 취소 버튼을 내보낸다 */
const CANCEL_AFTER_MS = 3000;

function RouteScreen() {
  const searchParams = Route.useSearch();
  const { avoid } = searchParams;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useSession();

  const cells = useQuery(cellsQuery);
  /**
   * 사고다발지역·어린이보호구역·격자 피처 원천 (§1.3).
   * 경로 탐색과 **독립적으로** 미리 받아 둔다 — 경로가 나온 뒤에 받기 시작하면
   * 지도에 선만 먼저 그려지고 위험 표시가 한 박자 늦게 튀어나온다.
   */
  const hazardSources = useQuery(hazardSourcesQuery);

  /** Supabase 및 로컬스토리지 연동 경로 탐색 이력 */
  const routeHistory = useQuery(routeHistoryQuery(user?.id));

  const [origin, setOrigin] = useState<Place | null>(null);
  const [originText, setOriginText] = useState("");
  const [originError, setOriginError] = useState<string | undefined>(undefined);
  const [originBusy, setOriginBusy] = useState(false);
  const [destination, setDestination] = useState<Place | null>(null);
  const [destText, setDestText] = useState("");
  const [recent, setRecent] = useState<RecentSearch[]>([]);
  /*
   * 야간 여부는 **화면에서 고르지 않고 현재 시각으로 정한다.**
   * 주간/야간 전환 버튼은 제거했다 — 지금 밤이면 야간 점수(조도 배점 12→28)로
   * 채점되고, 사용자가 따로 신경 쓸 것이 없다.
   *
   * ⚠ `setNight`은 남는다. 딥링크(`?night=`)와 경로 이력 재실행이 그때의
   *   주·야간을 복원해야 하기 때문이다 — 밤에 찾았던 경로를 낮에 다시 열면
   *   점수가 달라져 "같은 경로인데 값이 다르다"가 된다.
   */
  const [night, setNight] = useState(() => isNightNow());
  const [historyTab, setHistoryTab] = useState<"routes" | "places" | "seongnam">("routes");

  const [stage, setStage] = useState<Stage>("idle");
  const [showCancel, setShowCancel] = useState(false);
  const [routes, setRoutes] = useState<RouteResult[]>([]);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [riskFailed, setRiskFailed] = useState(false);
  /** §5.2 — `안전 우선`·`균형`을 AI가 골랐는지. 폴백이면 배지를 붙이지 않는다. */
  const [selection, setSelection] = useState<RouteSelection | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [destError, setDestError] = useState<string | undefined>(undefined);
  /** 지도에서 연 위험 항목. 원인 패널이 이 값을 따라간다 (§5.2) */
  const [selectedHazard, setSelectedHazard] = useState<SelectedHazard | null>(null);

  /**
   * 진행 중인 탐색의 식별자. 취소는 이 값을 바꾸는 것으로 표현한다.
   * findRoutes는 여러 네트워크 호출의 합성이라 중간에 끊을 수 없다 —
   * 대신 **결과를 버린다.** 사용자에게는 즉시 멈춘 것으로 보인다.
   */
  const runIdRef = useRef(0);

  useEffect(() => {
    setRecent(readJson<RecentSearch[]>(SW_KEYS.recentSearches, []));
  }, []);

  /**
   * §5.2 출발지 기본값·재설정(◎).
   * 실패해도 화면을 막지 않는다 — 출발지는 검색으로도 넣을 수 있다 (§9.2 denied 분기).
   * `announce`는 ◎를 눌러 명시적으로 요청한 경우에만 켠다. 첫 진입의 자동 시도가
   * 실패했다고 토스트를 띄우면, 아무것도 하지 않은 사용자를 나무라는 꼴이 된다.
   */
  async function locateOrigin(announce = false) {
    setOriginBusy(true);
    const r = await getCurrentPosition();
    setOriginBusy(false);

    if (!r.ok || !r.coords) {
      // §9.2 — 원인별 문구를 나눈다. 사용자가 할 수 있는 일이 다르기 때문이다.
      const message =
        r.kind === "denied"
          ? "위치 권한이 거부되어 있습니다. 출발지를 검색해 입력해 주세요."
          : r.kind === "insecure"
            ? "HTTPS가 아니어서 위치를 쓸 수 없습니다. 출발지를 검색해 입력해 주세요."
            : "현재 위치를 확인하지 못했습니다. 출발지를 검색해 입력해 주세요.";
      if (announce) toast.warning(message);
      return;
    }
    if (!isInBoundingBox(r.coords)) {
      if (announce) toast.warning("현재 위치가 성남시 밖입니다. 출발지를 검색해 입력해 주세요.");
      return;
    }

    setOrigin({ ...r.coords, label: "현재 위치" });
    setOriginText("현재 위치");
    setOriginError(undefined);
  }

  useEffect(() => {
    // 딥링크 파라미터가 없으면 현재 위치를 기본 출발지로 설정
    if (!searchParams.originLabel && !searchParams.destLabel) {
      void locateOrigin();
    }
  }, []);

  // 외부 링크 / 내 정보 화면에서 넘어온 딥링크 파라미터 처리
  useEffect(() => {
    if (
      searchParams.destLat !== undefined &&
      searchParams.destLng !== undefined &&
      searchParams.destLabel
    ) {
      const dest: Place = {
        lat: searchParams.destLat,
        lng: searchParams.destLng,
        label: searchParams.destLabel,
      };
      setDestination(dest);
      setDestText(dest.label);
      setDestError(undefined);

      if (
        searchParams.originLat !== undefined &&
        searchParams.originLng !== undefined &&
        searchParams.originLabel
      ) {
        const orig: Place = {
          lat: searchParams.originLat,
          lng: searchParams.originLng,
          label: searchParams.originLabel,
        };
        setOrigin(orig);
        setOriginText(orig.label);
        setOriginError(undefined);

        const isNightMode = searchParams.night ?? isNightNow();
        if (searchParams.night !== undefined) setNight(searchParams.night);

        void search(orig, dest, isNightMode);
      }
    }
  }, [
    searchParams.originLat,
    searchParams.originLng,
    searchParams.originLabel,
    searchParams.destLat,
    searchParams.destLng,
    searchParams.destLabel,
    searchParams.night,
  ]);

  /** 도착지 확정 — 최근 검색에도 남긴다 (§5.2 최대 5개) */
  function choose(place: Place) {
    setDestination(place);
    setDestText(place.label);
    setDestError(undefined);
    setRecent(pushRecentSearch({ label: place.label, lat: place.lat, lng: place.lng }));
  }

  /** §5.2 지도 롱프레스(600ms) 결과 — 주소를 못 찾으면 좌표로 대신 보여준다 */
  async function setDestinationFromPoint(point: LatLng) {
    const address = await reverseGeocode(point.lat, point.lng);
    const label = address ?? `${point.lat.toFixed(5)}, ${point.lng.toFixed(5)}`;
    setDestination({ ...point, label });
    setDestText(label);
    setDestError(undefined);
    toast.info("도착지를 지정했습니다");
  }

  function cancelSearch() {
    runIdRef.current += 1;
    setStage("idle");
    setShowCancel(false);
  }

  async function search(
    explicitOrigin?: Place | null,
    explicitDest?: Place | null,
    explicitNight?: boolean,
  ) {
    const orig = explicitOrigin !== undefined ? explicitOrigin : origin;
    const dest = explicitDest !== undefined ? explicitDest : destination;
    const isNightMode = explicitNight !== undefined ? explicitNight : night;

    // §9.7 입력 검증
    if (!dest) {
      setDestError(
        destText.trim().length < 2
          ? "도착지를 2글자 이상 입력해 주세요"
          : "목록에서 도착지를 선택해 주세요",
      );
      return;
    }
    if (!orig) {
      setOriginError(
        originText.trim().length < 2
          ? "출발지를 입력하거나 ◎ 버튼으로 현재 위치를 불러오세요"
          : "목록에서 출발지를 선택해 주세요",
      );
      return;
    }
    if (distanceM(orig, dest) < 100) {
      setDestError("출발지와 도착지가 같습니다");
      return;
    }
    setDestError(undefined);
    setOriginError(undefined);
    setError(null);

    const runId = runIdRef.current + 1;
    runIdRef.current = runId;
    const stale = () => runIdRef.current !== runId;

    setStage("pathfinding");
    setShowCancel(false);
    setRoutes([]);
    setSelection(null);

    const cancelTimer = window.setTimeout(() => {
      if (!stale()) setShowCancel(true);
    }, CANCEL_AFTER_MS);

    try {
      const result = await findRoutes(cells.data ?? [], orig, dest, isNightMode, {
        avoid: avoid ? new Set([avoid]) : undefined,
        /*
         * 지도가 마커를 찍는 것과 **같은 원천**을 라우터에도 넘긴다.
         * 이 인자가 없으면 라우터는 500m 격자 평균만 보게 되고, 지도에 위험
         * 마커가 여러 개 떠 있는 구간을 `안전 우선` 경로가 그대로 통과한다
         * (2026-08-17 사용자 보고 · `route-exposure.ts` 머리말 참조).
         *
         * 아직 로딩 중이면 undefined가 넘어가고 라우터는 격자 폴백으로 낮춰
         * 잡는다 — 검색을 막지는 않는다 (§9.3).
         */
        hazards: hazardSources.data,
        onStage: (s) => {
          if (!stale()) setStage(s);
        },
      });
      if (stale()) return;

      if (result.routes.length === 0) {
        setStage("idle");
        setError("경로를 찾지 못했습니다. 출발지와 도착지를 확인해 주세요.");
        return;
      }

      setRoutes(result.routes);
      setSelectedIdx(0);
      setRiskFailed(result.riskFailed);
      setSelection(result.selection);
      setStage("done");

      // 경로 탐색 성공 시 Supabase 및 로컬스토리지에 이력 자동 저장
      const rec = recommendation(result.routes);
      const primaryRoute =
        result.routes.find((r) => r.id === rec.recommendedId) || result.routes[0];

      void saveRouteHistory(
        {
          originLabel: orig.label,
          originLat: orig.lat,
          originLng: orig.lng,
          destLabel: dest.label,
          destLat: dest.lat,
          destLng: dest.lng,
          isNight: isNightMode,
          avoidCellId: avoid ?? null,
          distanceM: primaryRoute ? Math.round(primaryRoute.distanceM) : undefined,
          durationMin: primaryRoute?.durationMin,
          safetyScore:
            primaryRoute?.risk?.weighted_score !== null &&
            primaryRoute?.risk?.weighted_score !== undefined
              ? Math.round(primaryRoute.risk.weighted_score)
              : undefined,
          routesCount: result.routes.length,
          summary: rec.reasonDetail || (rec.message ? rec.message : undefined),
        },
        user?.id,
      ).then(() => {
        void queryClient.invalidateQueries({ queryKey: ["route-history"] });
      });

      // §9.7 — 10km 초과는 경고하되 진행은 막지 않는다
      const longest = Math.max(...result.routes.map((r) => r.distanceM));
      if (longest > 10_000) {
        toast.warning("10km가 넘는 경로입니다. 도보 이동에 오래 걸릴 수 있습니다");
      }
    } catch {
      if (stale()) return;
      setStage("idle");
      setError("경로를 찾지 못했습니다. 출발지와 도착지를 확인해 주세요.");
    } finally {
      window.clearTimeout(cancelTimer);
      if (!stale()) setShowCancel(false);
    }
  }

  /** 이전 경로 기록을 선택했을 때: 출발지·도착지·야간 여부를 복원하고 즉시 재탐색 */
  async function replayHistoryItem(item: RouteHistoryItem) {
    const orig: Place = { lat: item.originLat, lng: item.originLng, label: item.originLabel };
    const dest: Place = { lat: item.destLat, lng: item.destLng, label: item.destLabel };

    setOrigin(orig);
    setOriginText(orig.label);
    setOriginError(undefined);

    setDestination(dest);
    setDestText(dest.label);
    setDestError(undefined);

    setNight(item.isNight);

    toast.info(`${item.originLabel} ➔ ${item.destLabel} 경로를 다시 탐색합니다.`);
    await search(orig, dest, item.isNight);
  }

  async function handleDeleteHistory(id: string) {
    await deleteRouteHistoryItem(id, user?.id);
    void queryClient.invalidateQueries({ queryKey: ["route-history"] });
    toast.info("경로 기록을 삭제했습니다.");
  }

  async function handleClearAllHistory() {
    await clearAllRouteHistory(user?.id);
    void queryClient.invalidateQueries({ queryKey: ["route-history"] });
    toast.info("모든 경로 기록을 삭제했습니다.");
  }

  const { recommendedId, shortestId, message, reasonDetail } = recommendation(routes);
  const busy = stage === "pathfinding" || stage === "scoring" || stage === "selecting";
  const aiPicked = selection?.source === "ai";

  /**
   * 위험 지점·구간은 **선택된 경로에 대해서만** 계산한다 (§5.2).
   * 세 경로의 위험을 한꺼번에 그리면 어느 경로의 위험인지 읽을 수 없다.
   */
  const hazards = useMemo(() => {
    const active = routes[selectedIdx];
    if (!active) return { segments: [], points: [] };
    return collectRouteHazards(active.path, cells.data ?? [], hazardSources.data, night);
  }, [routes, selectedIdx, cells.data, hazardSources.data, night]);

  const overlays: RouteOverlayItem[] = useMemo(
    () =>
      routes.map((r, i) => ({
        id: r.id,
        path: r.path,
        selected: i === selectedIdx,
        risky: i === selectedIdx ? hazards.segments : undefined,
        hazards: i === selectedIdx ? hazards.points : undefined,
      })),
    [routes, selectedIdx, hazards],
  );

  const hazardSummary = summarizeHazards(hazards);

  /** 마커를 눌렀는데 패널이 화면 밖에 열리면 아무 일도 없는 것처럼 보인다. */
  function openHazard(next: SelectedHazard) {
    setSelectedHazard(next);
    window.requestAnimationFrame(() => {
      document
        .getElementById(HAZARD_PANEL_ID)
        ?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
  }

  // 경로나 선택이 바뀌면 열려 있던 원인 패널은 더 이상 그 경로의 것이 아니다.
  useEffect(() => {
    setSelectedHazard(null);
  }, [routes, selectedIdx]);

  // 자동완성이 떠 있을 때는 겹치므로, 도착지가 비어 있을 때만 보여준다.
  const showRecent = destText.trim().length < 2 && recent.length > 0;

  return (
    <AppShell title="안전경로" disclaimer back>
      <h1 className="sr-only">안전 경로 찾기</h1>

      {/*
        폭 상한을 72rem → 100rem으로 넓힌다. 이 화면의 주인공은 지도이고,
        경로 판단은 "어디를 지나는가"를 보고 하기 때문이다. 상한을 아예 없애지
        않는 이유: 초광폭 모니터에서 검색 필드가 화면 끝까지 늘어나면 출발지와
        도착지가 눈에 함께 들어오지 않는다.
      */}
      <div className="mx-auto flex w-full max-w-[100rem] flex-1 flex-col gap-3 p-3 md:p-4">
        {/* §5.1·§5.3 — "여기를 피하는 경로"로 들어온 경우 무엇을 피하는지 밝힌다 */}
        {avoid ? (
          <div className="flex flex-wrap items-center gap-2 rounded-[10px] border border-border/80 bg-card px-3 py-2">
            <Badge tone="info">회피 구간</Badge>
            <span className="text-body-sm font-medium">{avoid} 구간을 피해 경로를 찾습니다</span>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void navigate({ to: "/route", search: {} })}
            >
              해제
            </Button>
          </div>
        ) : null}

        {/* 상단 컴팩트 스마트 검색 패널 */}
        <Card className="p-3 md:p-3.5">
          <div className="flex flex-col gap-2 md:flex-row md:items-end md:gap-2">
            {/* 출발지 필드 */}
            <div className="min-w-0 flex-1">
              <PlaceField
                idPrefix="origin"
                label="출발지"
                text={originText}
                error={originError}
                placeholder="현재 위치 또는 출발지 검색"
                startIcon={<CrosshairIcon size={18} />}
                onTextChange={(v) => {
                  setOriginText(v);
                  setOrigin(null);
                }}
                onPick={(p) => {
                  setOrigin(p);
                  setOriginText(p.label);
                  setOriginError(undefined);
                }}
                rightAction={
                  <Button
                    variant="icon"
                    size="icon-sm"
                    aria-label="현재 위치로 출발지 재설정"
                    loading={originBusy}
                    onClick={() => void locateOrigin(true)}
                    style={{ border: "1px solid var(--border)" }}
                    className="h-11 w-11 shrink-0"
                  >
                    <CrosshairIcon size={18} aria-hidden="true" />
                  </Button>
                }
              />
            </div>

            {/* 출발지/도착지 맞바꾸기(⇄) 버튼 */}
            <div className="flex justify-center md:mb-0.5 md:self-end">
              <Button
                variant="icon"
                size="icon-sm"
                aria-label="출발지와 도착지 바꾸기"
                onClick={() => {
                  if (!origin || !destination) return;
                  setOrigin(destination);
                  setOriginText(destination.label);
                  setDestination(origin);
                  setDestText(origin.label);
                }}
                style={{ border: "1px solid var(--border)" }}
                className="h-9 w-9 shrink-0 md:h-11 md:w-11"
              >
                <SwapIcon size={18} aria-hidden="true" />
              </Button>
            </div>

            {/* 도착지 필드 */}
            <div className="min-w-0 flex-1">
              <PlaceField
                idPrefix="dest"
                label="도착지"
                required
                text={destText}
                error={destError}
                placeholder="어디로 갈까요? (건물명, 도로명 주소)"
                onTextChange={(v) => {
                  setDestText(v);
                  setDestination(null);
                }}
                onPick={choose}
              />
            </div>

            {/* 데스크톱 인라인: 안전 경로 찾기 버튼 */}
            <div className="hidden shrink-0 md:mb-0.5 md:flex md:self-end">
              <Button
                size="md"
                className="min-w-[130px] font-semibold"
                loading={busy}
                onClick={() => void search()}
              >
                안전 경로 찾기
              </Button>
            </div>
          </div>

          {/* 모바일 전용: 안전 경로 찾기 액션바 */}
          <div className="mt-2.5 flex items-center border-t border-border/60 pt-2.5 md:hidden">
            <Button
              size="md"
              className="flex-1 font-semibold"
              loading={busy}
              onClick={() => void search()}
            >
              안전 경로 찾기
            </Button>
          </div>

          {/* 최근 경로 기록, 최근 검색 장소, 성남 추천 랜드마크 탭 & 목록 */}
          {destText.trim().length < 2 ? (
            <div className="mt-2.5 flex flex-col gap-2 border-t border-border/50 pt-2.5">
              <div className="flex items-center justify-between gap-2 overflow-x-auto">
                <div className="flex items-center gap-1.5 shrink-0">
                  {(routeHistory.data?.length ?? 0) > 0 ? (
                    <button
                      type="button"
                      onClick={() => setHistoryTab("routes")}
                      className={`text-caption flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 font-semibold transition-colors ${
                        historyTab === "routes"
                          ? "bg-accent/15 text-accent"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      <HistoryIcon size={14} aria-hidden="true" />
                      최근 찾은 경로 ({routeHistory.data?.length ?? 0})
                    </button>
                  ) : null}
                  {recent.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => setHistoryTab("places")}
                      className={`text-caption flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 font-semibold transition-colors ${
                        historyTab === "places"
                          ? "bg-accent/15 text-accent"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      최근 검색 장소 ({recent.length})
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => setHistoryTab("seongnam")}
                    className={`text-caption flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 font-semibold transition-colors ${
                      historyTab === "seongnam" ||
                      ((routeHistory.data?.length ?? 0) === 0 && recent.length === 0)
                        ? "bg-accent/15 text-accent"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    🏢 성남 추천 장소
                  </button>
                </div>

                {historyTab === "routes" && (routeHistory.data?.length ?? 0) > 0 ? (
                  <button
                    type="button"
                    onClick={() => void handleClearAllHistory()}
                    className="text-caption cursor-pointer shrink-0 text-muted-foreground hover:text-destructive hover:underline"
                  >
                    기록 전체 삭제
                  </button>
                ) : null}
              </div>

              {historyTab === "routes" && (routeHistory.data?.length ?? 0) > 0 ? (
                <RouteHistoryList
                  items={routeHistory.data ?? []}
                  loading={routeHistory.isLoading}
                  compact
                  onSelect={(item) => void replayHistoryItem(item)}
                  onDelete={(id) => void handleDeleteHistory(id)}
                />
              ) : historyTab === "places" && recent.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  {recent.map((r) => (
                    <Chip
                      key={r.label}
                      onClick={() => choose({ lat: r.lat, lng: r.lng, label: r.label })}
                    >
                      {r.label}
                    </Chip>
                  ))}
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-1.5">
                  {SEONGNAM_LANDMARKS.map((landmark) => (
                    <Chip
                      key={landmark.label}
                      onClick={() =>
                        choose({
                          lat: landmark.lat,
                          lng: landmark.lng,
                          label: landmark.label,
                          sub: landmark.sub,
                        })
                      }
                    >
                      {landmark.label}
                    </Chip>
                  ))}
                </div>
              )}
            </div>
          ) : null}
        </Card>

        {/* §5.2 — 단계 전환을 aria-live로 안내한다 */}
        <p aria-live="polite" className="sr-only">
          {STAGE_MESSAGE[stage]}
        </p>

        {error ? (
          <ErrorState
            title="경로를 찾지 못했습니다"
            description={error}
            retryable
            onRetry={() => void search()}
          />
        ) : null}

        {busy ? (
          <div className="flex flex-col gap-3 py-2" aria-busy="true">
            <p className="text-body-sm text-center" style={{ color: "var(--muted-foreground)" }}>
              {STAGE_MESSAGE[stage]}
            </p>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} style={{ height: "9.25rem" }} />
              ))}
            </div>
            {/* §5.2 — 3초를 넘기면 빠져나갈 길을 준다 */}
            {showCancel ? (
              <Button variant="secondary" onClick={cancelSearch} className="self-center">
                취소
              </Button>
            ) : null}
          </div>
        ) : null}

        {/*
          지도는 결과가 없을 때도 띄운다. 롱프레스로 도착지를 지정하려면(§5.2)
          검색 전에 지도가 보여야 하기 때문이다.

          ⚠ 결과가 나온 뒤에도 지도를 **작게 줄이지 않는다.** 경로 화면에서
            판단의 근거는 카드 숫자가 아니라 "어디를 지나는가"이고, 위험 마커를
            눌러 원인을 확인하려면 마커가 서로 겹치지 않을 만큼의 면적이 필요하다.
            340px에서는 500m 격자 두 칸이 화면을 채워 마커가 뭉친다.
        */}
        {NAVER_MAP_KEY_ID ? (
          <div className="map-wrap relative h-[clamp(420px,60dvh,560px)] w-full overflow-hidden rounded-[14px] border border-border md:h-[clamp(560px,calc(100dvh-var(--header-h)-260px),780px)]">
            <NaverMap
              ariaLabel="안전 경로 지도"
              cells={[]}
              routes={overlays}
              night={night}
              selectedId={null}
              onSelect={() => undefined}
              onLongPress={(p) => void setDestinationFromPoint(p)}
              onRiskSegmentSelect={(segment) => openHazard({ type: "segment", value: segment })}
              onHazardSelect={(point) => openHazard({ type: "point", value: point })}
              selectedHazardId={selectedHazard?.value.id ?? null}
              pin={destination}
              initialCenter={origin ?? undefined}
            />

            {/* 지도 위 범례 — 마커 색·모양이 무엇을 뜻하는지 지도를 떠나지 않고 읽힌다 */}
            {routes.length > 0 ? <RouteHazardLegend hazards={hazards} /> : null}
          </div>
        ) : null}

        {/* 지도에서 연 위험 항목의 원인 */}
        {selectedHazard ? (
          <HazardPanel
            hazard={selectedHazard}
            night={night}
            onClose={() => setSelectedHazard(null)}
          />
        ) : null}

        {routes.length > 0 && !busy ? (
          <div className="flex flex-col gap-3 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p aria-live="polite" className="text-body-sm font-semibold">
                경로 <span className="num text-accent">{routes.length}</span>개를 찾았습니다
                {hazardSummary ? (
                  <>
                    {" · "}
                    <span style={{ color: "var(--muted-foreground)" }}>
                      선택 경로에 {hazardSummary}
                    </span>
                  </>
                ) : null}
              </p>
              {/* §5.2 — 차이가 크지 않으면 권장 대신 안내 문구 */}
              {message ? (
                <p
                  className="text-body-sm font-medium"
                  style={{ color: "var(--muted-foreground)" }}
                >
                  {message}
                </p>
              ) : null}
            </div>

            {/*
              AI 선택 근거 배너 (§5.2).

              ⚠ **`AI 비교`라고 이름 붙인다.** 이 문장은 모델이 후보 지표를 비교한
                결과이지 위험도 판정 자체가 아니다. 구분하지 않으면 §1.4가 금지한
                "모델 서술이 단정적으로 읽히는" 상태가 된다. 아래 공공데이터 배너와
                분리해 두는 이유도 같다 — 근거의 출처가 다르면 자리도 달라야 한다.
            */}
            {aiPicked && selection?.summary ? (
              <div className="flex items-start gap-2.5 rounded-[12px] border border-border/80 bg-card p-3 text-body-sm shadow-sm">
                <span className="shrink-0 text-base" aria-hidden="true">
                  🤖
                </span>
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="font-bold">
                    AI 비교 결과{" "}
                    <span className="font-medium" style={{ color: "var(--muted-foreground)" }}>
                      · 검증된 후보 중 선택
                    </span>
                  </span>
                  <span className="leading-relaxed" style={{ color: "var(--secondary)" }}>
                    {selection.summary}
                  </span>
                </div>
              </div>
            ) : null}

            {/* 안전 추천 경로 근거 요약 배너 */}
            {recommendedId && reasonDetail ? (
              <div className="flex items-start gap-2.5 rounded-[12px] border border-info/30 bg-badge-info-bg p-3 text-body-sm text-badge-info-fg shadow-sm">
                <span className="shrink-0 text-base" aria-hidden="true">
                  🛡️
                </span>
                <div className="flex flex-col gap-0.5">
                  <span className="font-bold">안전 우선 경로 분석 결과</span>
                  <span className="leading-relaxed opacity-95">{reasonDetail}</span>
                </div>
              </div>
            ) : null}

            {/*
              지도의 위험 표시를 목록으로도 낸다 (§8.2).
              마커는 마우스로 정확히 눌러야 하지만 목록은 Tab으로 순회할 수 있고,
              지도가 안 뜨는 환경(§9.3 SDK 실패)에서도 위험 정보가 남는다.
            */}
            <RouteHazardList
              hazards={hazards}
              selectedId={selectedHazard?.value.id ?? null}
              onSelect={openHazard}
              loading={hazardSources.isLoading}
            />

            {/* §9.3 — RPC만 실패한 경우. 경로 자체는 남긴다. */}
            {riskFailed ? (
              <p
                role="status"
                className="text-body-sm rounded-[10px] px-3 py-2"
                style={{
                  backgroundColor: "var(--badge-warning-bg)",
                  color: "var(--badge-warning-fg)",
                }}
              >
                경로는 찾았지만 위험도를 계산하지 못했습니다.
              </p>
            ) : null}

            <div className="grid grid-cols-1 items-start gap-3 md:grid-cols-2 lg:grid-cols-3">
              {routes.map((route, i) => (
                <RouteCard
                  key={route.id}
                  route={route}
                  selected={i === selectedIdx}
                  onSelect={() => setSelectedIdx(i)}
                  recommended={route.id === recommendedId}
                  shortest={route.id === shortestId}
                  recommendationReason={reasonDetail}
                  aiSelected={aiPicked && route.aiReason !== null}
                />
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </AppShell>
  );
}
