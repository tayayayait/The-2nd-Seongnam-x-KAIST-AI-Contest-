-- 실데이터 기반 위험도 — 원천 데이터 테이블 + 출처 추적
--
-- 배경: 기존 risk_score는 md5(cell_id) 해시로 만든 데모용 더미였다.
-- 시민이 실제로 쓰는 서비스에서 근거 없는 점수는 그 자체로 위해다.
-- "이 격자가 왜 87점인가"에 원천 레코드로 답할 수 있어야 한다.
--
-- accident_zone은 앞선 마이그레이션에 이미 있다. 여기서는 나머지를 만든다.

-- ── 1. 어린이보호구역 ───────────────────────────────────────────────────
-- 공공데이터포털 전국어린이보호구역표준데이터에서 성남시만 적재한다.
-- 좌표 1점이므로 폴리곤이 아니라 Point다. 보호구역 자체의 경계는
-- 표준데이터에 없다 — 도로폭(prtcareaRw)이 그 대리 지표다.
create table if not exists public.school_zone (
  id             bigserial primary key,
  facility_kind  text,                       -- 초등학교 | 유치원 | 어린이집 | 특수학교 | 학원
  facility_name  text not null,
  road_address   text,
  land_address   text,
  gu             text,
  road_width_m   numeric,                    -- 보호구역 도로폭. 좁을수록 보차분리가 어렵다
  has_cctv       boolean not null default false,
  cctv_count     integer not null default 0,
  police_station text,
  reference_date date,
  geom           geometry(Point, 4326) not null,
  created_at     timestamptz not null default now(),
  -- 같은 시설이 재적재로 중복되지 않게 한다. 시설명+주소가 실질 키다.
  unique (facility_name, land_address)
);

create index if not exists school_zone_geom_gix on public.school_zone using gist (geom);

grant select on public.school_zone to anon, authenticated;
grant all on public.school_zone to service_role;
alter table public.school_zone enable row level security;

-- 공개 표준데이터다. 읽기는 전면 허용하고 쓰기는 배치(service_role)만 한다.
create policy "public read school zone" on public.school_zone
  for select to anon, authenticated using (true);

-- ── 2. 격자 피처 ────────────────────────────────────────────────────────
-- OSM 보행 인프라와 SRTM 경사도를 격자 단위로 집계한 값.
-- risk_score.components의 원재료이고, 점수 산식을 바꿔도 재수집 없이
-- 다시 계산할 수 있도록 **집계값을 그대로 보존한다.**
create table if not exists public.grid_feature (
  cell_id                   text primary key
                            references public.risk_grid(cell_id) on delete cascade,

  -- OSM 도로망 (단위 m)
  road_len_m                integer not null default 0,
  road_major_len_m          integer not null default 0,
  road_no_sidewalk_len_m    integer not null default 0,
  road_with_sidewalk_len_m  integer not null default 0,
  road_lit_yes_len_m        integer not null default 0,
  road_lit_no_len_m         integer not null default 0,
  footway_len_m             integer not null default 0,
  sidewalk_len_m            integer not null default 0,
  steps_count               integer not null default 0,
  crossing_count            integer not null default 0,
  crossing_signal_count     integer not null default 0,
  signal_count              integer not null default 0,
  lamp_count                integer not null default 0,

  -- SRTM 표고.
  -- 점수에 쓰는 대표값은 mean이다. max는 격자 귀퉁이에 산자락이 조금만 걸려도
  -- 튀어서(중앙값 19.8%) 도로가 평지인 격자를 급경사로 만든다. 참고용으로만 둔다.
  mean_slope_pct            numeric,          -- 인접 표본(약 200m) 경사의 평균
  max_slope_pct             numeric,          -- 같은 표본의 최댓값 (참고)
  relief_m                  integer,          -- 격자 내 최고-최저 표고차
  mean_elev_m               integer,

  -- 사고 이력 집계 (accident_zone에서 유도. 조회 편의를 위해 비정규화)
  accident_spots            integer not null default 0,
  accident_occrrnc          integer not null default 0,
  accident_caslt            integer not null default 0,
  accident_death            integer not null default 0,
  accident_severe           integer not null default 0,
  accident_recent_year      smallint,

  -- 어린이보호구역 집계
  school_zone_count         integer not null default 0,
  school_zone_min_width_m   numeric,

  osm_fetched_at            timestamptz,
  updated_at                timestamptz not null default now()
);

grant select on public.grid_feature to anon, authenticated;
grant all on public.grid_feature to service_role;
alter table public.grid_feature enable row level security;

create policy "public read grid feature" on public.grid_feature
  for select to anon, authenticated using (true);

-- ── 3. risk_score 출처 추적 ─────────────────────────────────────────────
-- 어떤 원천에서 어떤 가중치로 나온 점수인지 행마다 남긴다.
-- 이게 없으면 모델을 바꿨을 때 과거 점수의 근거를 재구성할 수 없다.
alter table public.risk_score
  add column if not exists sources jsonb not null default '{}'::jsonb;

comment on column public.risk_score.sources is
  '점수 산출에 실제로 사용된 원천과 가중치. 예: {"accident":{"source":"KOROAD","spots":2,"weight":30}}';

-- confidence의 의미를 명문화한다. 이 값은 "모델이 얼마나 확신하는가"가
-- 아니라 **"근거 데이터가 격자를 얼마나 덮는가"**다. 0.5 미만이면
-- 화면에서 `분석 정보 부족`으로 표시된다 (상세서 §9.4).
comment on column public.risk_score.confidence is
  '근거 데이터 커버리지 (0~1). 배점 100 중 실제 근거가 있었던 요인의 배점 합 / 100.';
