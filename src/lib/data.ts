import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";

export interface GridCell {
  cell_id: string;
  gu: string;
  dong: string;
  min_lat: number;
  min_lng: number;
  max_lat: number;
  max_lng: number;
  center_lat: number;
  center_lng: number;
  score: number | null;
  score_night: number | null;
  confidence: number;
  components: Record<string, number>;
  reasoning: string | null;
  analyzed_at: string;
  model_version: string;
}

interface RawRow {
  cell_id: string;
  gu: string;
  dong: string;
  min_lat: number;
  min_lng: number;
  max_lat: number;
  max_lng: number;
  center_lat: number;
  center_lng: number;
  risk_score: {
    score: number | null;
    score_night: number | null;
    confidence: number | string;
    components: Record<string, number> | null;
    reasoning: string | null;
    analyzed_at: string;
    model_version: string;
  } | null;
}

const GRID_COLS = "cell_id,gu,dong,min_lat,min_lng,max_lat,max_lng,center_lat,center_lng";

/**
 * 시민 화면용 select — **`reasoning`을 아예 가져오지 않는다.**
 *
 * §5.3·§1.4: Gemini의 `reasoning` 원문은 시민 화면에 노출하지 않는다.
 * 모델 서술이 단정적으로 읽힐 위험이 있기 때문이다.
 * "화면에서 렌더만 안 하기"로는 부족하다 — 응답 본문에 남으면 DevTools·
 * 네트워크 로그·오류 리포트로 새어 나간다. 쿼리 단계에서 잘라낸다.
 */
const SELECT = `${GRID_COLS},risk_score(score,score_night,confidence,components,analyzed_at,model_version)`;

/** 관리자 화면용 — `reasoning` 포함 (§5.5 분석 로그) */
const SELECT_ADMIN = `${GRID_COLS},risk_score(score,score_night,confidence,components,reasoning,analyzed_at,model_version)`;

function normalize(row: RawRow): GridCell {
  const s = row.risk_score;
  return {
    cell_id: row.cell_id,
    gu: row.gu,
    dong: row.dong,
    min_lat: row.min_lat,
    min_lng: row.min_lng,
    max_lat: row.max_lat,
    max_lng: row.max_lng,
    center_lat: row.center_lat,
    center_lng: row.center_lng,
    score: s?.score ?? null,
    score_night: s?.score_night ?? null,
    confidence: Number(s?.confidence ?? 0),
    components: s?.components ?? {},
    reasoning: s?.reasoning ?? null,
    analyzed_at: s?.analyzed_at ?? "",
    model_version: s?.model_version ?? "v1.2",
  };
}

export async function fetchCells(): Promise<GridCell[]> {
  const { data, error } = await supabase.from("risk_grid").select(SELECT).limit(2000);
  if (error) throw error;
  return ((data ?? []) as unknown as RawRow[]).map(normalize);
}

/** 시민용 단건 조회. `reasoning`은 응답에 포함되지 않는다 (§5.3). */
export async function fetchCell(cellId: string): Promise<GridCell | null> {
  const { data, error } = await supabase
    .from("risk_grid")
    .select(SELECT)
    .eq("cell_id", cellId)
    .maybeSingle();
  if (error) throw error;
  return data ? normalize(data as unknown as RawRow) : null;
}

/** 관리자용 단건 조회 — `reasoning` 포함 (§5.5) */
export async function fetchCellAdmin(cellId: string): Promise<GridCell | null> {
  const { data, error } = await supabase
    .from("risk_grid")
    .select(SELECT_ADMIN)
    .eq("cell_id", cellId)
    .maybeSingle();
  if (error) throw error;
  return data ? normalize(data as unknown as RawRow) : null;
}

export const cellsQuery = {
  queryKey: ["cells"] as const,
  queryFn: fetchCells,
  staleTime: 5 * 60 * 1000,
};

export function cellQuery(cellId: string) {
  return {
    queryKey: ["cell", cellId] as const,
    queryFn: () => fetchCell(cellId),
    staleTime: 5 * 60 * 1000,
  };
}

export interface ReportRow {
  id: string;
  user_id: string;
  cell_id: string | null;
  lat: number;
  lng: number;
  address: string | null;
  hazard_type: string;
  description: string | null;
  photo_url: string | null;
  status: string;
  admin_note: string | null;
  created_at: string;
  // §5.4 확장 컬럼
  urgency: string;
  report_no: string | null;
  ai_category: string | null;
  severity: number | null;
  ai_summary: string | null;
}

export async function fetchMyReports(userId: string): Promise<ReportRow[]> {
  const { data, error } = await supabase
    .from("citizen_report")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as ReportRow[];
}

export async function fetchAllReports(): Promise<ReportRow[]> {
  const { data, error } = await supabase
    .from("citizen_report")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(300);
  if (error) throw error;
  return (data ?? []) as ReportRow[];
}

/** 해당 좌표를 포함하는 격자를 찾는다. */
export function cellAt(cells: GridCell[], lat: number, lng: number): GridCell | null {
  return (
    cells.find((c) => lat >= c.min_lat && lat < c.max_lat && lng >= c.min_lng && lng < c.max_lng) ??
    null
  );
}

// ── 경로 위험도 (§5.2) ──────────────────────────────────────────────────

/** route_risk() RPC 반환 형태. 마이그레이션의 returns table과 1:1 대응한다. */
export interface RouteRisk {
  weighted_score: number | null;
  max_cell_score: number | null;
  total_length_m: number;
  scored_length_m: number;
  /** 데이터 없음·저신뢰로 점수 산출에서 제외된 길이 (§9.4) */
  unknown_length_m: number;
  risky_segments: { cell_id: string; score: number; components: Record<string, number> }[];
  top_factors: string[];
  /** 경로 전체의 거리 가중 요인별 기여도 점수 */
  route_components?: Record<string, number> | undefined;
  /** 경로상 실측 공공데이터 통계 */
  stats?:
    | {
        accident_spots?: number;
        school_zones?: number;
        night_risk_m?: number;
        no_sidewalk_m?: number;
      }
    | undefined;
}

/**
 * 경로 GeoJSON을 넘겨 거리 가중 평균 위험도를 받는다.
 *
 * 실패해도 예외를 던지지 않고 null을 돌려주는 이유(§9.3):
 * RPC가 실패해도 **경로 자체는 지도에 표시해야 한다.** 위험도 영역만
 * `분석 정보 부족`으로 낮추고 나머지는 살린다.
 */
export async function fetchRouteRisk(
  lineString: { type: "LineString"; coordinates: [number, number][] },
  isNight: boolean,
): Promise<RouteRisk | null> {
  const { data, error } = await supabase.rpc("route_risk", {
    // GeoJSON은 구조상 Json과 호환되지만 TS가 리터럴 튜플을 좁혀서 잡는다.
    route_geojson: lineString as unknown as Json,
    is_night: isNight,
  });
  if (error) return null;
  const row = (data as RouteRisk[] | null)?.[0];
  return row ?? null;
}

// ── 시민 제보 (§5.4) ────────────────────────────────────────────────────

export interface NewReport {
  lat: number;
  lng: number;
  address: string | null;
  cellId: string | null;
  hazardType: string;
  description: string | null;
  urgency: "normal" | "urgent";
}

/**
 * 블러 처리본을 업로드한다. 경로는 `reports/{uid}/{보고서id}.jpg`.
 * **원본 파일은 이 함수에 넘어오지 않는다** (§1.4, 구현설계서 §6.1).
 */
export async function uploadReportPhoto(
  userId: string,
  reportId: string,
  blurred: Blob,
): Promise<string> {
  const path = `${userId}/${reportId}.jpg`;
  const { error } = await supabase.storage
    .from("reports")
    .upload(path, blurred, { contentType: "image/jpeg", upsert: true });
  if (error) throw error;
  return path;
}

/** 제보 저장. 접수번호는 DB 트리거가 발급하므로 클라이언트가 만들지 않는다. */
export async function insertReport(userId: string, input: NewReport): Promise<ReportRow> {
  const { data, error } = await supabase
    .from("citizen_report")
    .insert({
      user_id: userId,
      lat: input.lat,
      lng: input.lng,
      address: input.address,
      cell_id: input.cellId,
      hazard_type: input.hazardType,
      description: input.description,
      urgency: input.urgency,
    })
    .select("*")
    .single();
  if (error) throw error;
  return data as unknown as ReportRow;
}

export async function attachReportPhoto(reportId: string, path: string): Promise<void> {
  const { error } = await supabase
    .from("citizen_report")
    .update({ photo_url: path })
    .eq("id", reportId);
  if (error) throw error;
}

export interface AnalyzeResult {
  status: "done" | "pending";
  category?: string;
  severity?: number | null;
  summary?: string;
}

/**
 * Edge Function 호출. **실패해도 예외를 던지지 않는다** (§5.4).
 * AI 분석 실패는 제보 실패가 아니다. `pending`으로 돌려 화면이
 * `분석 대기 중` Badge를 띄우게 한다.
 */
export async function invokeAnalyzeReport(
  reportId: string,
  photoPath: string,
): Promise<AnalyzeResult> {
  try {
    const { data, error } = await supabase.functions.invoke("analyze-report", {
      body: { reportId, photoPath },
    });
    if (error) return { status: "pending" };
    return (data as AnalyzeResult) ?? { status: "pending" };
  } catch {
    return { status: "pending" };
  }
}

/** 사진 서명 URL. reports는 private 버킷이라 직접 URL로 접근할 수 없다. */
export async function signedPhotoUrl(path: string, seconds = 3600): Promise<string | null> {
  const { data, error } = await supabase.storage.from("reports").createSignedUrl(path, seconds);
  if (error) return null;
  return data.signedUrl;
}

/**
 * 목록용 일괄 서명. 행마다 `createSignedUrl`을 부르면 N+1이 된다.
 * 실패한 경로는 그냥 빠진다 — 썸네일은 없어도 목록이 성립한다 (§9.4).
 */
export async function signedPhotoUrls(
  paths: readonly string[],
  seconds = 3600,
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  if (paths.length === 0) return result;

  const { data, error } = await supabase.storage
    .from("reports")
    .createSignedUrls([...paths], seconds);
  if (error || !data) return result;

  for (const item of data) {
    if (item.path && item.signedUrl) result.set(item.path, item.signedUrl);
  }
  return result;
}

// ── 관리자 (§5.5) ───────────────────────────────────────────────────────

/**
 * 제보 상태 변경. 전이 규칙과 반려 사유 길이는 **DB 트리거가 강제**한다.
 * 프론트 검증만 믿으면 API를 직접 호출해 우회할 수 있다.
 */
export async function updateReportStatus(
  reportId: string,
  status: string,
  adminNote?: string,
): Promise<void> {
  const patch = adminNote === undefined ? { status } : { status, admin_note: adminNote };
  const { error } = await supabase.from("citizen_report").update(patch).eq("id", reportId);
  if (error) throw error;
}

/** 개선 우선구역 TOP N — 행정동 실명 랭킹은 관리자 화면에만 존재한다 (§1.4). */
export async function fetchTopCells(limit = 10): Promise<GridCell[]> {
  const { data, error } = await supabase
    .from("risk_grid")
    .select(SELECT)
    .order("score", { referencedTable: "risk_score", ascending: false, nullsFirst: false })
    .limit(limit);
  if (error) throw error;
  return ((data ?? []) as unknown as RawRow[]).map(normalize);
}

/** §5.5 StatCard — 증감은 화살표·부호·단위와 함께 표시한다. 색상 단독 금지(§1.3). */
export interface AdminStats {
  /** 최근 7일 신규 제보 */
  newReports: number;
  /** 직전 7일 대비 증감. 비교 구간에 데이터가 없으면 null */
  newReportsDelta: number | null;
  /** 아직 손대지 않았거나 확인 중인 제보 */
  pendingReports: number;
  /** 긴급으로 접수된 미처리 제보 */
  urgentPending: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const OPEN_STATUSES = ["received", "reviewing"] as const;

/** head:true — 행을 받지 않고 개수만 센다. 카드에 본문은 필요 없다. */
function countBase() {
  return supabase.from("citizen_report").select("id", { count: "exact", head: true });
}

async function takeCount(result: PromiseLike<{ count: number | null; error: unknown }>) {
  const { count, error } = await result;
  if (error) throw error;
  return count ?? 0;
}

/**
 * 관리자 요약 통계 (§5.5).
 * 격자 쪽 수치는 `cellStats()`가 이미 받아둔 목록에서 계산한다 —
 * 410행을 카드 때문에 한 번 더 받을 이유가 없다.
 */
export async function fetchAdminStats(): Promise<AdminStats> {
  const now = Date.now();
  const weekAgo = new Date(now - 7 * DAY_MS).toISOString();
  const twoWeeksAgo = new Date(now - 14 * DAY_MS).toISOString();

  const [newReports, prevWeek, pendingReports, urgentPending] = await Promise.all([
    takeCount(countBase().gte("created_at", weekAgo)),
    takeCount(countBase().gte("created_at", twoWeeksAgo).lt("created_at", weekAgo)),
    takeCount(countBase().in("status", [...OPEN_STATUSES])),
    takeCount(
      countBase()
        .in("status", [...OPEN_STATUSES])
        .eq("urgency", "urgent"),
    ),
  ]);

  return {
    newReports,
    // 직전 주에 제보가 0건이면 "몇 % 증가"가 의미를 잃는다. 비교를 생략한다.
    newReportsDelta: prevWeek === 0 && newReports === 0 ? null : newReports - prevWeek,
    pendingReports,
    urgentPending,
  };
}

export interface CellStats {
  /** 등급 5 (80점 이상) — §2.3의 `개선 우선` */
  priority: number;
  /** 등급 4 이상 (60점 이상) — `개선 필요` 포함 */
  needsWork: number;
  /** 신뢰도 0.5 이상 격자의 평균 위험도 (§9.4 저신뢰는 평균을 왜곡한다) */
  avgScore: number | null;
  scored: number;
}

/** 이미 받아둔 격자 목록에서 카드 수치를 뽑는다. 네트워크를 타지 않는다. */
export function cellStats(cells: readonly GridCell[]): CellStats {
  let priority = 0;
  let needsWork = 0;
  let total = 0;
  let scored = 0;

  for (const cell of cells) {
    if (cell.score === null || cell.confidence < 0.5) continue;
    scored += 1;
    total += cell.score;
    if (cell.score >= 60) needsWork += 1;
    if (cell.score >= 80) priority += 1;
  }

  return {
    priority,
    needsWork,
    scored,
    avgScore: scored === 0 ? null : Math.round(total / scored),
  };
}

export interface CctvLogRow {
  id: string;
  cctv_id: string;
  cell_id: string | null;
  confidence: number;
  reasoning: string | null;
  prompt_version: string;
  model_version: string;
  raw_json: unknown;
  analyzed_at: string;
}

/** 분석 로그 — RLS가 관리자만 통과시킨다 (§5.5). */
export async function fetchCctvLogs(limit = 100): Promise<CctvLogRow[]> {
  const { data, error } = await supabase
    .from("cctv_analysis")
    .select(
      "id,cctv_id,cell_id,confidence,reasoning,prompt_version,model_version,raw_json,analyzed_at",
    )
    .order("analyzed_at", { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data ?? []) as unknown as CctvLogRow[];
}

export interface RoadLink {
  link_id: number;
  name: string | null;
  score: number | null;
  score_night: number | null;
  confidence: number;
  /** WGS84 LineString 좌표열 */
  path: { lat: number; lng: number }[];
}

interface LinkRow {
  link_id: number;
  name: string | null;
  score: number | null;
  score_night: number | null;
  confidence: number;
  geom_json: { type: "LineString"; coordinates: [number, number][] };
}

/**
 * 뷰포트 안 도로 링크 조회 (Phase 6).
 *
 * ⚠ 반드시 지도 `idle` 이후에만 호출한다 (§10.7).
 */
export async function fetchLinksInView(args: {
  bounds: { minLat: number; maxLat: number; minLng: number; maxLng: number };
  zoom: number;
}): Promise<RoadLink[]> {
  const { data, error } = await (
    supabase as unknown as {
      rpc: (
        fn: string,
        params: Record<string, unknown>,
      ) => Promise<{ data: unknown; error: unknown }>;
    }
  ).rpc("links_in_view", {
    min_lat: args.bounds.minLat,
    min_lng: args.bounds.minLng,
    max_lat: args.bounds.maxLat,
    max_lng: args.bounds.maxLng,
    zoom: Math.round(args.zoom),
    max_rows: 1500,
  });
  if (error) throw error;

  return ((data ?? []) as LinkRow[]).map((r) => ({
    link_id: r.link_id,
    name: r.name,
    score: r.score,
    score_night: r.score_night,
    confidence: r.confidence,
    // GeoJSON은 [lng, lat] 순서다
    path: r.geom_json?.coordinates?.map(([lng, lat]) => ({ lat, lng })) ?? [],
  }));
}

// ── 도로구간 상세 근거 (link_detail RPC) ────────────────────────────────

/** 도로교통공단 보행자 사고다발지역 원본 레코드 */
export interface AccidentRecord {
  spot_nm: string | null;
  year: number;
  category: string;
  occrrnc_cnt: number;
  caslt_cnt: number;
  dth_dnv_cnt: number;
  se_dnv_cnt: number;
  /** 구간에서 사고다발지역 경계까지의 거리(m). 0이면 구간이 관통한다. */
  dist_m: number;
}

/** 공공데이터포털 어린이보호구역 표준데이터 원본 레코드 */
export interface SchoolZoneRecord {
  facility_name: string;
  facility_kind: string | null;
  road_width_m: number | null;
  cctv_count: number;
  /** 구간에서 보호구역 시설까지의 거리(m) */
  dist_m: number;
}

/**
 * OSM·SRTM 집계값.
 *
 * **근거가 없는 항목은 RPC가 아예 키를 빼고 보낸다.** 0으로 오지 않는다 —
 * OSM 미태깅과 실측 0을 구분할 수 없기 때문이다 (link_detail 마이그레이션 주석).
 * 따라서 `?? 0` 같은 기본값을 채우면 안 된다. 없으면 없는 대로 두어야 한다.
 */
export interface LinkFeatures {
  /** 보행로 확보 비율 (0~1). 점수를 만드는 provision 값과 같은 정의다. */
  sidewalk_provision_ratio?: number;
  mean_slope_pct?: number;
  crossing_count?: number;
  signal_count?: number;
  lamp_count?: number;
  steps_count?: number;
  /** 구간이 지나는 격자의 사고다발지점 수 */
  accident_spots?: number;
}

export interface LinkDetail {
  link_id: number;
  name: string | null;
  highway: string | null;
  score: number | null;
  score_night: number | null;
  confidence: number;
  length_m: number;
  cell_ids: string[];
  gu: string | null;
  dong: string | null;
  components: Record<string, number>;
  accidents: AccidentRecord[];
  school_zones: SchoolZoneRecord[];
  features: LinkFeatures;
}

/** link_detail() 반환 형태. RPC의 `returns table`과 1:1 대응한다. */
interface LinkDetailRow {
  link_id: number | string;
  name: string | null;
  highway: string | null;
  score: number | string | null;
  score_night: number | string | null;
  confidence: number | string | null;
  length_m: number | string | null;
  cell_ids: string[] | null;
  gu: string | null;
  dong: string | null;
  components: Record<string, number> | null;
  accidents: AccidentRecord[] | null;
  school_zones: SchoolZoneRecord[] | null;
  features: LinkFeatures | null;
}

/** PostgREST는 `numeric`을 문자열로 직렬화할 수 있다. 화면 계산 전에 숫자로 고정한다. */
function num(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function numOrNull(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * 구간 하나의 위험 근거를 받는다 (지도 폴리라인 클릭 → 상세 시트).
 *
 * `links_in_view`는 점수만 싣고 근거를 싣지 않는다. 뷰포트에 1,500개가
 * 오가는 쿼리에 격자 조인과 원천 레코드를 얹으면 지도 이동이 느려진다.
 * 근거는 **누른 구간 하나에 대해서만** 따로 받는다.
 */
export async function fetchLinkDetail(linkId: number): Promise<LinkDetail | null> {
  const { data, error } = await (
    supabase as unknown as {
      rpc: (
        fn: string,
        params: Record<string, unknown>,
      ) => Promise<{ data: unknown; error: unknown }>;
    }
  ).rpc("link_detail", { p_link_id: linkId });
  if (error) throw error;

  const row = (data as LinkDetailRow[] | null)?.[0];
  if (!row) return null;

  return {
    link_id: num(row.link_id),
    name: row.name,
    highway: row.highway,
    score: numOrNull(row.score),
    score_night: numOrNull(row.score_night),
    confidence: num(row.confidence),
    length_m: num(row.length_m),
    cell_ids: row.cell_ids ?? [],
    gu: row.gu,
    dong: row.dong,
    components: row.components ?? {},
    accidents: row.accidents ?? [],
    school_zones: row.school_zones ?? [],
    features: row.features ?? {},
  };
}

/**
 * 주야간을 키에 넣지 않는다. 응답이 주간·야간 점수를 모두 담고 있어
 * 토글로 다시 받을 이유가 없다 — 넣으면 캐시만 두 배가 된다.
 */
export function linkDetailQuery(linkId: number) {
  return {
    queryKey: ["link-detail", linkId] as const,
    queryFn: () => fetchLinkDetail(linkId),
    staleTime: 5 * 60 * 1000,
  };
}

/**
 * 경유지를 보행 링크에 붙이기 위해 경로 주변 링크만 받아 온다 (§5.2).
 *
 * `links_in_view`를 zoom 17로 부르는 이유: 그 미만에서는 RPC가 도로 위계를
 * 걸러 `footway`·`path` 같은 **보행 전용 링크를 빼 버린다.** 스냅 대상이
 * 간선도로만 남으면 경유지가 차도 한복판으로 끌려가 오히려 더 나빠진다.
 *
 * 실패해도 예외를 던지지 않는다 — 스냅은 품질 개선이지 필수 단계가 아니다.
 * 링크를 못 받으면 격자 중심을 그대로 쓰고, 왕복은 `removeSpurs()`가 막는다.
 */
export async function fetchLinksNearRoute(
  path: readonly { lat: number; lng: number }[],
  padDeg = 0.004,
): Promise<RoadLink[]> {
  if (path.length === 0) return [];

  const lats = path.map((p) => p.lat);
  const lngs = path.map((p) => p.lng);
  const bounds = {
    minLat: Math.min(...lats) - padDeg,
    maxLat: Math.max(...lats) + padDeg,
    minLng: Math.min(...lngs) - padDeg,
    maxLng: Math.max(...lngs) + padDeg,
  };

  try {
    return await fetchLinksInView({ bounds, zoom: 17 });
  } catch {
    return [];
  }
}

/**
 * 뷰포트가 바뀔 때마다 쿼리 키가 바뀌면 캐시가 무한 증식한다.
 * 좌표를 0.01° 격자로 반올림해 근접 뷰포트가 같은 키를 쓰게 한다.
 */
export function linksQuery(
  bounds: { minLat: number; maxLat: number; minLng: number; maxLng: number },
  zoom: number,
) {
  const q = (v: number) => Math.round(v * 100) / 100;
  return {
    queryKey: [
      "links",
      q(bounds.minLat),
      q(bounds.minLng),
      q(bounds.maxLat),
      q(bounds.maxLng),
      Math.round(zoom),
    ] as const,
    queryFn: () => fetchLinksInView({ bounds, zoom }),
    staleTime: 5 * 60 * 1000,
  };
}
