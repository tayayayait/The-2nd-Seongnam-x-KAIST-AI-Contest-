-- 도로구간 상세 근거 조회 — link_detail()
--
-- 배경: 지도에서 구간(폴리라인)을 눌러도 "왜 위험한지"에 답할 수 없었다.
-- links_in_view()는 점수와 좌표열만 돌려주고, 근거는 아무것도 싣지 않는다.
-- 그 결과 시민 화면은 숫자만 보여주고 출처를 말하지 못했다 — 근거 없는
-- 점수는 그 자체로 위해라는 §1.3의 판단과 정면으로 어긋난다.
--
-- 이 함수는 구간 하나에 대해 세 층위의 근거를 함께 돌려준다:
--   1) components — 겹친 격자의 요인별 점수를 **교차 길이로 가중평균**
--   2) accidents / school_zones — 그 구간이 실제로 통과하는 **원천 레코드**
--   3) features   — OSM·SRTM 집계값 (보도 미설치 비율, 평균 경사 등)
--
-- (2)가 핵심이다. "사고 이력 28점"이 아니라 "탄리사거리 사고다발지역(2023),
-- 사고 5건·사상 7명"이라고 말할 수 있어야 시민이 그 숫자를 검증할 수 있다.
--
-- 가중 방식은 route_risk()·score_road_links와 동일하게 맞춘다. 같은 구간이
-- 화면마다 다른 점수로 보이면 어느 쪽도 신뢰받지 못한다 (§7.6 중복 구현 금지).

set search_path = public, extensions;

-- 주야간 파라미터를 받지 않는다: risk_score.components에 야간 변형이 없어
-- 요인 구성은 주야가 동일하고, 점수는 score·score_night를 **둘 다** 돌려주므로
-- 어느 쪽을 쓸지는 화면이 정한다. 결과를 바꾸지 못하는 인자를 받으면
-- 야간 보정이 된 것처럼 읽힌다.
create or replace function public.link_detail(
  p_link_id bigint
)
returns table (
  link_id      bigint,
  name         text,
  highway      text,
  score        numeric,
  score_night  numeric,
  confidence   numeric,
  length_m     numeric,
  cell_ids     text[],
  gu           text,
  dong         text,
  components   jsonb,
  accidents    jsonb,
  school_zones jsonb,
  features     jsonb
)
language sql
stable
security invoker
-- PostGIS가 extensions 스키마에 설치된 프로젝트에서도 동작해야 한다.
set search_path = public, extensions
as $$
  with l as (
    select * from public.road_link where road_link.link_id = p_link_id
  ),
  -- 구간과 겹치는 격자 + 교차 길이. 이 길이가 모든 가중치의 분모다.
  seg as (
    select
      g.cell_id,
      g.gu,
      g.dong,
      st_length(st_intersection(l.geom, g.geom)::geography) as seg_len,
      -- 점수 자체는 road_link에서 그대로 돌려준다. 여기서는 어느 격자를
      -- 근거로 쓸지 고르는 데만 필요하므로 주간 점수 하나로 충분하다.
      s.score as sc_day,
      coalesce(s.confidence, 0) as conf,
      s.components
    from l
    join public.risk_grid g on st_intersects(l.geom, g.geom)
    left join public.risk_score s using (cell_id)
  ),
  -- §9.4 — 저신뢰(0.5 미만)·미산출 격자는 근거에서 뺀다. 평균을 왜곡한다.
  usable as (
    select * from seg where sc_day is not null and conf >= 0.5 and seg_len > 0
  ),
  -- 요인별 교차길이 가중평균. route_risk()의 factor_agg와 같은 산식이다.
  comp as (
    select
      kv.key,
      round(
        sum(kv.value::numeric * u.seg_len::numeric)
        / nullif(sum(u.seg_len::numeric), 0)
      ) as val
    from usable u
    cross join lateral jsonb_each_text(coalesce(u.components, '{}'::jsonb)) kv
    group by kv.key
  ),
  /*
   * 구간 인근 사고다발지역.
   *
   * 반경 300m를 쓰는 이유 — 실측으로 정했다:
   *   점수의 출처는 **500m 격자**다. 격자의 사고 이력이 components.accident를
   *   만든다. 그런데 근거를 20m로 좁게 물으면 정작 그 점수를 만든 사고 지점이
   *   전부 탈락한다. 실제로 남문로44번길(사고 이력 27점, 격자 내 사고다발 5곳)은
   *   가장 가까운 지점이 188m라 20m에서는 **근거 0건**으로 나왔다.
   *   화면이 "사고 이력이 최대 요인"이라 말하면서 근거를 하나도 못 대는 상태다.
   *
   * 그래서 격자 규모에 맞춰 300m로 넓히되, **거리를 반드시 함께 돌려준다.**
   * 거리를 숨기고 넓히면 그게 과장이 된다. 시민이 188m를 보고 스스로 판단해야 한다.
   */
  acc as (
    select jsonb_agg(
             jsonb_build_object(
               'spot_nm',     a.spot_nm,
               'year',        a.year,
               'category',    a.category,
               'occrrnc_cnt', a.occrrnc_cnt,
               'caslt_cnt',   a.caslt_cnt,
               'dth_dnv_cnt', a.dth_dnv_cnt,
               'se_dnv_cnt',  a.se_dnv_cnt,
               'dist_m',      round(st_distance(l.geom::geography, a.geom::geography))
             )
             order by st_distance(l.geom::geography, a.geom::geography)
           ) as items,
           count(*) as n
    from l
    join public.accident_zone a
      on st_dwithin(l.geom::geography, a.geom::geography, 300)
  ),
  -- 어린이보호구역은 Point다. 보호구역 경계가 표준데이터에 없으므로
  -- 통상 지정 범위인 반경 150m 안을 "이 구간에 접한 보호구역"으로 본다.
  sz as (
    select jsonb_agg(
             jsonb_build_object(
               'facility_name', z.facility_name,
               'facility_kind', z.facility_kind,
               'road_width_m',  z.road_width_m,
               'cctv_count',    z.cctv_count,
               'dist_m',        round(st_distance(l.geom::geography, z.geom::geography))
             )
             order by st_distance(l.geom::geography, z.geom::geography)
           ) as items,
           count(*) as n
    from l
    join public.school_zone z
      on st_dwithin(l.geom::geography, z.geom::geography, 150)
  ),
  /*
   * OSM·SRTM 집계.
   *
   * ⚠ **0을 내보내지 않는다** (§9.4). OSM 태그 커버리지가 없는 격자에서
   *   sum()은 0이 되는데, 이 0은 "측정했더니 없었다"가 아니라 **"측정된 적이
   *   없다"**다. 둘을 같은 화면에 같은 모양으로 쓰면 없는 정밀도를 주장하게
   *   된다. 실제로 SN-1314는 도로 7,481m에 보행로·횡단보도·가로등 태그가
   *   전부 0이다 — "횡단보도 0개"라고 적으면 실측 결과처럼 읽힌다.
   *   그래서 전부 nullif로 걷어내고 jsonb_strip_nulls로 키 자체를 없앤다.
   *
   * 보행로는 `보도 미설치 길이`가 아니라 **확보 비율**로 낸다. 점수를 만드는
   * 값이 그쪽(model.mjs의 provision)이기 때문이다. 미설치 길이만 보이면
   * 0m일 때 "문제 없음"으로 읽히지만 실제로는 보행로가 아예 안 잡힌 상태다.
   */
  feat as (
    select jsonb_strip_nulls(jsonb_build_object(
             'sidewalk_provision_ratio',
               nullif(
                 round(
                   (sum(f.road_with_sidewalk_len_m) + sum(f.footway_len_m))::numeric
                   / nullif(sum(f.road_len_m), 0)::numeric,
                   2
                 ),
                 0
               ),
             'mean_slope_pct',
               round(
                 sum(f.mean_slope_pct * u.seg_len::numeric)
                 / nullif(sum(u.seg_len::numeric) filter (where f.mean_slope_pct is not null), 0),
                 1
               ),
             'crossing_count',   nullif(sum(f.crossing_count), 0),
             'signal_count',     nullif(sum(f.crossing_signal_count), 0),
             'lamp_count',       nullif(sum(f.lamp_count), 0),
             'steps_count',      nullif(sum(f.steps_count), 0),
             'accident_spots',   nullif(sum(f.accident_spots), 0)
           )) as items
    from usable u
    join public.grid_feature f using (cell_id)
  )
  select
    l.link_id,
    l.name,
    l.highway,
    l.score,
    l.score_night,
    l.confidence,
    round(st_length(l.geom::geography)::numeric, 1) as length_m,
    l.cell_ids,
    -- 구간이 여러 동에 걸치면 가장 길게 걸친 쪽을 대표로 쓴다.
    (select u.gu   from usable u order by u.seg_len desc limit 1) as gu,
    (select u.dong from usable u order by u.seg_len desc limit 1) as dong,
    coalesce((select jsonb_object_agg(key, val) from comp where val > 0), '{}'::jsonb),
    coalesce((select items from acc where n > 0), '[]'::jsonb),
    coalesce((select items from sz  where n > 0), '[]'::jsonb),
    coalesce((select items from feat), '{}'::jsonb)
  from l;
$$;

comment on function public.link_detail(bigint) is
  '도로구간 하나의 위험 근거를 반환한다. 요인별 기여도(교차길이 가중) + 통과하는 '
  '사고다발지역·어린이보호구역 원천 레코드 + OSM/SRTM 집계.';

grant execute on function public.link_detail(bigint) to anon, authenticated;
