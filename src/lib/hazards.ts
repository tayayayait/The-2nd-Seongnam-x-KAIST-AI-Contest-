/**
 * 실측 위험 지점 원천 데이터 — 상세서 §1.3 / §5.2
 *
 * **왜 클라이언트가 통째로 받는가**
 * 성남시 전역 합계가 사고다발지역 93건 · 어린이보호구역 137건 · 격자 피처 410건이다.
 * 뷰포트마다 잘라 받는 편이 원칙적으로는 맞지만, 이 규모에서는 한 번에 받아
 * 캐시에 두는 편이 왕복 횟수도 코드 분기도 적다. 경로가 바뀔 때마다 공간 질의를
 * 다시 던지면 §5.2의 2단계 로딩에 3단계가 붙는다.
 *
 * ⚠ 여기서 받는 값은 전부 **원천 레코드**다. 추정치나 파생 점수를 섞지 않는다.
 *   화면이 "왜 위험한가"에 답할 때 근거로 인용하는 대상이기 때문이다.
 */
import { supabase } from "@/integrations/supabase/client";
import type { LatLng } from "./geo";

/**
 * 타입 생성이 따라오지 못한 테이블에 접근하기 위한 탈출구.
 * `school_zone`·`grid_feature`는 `types.ts` 재생성 전에 추가된 테이블이라
 * 타입이 없다. `links_in_view`가 이미 쓰는 방식과 같게 맞춘다.
 */
const db = supabase as unknown as {
  from: (table: string) => {
    select: (cols: string) => {
      limit: (n: number) => PromiseLike<{ data: unknown; error: unknown }>;
    };
  };
};

/** PostGIS geometry는 PostgREST가 GeoJSON으로 직렬화해 준다. */
interface PointGeom {
  type: "Point";
  coordinates: [number, number];
}
interface MultiPolygonGeom {
  type: "MultiPolygon" | "Polygon";
  coordinates: number[][][] | number[][][][];
}

// ── 사고다발지역 (도로교통공단 TAAS) ────────────────────────────────────

export interface AccidentZone {
  afos_fid: number;
  year: number;
  /** pedestrian | oldman | child | school_child */
  category: string;
  spot_nm: string | null;
  occrrnc_cnt: number;
  caslt_cnt: number;
  dth_dnv_cnt: number;
  se_dnv_cnt: number;
  /** 폴리곤 중심. 마커를 놓는 자리 */
  center: LatLng;
  /** 중심에서 가장 먼 꼭짓점까지의 거리(m). 지정 구역의 대략적 크기 */
  radiusM: number;
  /** 지도에 면으로 그릴 외곽선 (가장 큰 링 하나) */
  ring: LatLng[];
}

/**
 * MultiPolygon/Polygon에서 **가장 꼭짓점이 많은 외곽 링**만 뽑는다.
 * 사고다발지역은 사실상 지점 하나를 둘러싼 단일 폴리곤이라 링을 전부
 * 그릴 이유가 없고, 여러 링을 겹쳐 그리면 지도가 지저분해진다.
 */
function largestRing(geom: MultiPolygonGeom | null | undefined): LatLng[] {
  if (!geom) return [];
  const polygons: number[][][] =
    geom.type === "Polygon"
      ? [(geom.coordinates as number[][][])[0] ?? []]
      : (geom.coordinates as number[][][][]).map((poly) => poly[0] ?? []);

  let best: number[][] = [];
  for (const ring of polygons) if (ring.length > best.length) best = ring;
  return best
    .map((c) => ({ lat: Number(c[1]), lng: Number(c[0]) }))
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
}

const EARTH_R = 6_371_000;
const toRad = (deg: number) => (deg * Math.PI) / 180;

function haversine(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export async function fetchAccidentZones(): Promise<AccidentZone[]> {
  const { data, error } = await db
    .from("accident_zone")
    .select("afos_fid,year,category,spot_nm,occrrnc_cnt,caslt_cnt,dth_dnv_cnt,se_dnv_cnt,geom")
    .limit(1000);
  if (error) throw error;

  const rows = (data ?? []) as (Omit<AccidentZone, "center" | "radiusM" | "ring"> & {
    geom: MultiPolygonGeom | null;
  })[];

  return rows
    .map((r) => {
      const ring = largestRing(r.geom);
      if (ring.length === 0) return null;

      const center = {
        lat: ring.reduce((s, p) => s + p.lat, 0) / ring.length,
        lng: ring.reduce((s, p) => s + p.lng, 0) / ring.length,
      };
      const radiusM = ring.reduce((m, p) => Math.max(m, haversine(center, p)), 0);

      return {
        afos_fid: r.afos_fid,
        year: r.year,
        category: r.category,
        spot_nm: r.spot_nm,
        occrrnc_cnt: r.occrrnc_cnt,
        caslt_cnt: r.caslt_cnt,
        dth_dnv_cnt: r.dth_dnv_cnt,
        se_dnv_cnt: r.se_dnv_cnt,
        center,
        radiusM,
        ring,
      } satisfies AccidentZone;
    })
    .filter((z): z is AccidentZone => z !== null);
}

// ── 어린이보호구역 (공공데이터포털 표준데이터) ──────────────────────────

export interface SchoolZone {
  id: number;
  facility_kind: string | null;
  facility_name: string;
  road_address: string | null;
  gu: string | null;
  road_width_m: number | null;
  cctv_count: number;
  point: LatLng;
}

export async function fetchSchoolZones(): Promise<SchoolZone[]> {
  const { data, error } = await db
    .from("school_zone")
    .select("id,facility_kind,facility_name,road_address,gu,road_width_m,cctv_count,geom")
    .limit(1000);
  if (error) throw error;

  const rows = (data ?? []) as (Omit<SchoolZone, "point"> & { geom: PointGeom | null })[];

  return rows
    .filter((r) => r.geom?.coordinates)
    .map((r) => ({
      id: r.id,
      facility_kind: r.facility_kind,
      facility_name: r.facility_name,
      road_address: r.road_address,
      gu: r.gu,
      road_width_m: r.road_width_m === null ? null : Number(r.road_width_m),
      cctv_count: Number(r.cctv_count ?? 0),
      point: { lat: r.geom!.coordinates[1], lng: r.geom!.coordinates[0] },
    }));
}

// ── 격자 피처 (OSM · SRTM 집계) ─────────────────────────────────────────

/**
 * `risk_score.components`가 **점수**라면 이쪽은 **원재료**다.
 * "인도 없음 16점"은 검증할 수 없지만 "차도 1,240m 중 보도 없는 구간 890m"는
 * 검증할 수 있다 (§1.3).
 */
export interface GridFeature {
  cell_id: string;
  road_len_m: number;
  road_no_sidewalk_len_m: number;
  /** 보도가 있다고 표기된 차도 연장. `footway`와 합쳐 보행로 확보 비율이 된다 */
  road_with_sidewalk_len_m: number;
  footway_len_m: number;
  mean_slope_pct: number | null;
  crossing_count: number;
  crossing_signal_count: number;
  lamp_count: number;
  steps_count: number;
  accident_spots: number;
  accident_occrrnc: number;
  accident_caslt: number;
  accident_death: number;
  school_zone_count: number;
}

const FEATURE_COLS =
  "cell_id,road_len_m,road_no_sidewalk_len_m,road_with_sidewalk_len_m,footway_len_m," +
  "mean_slope_pct,crossing_count,crossing_signal_count,lamp_count,steps_count," +
  "accident_spots,accident_occrrnc,accident_caslt,accident_death,school_zone_count";

export async function fetchGridFeatures(): Promise<Map<string, GridFeature>> {
  const { data, error } = await db.from("grid_feature").select(FEATURE_COLS).limit(2000);
  if (error) throw error;

  const out = new Map<string, GridFeature>();
  for (const raw of (data ?? []) as Record<string, unknown>[]) {
    const n = (k: string) => Number(raw[k] ?? 0) || 0;
    const id = String(raw["cell_id"] ?? "");
    if (!id) continue;
    out.set(id, {
      cell_id: id,
      road_len_m: n("road_len_m"),
      road_no_sidewalk_len_m: n("road_no_sidewalk_len_m"),
      road_with_sidewalk_len_m: n("road_with_sidewalk_len_m"),
      footway_len_m: n("footway_len_m"),
      mean_slope_pct: raw["mean_slope_pct"] === null ? null : n("mean_slope_pct"),
      crossing_count: n("crossing_count"),
      crossing_signal_count: n("crossing_signal_count"),
      lamp_count: n("lamp_count"),
      steps_count: n("steps_count"),
      accident_spots: n("accident_spots"),
      accident_occrrnc: n("accident_occrrnc"),
      accident_caslt: n("accident_caslt"),
      accident_death: n("accident_death"),
      school_zone_count: n("school_zone_count"),
    });
  }
  return out;
}

/**
 * 경로 화면이 쓰는 위험 원천 묶음.
 *
 * 셋을 한 쿼리 키로 묶는 이유: 경로 하나를 설명하려면 항상 셋이 다 필요하고,
 * 따로 두면 어느 하나만 늦게 도착해 위험 표시가 뒤늦게 튀어나온다.
 * 한 시간 캐시해도 되는 정적 공공데이터다 — 배치로만 갱신된다.
 */
export const hazardSourcesQuery = {
  queryKey: ["hazard-sources"] as const,
  queryFn: async () => {
    const [accidents, schoolZones, features] = await Promise.all([
      fetchAccidentZones(),
      fetchSchoolZones(),
      fetchGridFeatures(),
    ]);
    return { accidents, schoolZones, features };
  },
  staleTime: 60 * 60 * 1000,
};

export type HazardSources = Awaited<ReturnType<typeof hazardSourcesQuery.queryFn>>;
