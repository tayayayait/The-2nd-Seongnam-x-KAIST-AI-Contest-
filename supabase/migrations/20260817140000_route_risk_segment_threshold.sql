-- route_risk(): risky_segments 임계값 70 → 40 (§2.3 `주의` 등급)
--
-- **왜 고치는가 (2026-08-17 실측)**
--
-- `risky_segments`의 조건이 `sc >= 70`이었다. 그런데 risk_score 전수 확인 결과
--
--   390행(점수 산출 격자) · 최고 65점 · 40점 이상 43개(11%) · 70점 이상 **0개**
--
-- 즉 이 필드는 **어떤 경로에서도 항상 빈 배열**이었다. 임계값이 데이터 분포와
-- 맞지 않았던 것이지 코드가 고장 난 것이 아니라서 오류로도 잡히지 않았고,
-- 지도에 위험 구간이 하나도 안 뜨는 원인이 되었다. 화면 쪽은 그 사이
-- `route-hazards.ts`가 등급 기준으로 다시 구현해 우회했지만, RPC가 계속
-- 빈 배열을 돌려주는 한 `route-provider.ts`의 components 보완 폴백도
-- 영원히 실행되지 않는다.
--
-- 40점은 §2.3의 `주의` 등급 하한이고 `route-hazards.ts`의 `SEGMENT_MIN_GRADE`
-- (등급 3)와 같은 선이다. **표시 기준과 RPC 기준을 같은 값으로 맞춘다** —
-- 어긋나 있으면 "지도에는 떴는데 RPC는 위험이라 안 한다"는 설명 불가능한
-- 상태가 다시 생긴다.
--
-- 나머지 반환 필드(weighted_score·route_components 등)는 20260817100000과 동일하다.

set search_path = public, extensions;

-- ⚠ **`create or replace`로는 적용되지 않는다** (2026-08-17 실적용 시 확인).
--
--   ERROR 42P13: cannot change return type of existing function
--
-- 실 DB에 배포돼 있던 함수는 **7컬럼**이었다:
--   TABLE(weighted_score, max_cell_score, total_length_m, scored_length_m,
--         unknown_length_m, risky_segments, top_factors)
--
-- 즉 `20260817100000_route_risk_extend_components.sql`이 파일로만 존재하고
-- **DB에는 한 번도 적용되지 않았다.** 그래서 `route_components`가 늘 없었고,
-- `route-provider.ts`의 `aggregateRouteComponents()`는 항상 클라이언트 격자
-- 계산 폴백으로만 돌고 있었다 — 오류가 나지 않아 아무도 눈치채지 못했다.
--
-- OUT 파라미터가 만드는 행 타입이 달라지면 Postgres는 교체를 거부하므로
-- 먼저 떨어뜨린다. 아래 create가 같은 요청에서 바로 이어지고, 컬럼 구성은
-- 기존 7개를 그대로 포함한 상위집합(+ route_components)이라 호출부 호환은 유지된다.
drop function if exists public.route_risk(jsonb, boolean);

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
  risky_segments   jsonb,     -- score >= 40(`주의`) 구간 (§5.2 위험 구간 강조)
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
        -- §2.3 `주의`(40점) 이상. route-hazards.ts의 SEGMENT_MIN_GRADE와 같은 선.
        where usable and sc >= 40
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
  '경로 GeoJSON을 격자와 교차시켜 거리 가중 평균 위험도 및 요인별 기여도(route_components)를 계산한다. risky_segments 임계는 §2.3 주의 등급(40점).';

grant execute on function public.route_risk(jsonb, boolean) to anon, authenticated;
