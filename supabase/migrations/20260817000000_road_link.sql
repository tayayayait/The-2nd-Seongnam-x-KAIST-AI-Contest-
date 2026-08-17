-- 도로 링크 + 링크별 위험도 — Phase 5
-- 근거: 지도_시각화_개편_구현계획서 Phase 5
--
-- 격자(risk_grid)는 500m 면이라 "어느 길이 위험한가"에 답하지 못한다.
-- 링크에 격자 점수를 공간조인해 구간 단위 표현을 가능하게 한다.

set search_path = public, extensions;

create table if not exists public.road_link (
  link_id     bigint primary key,          -- OSM way id
  name        text,                        -- 도로명. null이면 이름 없는 골목
  highway     text,                        -- OSM highway 태그
  geom        geometry(LineString, 4326) not null,

  -- ── 아래는 배치/트리거가 채운다 ──────────────────────────
  score       numeric,                     -- 주간 거리가중 평균 위험도
  score_night numeric,                     -- 야간
  confidence  numeric not null default 0,  -- 겹친 격자들의 평균 신뢰도
  cell_ids    text[],                      -- 근거 격자. 상세 시트에서 역참조
  scored_at   timestamptz
);

create index if not exists road_link_geom_gix on public.road_link using gist (geom);
create index if not exists road_link_score_idx on public.road_link (score desc nulls last);
create index if not exists road_link_highway_idx on public.road_link (highway);

grant select on public.road_link to anon, authenticated;
grant all    on public.road_link to service_role;
alter table public.road_link enable row level security;

drop policy if exists "public read road link" on public.road_link;
create policy "public read road link" on public.road_link
  for select to anon, authenticated using (true);

-- ── 뷰포트 조회 RPC ────────────────────────────────────────────────
-- 화면 안 + 줌에 맞는 도로 위계만 잘라서 반환
create or replace function public.links_in_view(
  min_lat  double precision,
  min_lng  double precision,
  max_lat  double precision,
  max_lng  double precision,
  zoom     integer default 14,
  max_rows integer default 1500
)
returns table (
  link_id     bigint,
  name        text,
  score       numeric,
  score_night numeric,
  confidence  numeric,
  geom_json   jsonb
)
language sql
stable
security invoker
set search_path = public, extensions
as $$
  select
    l.link_id, l.name, l.score, l.score_night, l.confidence,
    st_asgeojson(
      st_simplify(l.geom, case when zoom >= 16 then 0.00002
                               when zoom >= 14 then 0.00008
                               else 0.0002 end)
    )::jsonb
  from public.road_link l
  where l.geom && st_makeenvelope(min_lng, min_lat, max_lng, max_lat, 4326)
    and (zoom >= 16 or l.highway in
         ('primary','secondary','tertiary','residential','pedestrian','living_street'))
  order by l.score desc nulls last
  limit max_rows;
$$;

grant execute on function public.links_in_view(
  double precision, double precision, double precision, double precision, integer, integer
) to anon, authenticated;

comment on table public.road_link is
  'OSM 도로 링크 + 격자 위험도 공간조인 결과. 지도_시각화_개편_구현계획서 Phase 5.';
