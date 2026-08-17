-- 링크별 위험도 산출 — Phase 5
--
-- route_risk()와 같은 로직:
--   · 링크를 격자와 교차시켜 교차 길이를 구하고
--   · 그 길이로 가중평균한다
--   · confidence < 0.5 격자는 제외한다 (§9.4)

set search_path = public, extensions;

with scored as (
  select
    l.link_id,
    sum(s.score * st_length(st_intersection(l.geom, g.geom)::geography))
      filter (where s.score is not null and s.confidence >= 0.5) as w_day,
    sum(coalesce(s.score_night, s.score) * st_length(st_intersection(l.geom, g.geom)::geography))
      filter (where s.score is not null and s.confidence >= 0.5) as w_night,
    sum(st_length(st_intersection(l.geom, g.geom)::geography))
      filter (where s.score is not null and s.confidence >= 0.5) as w_len,
    avg(s.confidence) as conf,
    array_agg(distinct g.cell_id) as cells
  from public.road_link l
  join public.risk_grid g on st_intersects(l.geom, g.geom)
  left join public.risk_score s using (cell_id)
  group by l.link_id
)
update public.road_link l
set score       = round((sc.w_day   / nullif(sc.w_len, 0))::numeric, 1),
    score_night = round((sc.w_night / nullif(sc.w_len, 0))::numeric, 1),
    confidence  = round(coalesce(sc.conf, 0)::numeric, 2),
    cell_ids    = sc.cells,
    scored_at   = now()
from scored sc
where sc.link_id = l.link_id;
