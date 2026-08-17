-- PostGIS 지오메트리 + 경로 위험도 RPC
-- 근거: 구현설계서 §3, 상세서 §5.2 / v1.1
--
-- 기존 risk_grid는 bbox 4컬럼(min/max lat·lng)만 갖고 있어 공간 연산을 할 수 없다.
-- 이 마이그레이션이 없으면 route_risk()가 성립하지 않고 화면 ②가 전부 막힌다.

create extension if not exists postgis;

-- Supabase는 확장을 `extensions` 스키마에 두는 경우가 있다.
-- 그러면 geometry 타입과 st_* 함수가 기본 search_path에서 보이지 않아
-- 아래 DDL이 "type geometry does not exist"로 실패한다. 둘 다 포함시킨다.
--
-- SET LOCAL은 트랜잭션 밖에서 경고만 내고 무시되므로, SQL 편집기에 직접
-- 붙여넣어도 동작하도록 세션 단위 SET을 쓴다.
set search_path = public, extensions;

-- ── 1. risk_grid에 폴리곤 지오메트리 추가 ───────────────────────────────
alter table public.risk_grid
  add column if not exists geom geometry(Polygon, 4326);

-- 기존 480행을 bbox로부터 백필한다. ST_MakeEnvelope(xmin, ymin, xmax, ymax, srid)
-- 순서는 (경도, 위도, 경도, 위도)임에 주의.
update public.risk_grid
set geom = st_setsrid(st_makeenvelope(min_lng, min_lat, max_lng, max_lat), 4326)
where geom is null;

alter table public.risk_grid alter column geom set not null;

create index if not exists risk_grid_geom_gix on public.risk_grid using gist (geom);

-- 뷰포트 bbox 필터(§5.1 폴리곤 1,200개 상한)에서 쓰는 인덱스
create index if not exists risk_grid_center_idx
  on public.risk_grid (center_lat, center_lng);

-- ── 2. 사고다발지역 (KOROAD) ────────────────────────────────────────────
-- KOROAD API가 좌표 1점이 아니라 반경 100m 폴리곤(geom_json)을 반환한다.
-- 점-in-격자가 아니라 면-교차로 매핑해야 사고 이력이 정확해진다.
create table if not exists public.accident_zone (
  afos_fid     bigint primary key,
  year         smallint not null,
  category     text not null,              -- pedestrian | oldman | child | school_child
  sido_sgg_nm  text,
  spot_nm      text,
  occrrnc_cnt  integer not null default 0, -- 사고 건수
  caslt_cnt    integer not null default 0, -- 사상자 수
  dth_dnv_cnt  integer not null default 0, -- 사망자 수
  se_dnv_cnt   integer not null default 0, -- 중상자 수
  geom         geometry(Polygon, 4326) not null,
  created_at   timestamptz not null default now()
);

create index if not exists accident_zone_geom_gix on public.accident_zone using gist (geom);
create index if not exists accident_zone_cat_year_idx on public.accident_zone (category, year);

grant select on public.accident_zone to anon, authenticated;
grant all on public.accident_zone to service_role;
alter table public.accident_zone enable row level security;

-- 공개 통계 데이터이므로 읽기는 전면 허용한다. 쓰기는 배치(service_role)만.
create policy "public read accident zone" on public.accident_zone
  for select to anon, authenticated using (true);

-- ── 3. route_risk() — 경로 위험도 계산 ─────────────────────────────────
-- 입력은 공급자와 무관한 WGS84 LineString GeoJSON으로 고정한다.
-- TMAP을 쓰든 자체 격자 탐색을 쓰든 이 함수를 고칠 일이 없게 하기 위해서다.
create or replace function public.route_risk(
  route_geojson jsonb,
  is_night boolean default false
)
returns table (
  weighted_score   numeric,   -- 거리 가중 평균 위험도
  max_cell_score   numeric,   -- 경로상 최고 위험 격자 점수
  total_length_m   numeric,   -- 경로 전체 길이
  scored_length_m  numeric,   -- 점수 산출에 실제로 반영된 길이
  unknown_length_m numeric,   -- 데이터 없음/저신뢰로 제외된 길이
  risky_segments   jsonb,     -- score >= 70 구간 (§5.2 위험 구간 강조)
  top_factors      jsonb      -- 기여도 상위 요인 (§4.3 RouteCard 칩 2개)
)
language sql
stable
security invoker
-- extensions를 포함해야 PostGIS가 그쪽에 설치된 프로젝트에서도 동작한다.
set search_path = public, extensions
as $$
  with route as (
    select st_setsrid(st_geomfromgeojson(route_geojson), 4326) as geom
  ),
  hit as (
    select
      g.cell_id,
      -- 야간에 score_night가 없으면 주간 점수로 대체한다 (§9.4)
      case when is_night then coalesce(s.score_night, s.score) else s.score end as sc,
      coalesce(s.confidence, 0) as conf,
      s.components,
      st_length(st_intersection(r.geom, g.geom)::geography) as seg_len
    from route r
    -- left join이 아니라 inner join이면 데이터 없는 구간이 통째로 사라져
    -- 전체 길이가 실제보다 짧게 보고된다. 격자는 inner, 점수는 left로 둔다.
    join public.risk_grid g on st_intersects(r.geom, g.geom)
    left join public.risk_score s using (cell_id)
  ),
  classified as (
    -- confidence < 0.5는 추정치를 쓰지 않는다 (§9.4). 제외 길이를 따로 보고한다.
    select *, (sc is not null and conf >= 0.5) as usable
    from hit
  ),
  factor as (
    select key, sum((value)::numeric * c.seg_len::numeric) as w
    from classified c, jsonb_each_text(coalesce(c.components, '{}'::jsonb))
    where c.usable
    group by key
    having sum((value)::numeric * c.seg_len::numeric) > 0
    order by w desc
    limit 4
  )
  -- ⚠ st_length(::geography)는 double precision을 반환하는데
  --    round(x, n)은 numeric만 받는다. 반드시 ::numeric으로 캐스팅한다.
  select
    round(
      (
        sum(sc * seg_len) filter (where usable)
        / nullif(sum(seg_len) filter (where usable), 0)
      )::numeric,
      1
    ),
    max(sc) filter (where usable),
    round(coalesce(sum(seg_len), 0)::numeric, 1),
    round(coalesce(sum(seg_len) filter (where usable), 0)::numeric, 1),
    round(coalesce(sum(seg_len) filter (where not usable), 0)::numeric, 1),
    coalesce(
      (
        select jsonb_agg(
                 jsonb_build_object('cell_id', cell_id, 'score', sc, 'components', components)
                 order by sc desc
               )
        from classified
        where usable and sc >= 70
      ),
      '[]'::jsonb
    ),
    coalesce((select jsonb_agg(key order by w desc) from factor), '[]'::jsonb)
  from classified;
$$;

comment on function public.route_risk(jsonb, boolean) is
  '경로 GeoJSON(LineString, WGS84)을 격자와 교차시켜 거리 가중 평균 위험도를 계산한다. 상세서 §5.2 / 구현설계서 §3.';

-- security invoker이므로 호출자의 RLS가 그대로 적용된다.
-- risk_grid/risk_score는 public read이므로 익명 사용자도 경로 위험도를 볼 수 있다(§6.1).
grant execute on function public.route_risk(jsonb, boolean) to anon, authenticated;
