/**
 * 경로 탐색 이력(Route History) 서비스 — Supabase 영속 저장 및 로컬 캐싱 하이브리드
 *
 * 핵심:
 *  - 사용자가 안전경로 화면에서 탐색한 출발지·도착지 및 안전 요약 결과를 Supabase에 저장한다.
 *  - 로그인 사용자는 `user_id`를 매핑해 클라우드 동기화하며, 비로그인 상태에서도 안전하게 저장된다.
 *  - 네트워크 단절이나 Supabase 에러 발생 시에도 localStorage 폴백으로 사용자 경험을 중단 없이 유지한다 (§9.3, §9.6).
 */
import { supabase } from "@/integrations/supabase/client";
import { readJson, SW_KEYS, writeJson } from "./storage-keys";

export interface RouteHistoryItem {
  id: string;
  userId: string | null;
  originLabel: string;
  originLat: number;
  originLng: number;
  destLabel: string;
  destLat: number;
  destLng: number;
  isNight: boolean;
  avoidCellId: string | null;
  distanceM: number | null;
  durationMin: number | null;
  safetyScore: number | null;
  routesCount: number;
  summary: string | null;
  createdAt: string;
}

export interface NewRouteHistoryInput {
  originLabel: string;
  originLat: number;
  originLng: number;
  destLabel: string;
  destLat: number;
  destLng: number;
  isNight: boolean;
  avoidCellId?: string | null | undefined;
  distanceM?: number | null | undefined;
  durationMin?: number | null | undefined;
  safetyScore?: number | null | undefined;
  routesCount?: number | undefined;
  summary?: string | null | undefined;
}

interface RawHistoryRow {
  id: string;
  user_id: string | null;
  origin_label: string;
  origin_lat: number;
  origin_lng: number;
  dest_label: string;
  dest_lat: number;
  dest_lng: number;
  is_night: boolean;
  avoid_cell_id: string | null;
  distance_m: number | null;
  duration_min: number | null;
  safety_score: number | null;
  routes_count: number | null;
  summary: string | null;
  created_at: string;
}

function normalizeRow(row: RawHistoryRow): RouteHistoryItem {
  return {
    id: row.id,
    userId: row.user_id,
    originLabel: row.origin_label,
    originLat: row.origin_lat,
    originLng: row.origin_lng,
    destLabel: row.dest_label,
    destLat: row.dest_lat,
    destLng: row.dest_lng,
    isNight: Boolean(row.is_night),
    avoidCellId: row.avoid_cell_id ?? null,
    distanceM: row.distance_m ?? null,
    durationMin: row.duration_min ?? null,
    safetyScore: row.safety_score ?? null,
    routesCount: row.routes_count ?? 1,
    summary: row.summary ?? null,
    createdAt: row.created_at || new Date().toISOString(),
  };
}

/**
 * 경로 탐색 이력 목록 조회
 * Supabase 조회를 시도하고, 실패하거나 오프라인인 경우 localStorage에서 복구한다.
 */
export async function fetchRouteHistory(userId?: string | null): Promise<RouteHistoryItem[]> {
  const localList = readJson<RouteHistoryItem[]>(SW_KEYS.routeHistory, []);

  try {
    let query = supabase
      .from("route_history")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(30);

    if (userId) {
      query = query.eq("user_id", userId);
    } else {
      query = query.is("user_id", null);
    }

    const { data, error } = await query;

    if (error || !data) {
      // Supabase 에러(테이블 미생성, 네트워크 등) 시 로컬 캐시 반환
      return localList;
    }

    const remoteItems = (data as RawHistoryRow[]).map(normalizeRow);

    // 로컬 스토리지 캐시 동기화
    if (remoteItems.length > 0) {
      writeJson(SW_KEYS.routeHistory, remoteItems);
      return remoteItems;
    }

    return localList;
  } catch {
    return localList;
  }
}

/**
 * 새로운 경로 탐색 이력 저장
 * 로컬 캐시에 즉시 반영하고, Supabase에 비동기 저장한다.
 */
export async function saveRouteHistory(
  input: NewRouteHistoryInput,
  userId?: string | null,
): Promise<RouteHistoryItem> {
  const tempId = `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const nowIso = new Date().toISOString();

  const newItem: RouteHistoryItem = {
    id: tempId,
    userId: userId ?? null,
    originLabel: input.originLabel,
    originLat: input.originLat,
    originLng: input.originLng,
    destLabel: input.destLabel,
    destLat: input.destLat,
    destLng: input.destLng,
    isNight: input.isNight,
    avoidCellId: input.avoidCellId ?? null,
    distanceM: input.distanceM ?? null,
    durationMin: input.durationMin ?? null,
    safetyScore: input.safetyScore ?? null,
    routesCount: input.routesCount ?? 1,
    summary: input.summary ?? null,
    createdAt: nowIso,
  };

  // 1. 로컬 캐시 즉시 업데이트 (동일 출발지-도착지 중복 제거 후 최신 항목을 맨 앞에 배치)
  const prevLocal = readJson<RouteHistoryItem[]>(SW_KEYS.routeHistory, []);
  const filtered = prevLocal.filter(
    (item) => !(item.originLabel === input.originLabel && item.destLabel === input.destLabel),
  );
  const nextLocal = [newItem, ...filtered].slice(0, 30);
  writeJson(SW_KEYS.routeHistory, nextLocal);

  // 2. Supabase에 원격 저장 시도
  try {
    const { data, error } = await supabase
      .from("route_history")
      .insert({
        user_id: userId ?? null,
        origin_label: input.originLabel,
        origin_lat: input.originLat,
        origin_lng: input.originLng,
        dest_label: input.destLabel,
        dest_lat: input.destLat,
        dest_lng: input.destLng,
        is_night: input.isNight,
        avoid_cell_id: input.avoidCellId ?? null,
        distance_m: input.distanceM ?? null,
        duration_min: input.durationMin ?? null,
        safety_score: input.safetyScore ?? null,
        routes_count: input.routesCount ?? 1,
        summary: input.summary ?? null,
      })
      .select("*")
      .maybeSingle();

    if (!error && data) {
      const saved = normalizeRow(data as RawHistoryRow);
      // 로컬 캐시의 임시 ID를 DB 생성 ID로 교체
      const syncedLocal = nextLocal.map((it) => (it.id === tempId ? saved : it));
      writeJson(SW_KEYS.routeHistory, syncedLocal);
      return saved;
    }
  } catch {
    // Supabase 저장 실패 시에도 로컬 아이템은 유지 (§9.3)
  }

  return newItem;
}

/**
 * 경로 탐색 이력 단건 삭제
 */
export async function deleteRouteHistoryItem(id: string, userId?: string | null): Promise<void> {
  // 1. 로컬 캐시에서 즉시 삭제
  const prevLocal = readJson<RouteHistoryItem[]>(SW_KEYS.routeHistory, []);
  const nextLocal = prevLocal.filter((item) => item.id !== id);
  writeJson(SW_KEYS.routeHistory, nextLocal);

  // 2. Supabase에서 삭제 시도
  try {
    if (!id.startsWith("local-")) {
      let query = supabase.from("route_history").delete().eq("id", id);
      if (userId) {
        query = query.eq("user_id", userId);
      }
      await query;
    }
  } catch {
    // 무시 (로컬에서 이미 삭제됨)
  }
}

/**
 * 전체 경로 탐색 이력 삭제
 */
export async function clearAllRouteHistory(userId?: string | null): Promise<void> {
  // 1. 로컬 캐시 초기화
  writeJson(SW_KEYS.routeHistory, []);

  // 2. Supabase 전체 삭제 시도
  try {
    let query = supabase.from("route_history").delete();
    if (userId) {
      query = query.eq("user_id", userId);
    } else {
      query = query.is("user_id", null);
    }
    await query;
  } catch {
    // 무시
  }
}

/**
 * TanStack Query 팩토리
 */
export function routeHistoryQuery(userId?: string | null) {
  return {
    queryKey: ["route-history", userId ?? "guest"] as const,
    queryFn: () => fetchRouteHistory(userId),
    staleTime: 15 * 1000,
  };
}
