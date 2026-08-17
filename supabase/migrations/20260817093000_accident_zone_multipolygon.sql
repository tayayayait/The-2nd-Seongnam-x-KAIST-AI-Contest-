-- accident_zone.geom을 MultiPolygon으로 넓힌다.
--
-- 이유: KOROAD 사고다발지역 응답의 `geom_json`이 전부 Polygon이 아니다.
-- 성남시 93건 중 2건이 **MultiPolygon**으로 온다(예: 수정구 수진동 탄리사거리).
-- 컬럼이 Polygon으로 고정돼 있으면 적재가 통째로 실패한다:
--   ERROR 22023: Geometry type (MultiPolygon) does not match column type (Polygon)
--
-- Polygon만 받도록 두고 MultiPolygon을 버리는 선택지도 있으나, 버려지는 것이
-- 실제 사고다발 지점이므로 그 격자의 사고 이력이 사라진다. 타입을 넓히고
-- 적재 시 ST_Multi()로 통일한다.

alter table public.accident_zone
  alter column geom type geometry(MultiPolygon, 4326)
  using st_multi(geom);

comment on column public.accident_zone.geom is
  'KOROAD 사고다발지역 폴리곤(반경 100m). 원본이 Polygon/MultiPolygon 둘 다 오므로 ST_Multi로 통일한다.';
