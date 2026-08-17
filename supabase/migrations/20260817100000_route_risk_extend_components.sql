-- route_risk() RPC 확장: 경로 전체의 거리 가중 요인별 기여도(route_components) 추가
-- 근거: 공공데이터 기반 경로 위험도 분석 및 근거 설명 강화 (§5.2)

set search_path = public, extensions;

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
  top_factors      jsonb,     -- 기여도 상위 요인 4개
  route_components jsonb      -- 경로 전체의 거리 가중 요인별 점수 합산
)
language sql
stable
security invoker
set search_path = public, extensions
as $$
  with route as (
    select st_setsrid(st_geomfromgeojson(route_geojson), 4326) as geom
  ),
  hit as (
    select
      g.cell_id,
      case when is_night then coalesce(s.score_night, s.score) else s.score end as sc,
      coalesce(s.confidence, 0) as conf,
      s.components,
      st_length(st_intersection(r.geom, g.geom)::geography) as seg_len
    from route r
    join public.risk_grid g on st_intersects(r.geom, g.geom)
    left join public.risk_score s using (cell_id)
  ),
  classified as (
    select *, (sc is not null and conf >= 0.5) as usable
    from hit
  ),
  factor_agg as (
    select
      key,
      round(
        sum((value)::numeric * c.seg_len::numeric) / nullif(sum(c.seg_len::numeric), 0)
      ) as factor_val,
      sum((value)::numeric * c.seg_len::numeric) as w
    from classified c, jsonb_each_text(coalesce(c.components, '{}'::jsonb))
    where c.usable
    group by key
    having sum((value)::numeric * c.seg_len::numeric) > 0
  )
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
    coalesce(
      (select jsonb_agg(key order by w desc) from (select key, w from factor_agg order by w desc limit 4) f),
      '[]'::jsonb
    ),
    coalesce(
      (select jsonb_object_agg(key, factor_val) from factor_agg where factor_val > 0),
      '{}'::jsonb
    )
  from classified;
$$;

comment on function public.route_risk(jsonb, boolean) is
  '경로 GeoJSON을 격자와 교차시켜 거리 가중 평균 위험도 및 요인별 기여도(route_components)를 계산한다.';

grant execute on function public.route_risk(jsonb, boolean) to anon, authenticated;
