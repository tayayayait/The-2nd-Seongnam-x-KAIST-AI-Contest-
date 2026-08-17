-- ═══════════════════════════════════════════════════════════════════════
--  성남 세이프워크 — Phase 3 통합 마이그레이션
--  Lovable / Supabase SQL 편집기에 **이 파일 전체를 한 번에** 붙여넣어 실행한다.
--
--  포함 내용
--    1) PostGIS + risk_grid.geom + GIST + accident_zone + route_risk() RPC
--    2) citizen_report 확장(접수번호·상태 전이 트리거 포함)
--    3) cctv_analysis + Storage 버킷/정책
--    4) 격자 행정동 교정 (UPDATE 393 + 성남시 밖 DELETE 70)
--
--  ⚠ 4)는 되돌릴 수 없는 삭제를 포함한다. 실행 전 아래 확인 쿼리로
--     현재 상태를 남겨두길 권한다:
--       select gu, count(*) from public.risk_grid group by gu order by 2 desc;
-- ═══════════════════════════════════════════════════════════════════════


-- ───────────────────────────────────────────────────────────────────
-- [1/4] 20260815164904_postgis_geom_and_route_risk.sql
-- ───────────────────────────────────────────────────────────────────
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
    select key, sum((value)::numeric * c.seg_len) as w
    from classified c, jsonb_each_text(coalesce(c.components, '{}'::jsonb))
    where c.usable
    group by key
    having sum((value)::numeric * c.seg_len) > 0
    order by w desc
    limit 4
  )
  select
    round(
      sum(sc * seg_len) filter (where usable)
      / nullif(sum(seg_len) filter (where usable), 0),
      1
    ),
    max(sc) filter (where usable),
    round(coalesce(sum(seg_len), 0), 1),
    round(coalesce(sum(seg_len) filter (where usable), 0), 1),
    round(coalesce(sum(seg_len) filter (where not usable), 0), 1),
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

-- ───────────────────────────────────────────────────────────────────
-- [2/4] 20260815164909_citizen_report_extend.sql
-- ───────────────────────────────────────────────────────────────────
-- 시민 제보 확장 — 상세서 §5.4, §5.5, §9.7, 부록 B
--
-- 추가하는 것:
--   urgency / ai_category / severity / ai_summary  → 화면 ④ 결과 표시
--   report_no                                      → 접수번호 SW-YYYYMMDD-NNNN
--   hazard_type CHECK                              → 영문 키 8종 고정
--   상태 전이 트리거                                → §5.5 표를 DB에서 강제

-- ── 1. 컬럼 추가 ────────────────────────────────────────────────────────
alter table public.citizen_report
  add column if not exists urgency text not null default 'normal',
  add column if not exists ai_category text,
  add column if not exists severity smallint,
  add column if not exists ai_summary text,
  add column if not exists report_no text;

-- 기존 행이 있다면 새 제약을 통과하도록 먼저 정규화한다.
-- (한글 라벨이 들어간 데이터가 있으면 CHECK 추가가 실패한다)
update public.citizen_report
set hazard_type = 'etc'
where hazard_type not in (
  'no_sidewalk','blocked','broken_road','no_light',
  'illegal_parking','no_crosswalk','blind_spot','etc'
);

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'citizen_report_hazard_type_check'
  ) then
    alter table public.citizen_report
      add constraint citizen_report_hazard_type_check
      check (hazard_type in (
        'no_sidewalk','blocked','broken_road','no_light',
        'illegal_parking','no_crosswalk','blind_spot','etc'
      ));
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'citizen_report_urgency_check'
  ) then
    alter table public.citizen_report
      add constraint citizen_report_urgency_check
      check (urgency in ('normal','urgent'));
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'citizen_report_status_check'
  ) then
    alter table public.citizen_report
      add constraint citizen_report_status_check
      check (status in ('received','reviewing','resolved','rejected'));
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'citizen_report_severity_check'
  ) then
    alter table public.citizen_report
      add constraint citizen_report_severity_check
      check (severity is null or severity between 1 and 5);
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'citizen_report_report_no_key'
  ) then
    alter table public.citizen_report
      add constraint citizen_report_report_no_key unique (report_no);
  end if;
end $$;

create index if not exists citizen_report_status_idx on public.citizen_report (status, created_at desc);
create index if not exists citizen_report_cell_idx on public.citizen_report (cell_id);

-- ── 2. 접수번호 발급 (SW-YYYYMMDD-NNNN) ────────────────────────────────
-- 클라이언트에서 만들면 동시 제보 시 중복이 난다. DB에서 원자적으로 발급한다.
create or replace function public.assign_report_no()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  today text := to_char(now() at time zone 'Asia/Seoul', 'YYYYMMDD');
  seq int;
begin
  if new.report_no is not null then
    return new;
  end if;

  -- 동시 제보가 같은 순번을 계산하지 않도록 날짜 단위로 직렬화한다.
  -- unique 제약만 믿으면 두 번째 제보가 그냥 실패해 사용자 입력이 날아간다.
  perform pg_advisory_xact_lock(hashtext('report_no:' || today));

  -- 'SW-YYYYMMDD-NNNN' → 순번은 13번째 문자부터다.
  --  S(1)W(2)-(3) Y(4)Y(5)Y(6)Y(7)M(8)M(9)D(10)D(11) -(12) N(13)N(14)N(15)N(16)
  select coalesce(max(substring(report_no from 13)::int), 0) + 1
  into seq
  from public.citizen_report
  where report_no like 'SW-' || today || '-%';

  new.report_no := 'SW-' || today || '-' || lpad(seq::text, 4, '0');
  return new;
end $$;

drop trigger if exists citizen_report_assign_no on public.citizen_report;
create trigger citizen_report_assign_no
  before insert on public.citizen_report
  for each row execute function public.assign_report_no();

-- ── 3. 상태 전이 강제 (§5.5) ───────────────────────────────────────────
--   received  → reviewing | rejected
--   reviewing → resolved | rejected
--   resolved  → (최종)
--   rejected  → reviewing
-- 반려 시 사유 10자 이상 (§9.7)
create or replace function public.enforce_report_status()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.status = old.status then
    return new;
  end if;

  if not (
    (old.status = 'received'  and new.status in ('reviewing','rejected')) or
    (old.status = 'reviewing' and new.status in ('resolved','rejected')) or
    (old.status = 'rejected'  and new.status = 'reviewing')
  ) then
    raise exception '허용되지 않는 상태 전이입니다: % -> %', old.status, new.status
      using errcode = 'check_violation';
  end if;

  if new.status = 'rejected' and coalesce(char_length(trim(new.admin_note)), 0) < 10 then
    raise exception '반려 사유를 10자 이상 입력해 주세요'
      using errcode = 'check_violation';
  end if;

  return new;
end $$;

drop trigger if exists citizen_report_status_guard on public.citizen_report;
create trigger citizen_report_status_guard
  before update of status on public.citizen_report
  for each row execute function public.enforce_report_status();

-- SECURITY DEFINER 함수는 public 스키마에서 기본적으로 PUBLIC 실행 가능하다.
-- 트리거로만 쓰이므로 직접 호출 권한을 회수한다.
revoke execute on function public.assign_report_no() from anon, authenticated, public;
revoke execute on function public.enforce_report_status() from anon, authenticated, public;

-- ───────────────────────────────────────────────────────────────────
-- [3/4] 20260815164914_cctv_analysis_and_storage.sql
-- ───────────────────────────────────────────────────────────────────
-- CCTV 분석 로그 + Storage 버킷
-- 근거: 구현설계서 §2.4, §4.1 / 상세서 §5.5

-- ── 1. cctv_analysis — Gemini 원본 분석 결과 (관리자 전용) ─────────────
-- 컬럼은 구현설계서 §4.1의 CCTVAnalysis 스키마를 그대로 옮긴 것이다.
create table if not exists public.cctv_analysis (
  id                uuid primary key default gen_random_uuid(),
  cctv_id           text not null,
  cell_id           text references public.risk_grid(cell_id) on delete set null,
  lat               double precision not null,
  lng               double precision not null,
  captured_at       timestamptz,
  is_night          boolean not null default false,

  pedestrian_count  integer,
  vehicle_count     integer,
  has_sidewalk      boolean,
  sidewalk_blocked  boolean,
  lighting_level    smallint check (lighting_level is null or lighting_level between 1 and 5),
  slope_visual      smallint check (slope_visual is null or slope_visual between 1 and 5),
  crosswalk_present boolean,
  visibility_poor   boolean,
  hazard_tags       text[] not null default '{}',

  confidence        numeric not null default 0,
  reasoning         text,
  prompt_version    text not null default 'v1',
  model_version     text not null default 'gemini-3.5-flash',
  raw_json          jsonb,
  analyzed_at       timestamptz not null default now()
);

create index if not exists cctv_analysis_cell_idx on public.cctv_analysis (cell_id);
create index if not exists cctv_analysis_conf_idx on public.cctv_analysis (confidence);
create unique index if not exists cctv_analysis_unique_capture
  on public.cctv_analysis (cctv_id, captured_at);

grant select on public.cctv_analysis to authenticated;
grant all on public.cctv_analysis to service_role;
alter table public.cctv_analysis enable row level security;

-- §5.5 — Gemini reasoning 원문은 관리자만 볼 수 있다.
-- 시민 화면에 모델 서술이 단정적으로 읽히면 안 되기 때문이다 (§1.4·§5.3).
create policy "admin read cctv analysis" on public.cctv_analysis
  for select to authenticated
  using (public.has_role(auth.uid(), 'admin'));

-- ── 2. Storage 버킷 ────────────────────────────────────────────────────
-- reports       : 시민 제보 사진. **블러 처리본만** 올라간다 (§1.4, 구현설계서 §6.1)
-- public-assets : 아이콘·범례 등 공개 정적 파일
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('reports', 'reports', false, 12582912, array['image/jpeg','image/png','image/webp']),
  ('public-assets', 'public-assets', true, null, null)
on conflict (id) do nothing;

-- 경로 규약: reports/{user_id}/{report_id}.jpg
-- storage.foldername(name)[1]이 첫 세그먼트(= user_id)다.

drop policy if exists "reports own insert" on storage.objects;
create policy "reports own insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'reports'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "reports own or admin read" on storage.objects;
create policy "reports own or admin read" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'reports'
    and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or public.has_role(auth.uid(), 'admin')
    )
  );

-- upsert(재업로드)를 하려면 INSERT + SELECT + UPDATE가 모두 필요하다.
-- UPDATE에는 USING과 WITH CHECK를 함께 준다. WITH CHECK가 없으면
-- 다른 사용자 경로로 파일을 옮길 수 있다.
drop policy if exists "reports own update" on storage.objects;
create policy "reports own update" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'reports'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'reports'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "reports own delete" on storage.objects;
create policy "reports own delete" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'reports'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "public assets read" on storage.objects;
create policy "public assets read" on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'public-assets');

-- ───────────────────────────────────────────────────────────────────
-- [4/4] 격자 행정동 교정 (계획서 F5·F16)
--   역지오코딩 전수 조사 결과 시드의 94.6%가 잘못된 행정동이었고,
--   격자 bbox가 서울(서초 43·강남 24·송파 3)까지 걸쳐 있었다.
-- ───────────────────────────────────────────────────────────────────
-- 격자 행정동 재매핑 (계획서 F5)
-- 네이버 Reverse Geocoding 결과로 risk_grid.gu / dong을 실제 행정구역으로 교정하고,
-- 격자 bbox가 서울까지 걸쳐 생긴 성남시 밖 격자를 제거한다.
-- 생성: 2026-08-15T17:03:37.681Z
-- 갱신 393행 (시드와 달랐던 격자 384개) / 삭제 70행 / 판정 실패 17행

BEGIN;
UPDATE public.risk_grid SET gu='분당구', dong='운중동' WHERE cell_id='SN-0000';
UPDATE public.risk_grid SET gu='분당구', dong='운중동' WHERE cell_id='SN-0001';
UPDATE public.risk_grid SET gu='분당구', dong='운중동' WHERE cell_id='SN-0002';
UPDATE public.risk_grid SET gu='분당구', dong='운중동' WHERE cell_id='SN-0003';
UPDATE public.risk_grid SET gu='분당구', dong='판교동' WHERE cell_id='SN-0004';
UPDATE public.risk_grid SET gu='분당구', dong='판교동' WHERE cell_id='SN-0005';
UPDATE public.risk_grid SET gu='분당구', dong='판교동' WHERE cell_id='SN-0006';
UPDATE public.risk_grid SET gu='분당구', dong='판교동' WHERE cell_id='SN-0007';
UPDATE public.risk_grid SET gu='분당구', dong='판교동' WHERE cell_id='SN-0008';
UPDATE public.risk_grid SET gu='분당구', dong='정자1동' WHERE cell_id='SN-0009';
UPDATE public.risk_grid SET gu='분당구', dong='수내1동' WHERE cell_id='SN-0010';
UPDATE public.risk_grid SET gu='분당구', dong='수내1동' WHERE cell_id='SN-0011';
UPDATE public.risk_grid SET gu='분당구', dong='수내2동' WHERE cell_id='SN-0012';
UPDATE public.risk_grid SET gu='분당구', dong='서현1동' WHERE cell_id='SN-0013';
UPDATE public.risk_grid SET gu='분당구', dong='서현1동' WHERE cell_id='SN-0014';
UPDATE public.risk_grid SET gu='분당구', dong='서현2동' WHERE cell_id='SN-0015';
UPDATE public.risk_grid SET gu='분당구', dong='서현2동' WHERE cell_id='SN-0016';
UPDATE public.risk_grid SET gu='분당구', dong='서현1동' WHERE cell_id='SN-0017';
UPDATE public.risk_grid SET gu='분당구', dong='서현1동' WHERE cell_id='SN-0018';
UPDATE public.risk_grid SET gu='분당구', dong='서현1동' WHERE cell_id='SN-0019';
UPDATE public.risk_grid SET gu='분당구', dong='운중동' WHERE cell_id='SN-0100';
UPDATE public.risk_grid SET gu='분당구', dong='운중동' WHERE cell_id='SN-0101';
UPDATE public.risk_grid SET gu='분당구', dong='운중동' WHERE cell_id='SN-0102';
UPDATE public.risk_grid SET gu='분당구', dong='운중동' WHERE cell_id='SN-0103';
UPDATE public.risk_grid SET gu='분당구', dong='운중동' WHERE cell_id='SN-0104';
UPDATE public.risk_grid SET gu='분당구', dong='판교동' WHERE cell_id='SN-0105';
UPDATE public.risk_grid SET gu='분당구', dong='판교동' WHERE cell_id='SN-0106';
UPDATE public.risk_grid SET gu='분당구', dong='판교동' WHERE cell_id='SN-0107';
UPDATE public.risk_grid SET gu='분당구', dong='판교동' WHERE cell_id='SN-0108';
UPDATE public.risk_grid SET gu='분당구', dong='백현동' WHERE cell_id='SN-0109';
UPDATE public.risk_grid SET gu='분당구', dong='정자1동' WHERE cell_id='SN-0110';
UPDATE public.risk_grid SET gu='분당구', dong='수내1동' WHERE cell_id='SN-0111';
UPDATE public.risk_grid SET gu='분당구', dong='서현1동' WHERE cell_id='SN-0112';
UPDATE public.risk_grid SET gu='분당구', dong='서현1동' WHERE cell_id='SN-0113';
UPDATE public.risk_grid SET gu='분당구', dong='서현1동' WHERE cell_id='SN-0114';
UPDATE public.risk_grid SET gu='분당구', dong='서현1동' WHERE cell_id='SN-0115';
UPDATE public.risk_grid SET gu='분당구', dong='서현1동' WHERE cell_id='SN-0116';
UPDATE public.risk_grid SET gu='분당구', dong='서현1동' WHERE cell_id='SN-0117';
UPDATE public.risk_grid SET gu='분당구', dong='서현1동' WHERE cell_id='SN-0118';
UPDATE public.risk_grid SET gu='분당구', dong='서현1동' WHERE cell_id='SN-0119';
UPDATE public.risk_grid SET gu='분당구', dong='서현1동' WHERE cell_id='SN-0120';
UPDATE public.risk_grid SET gu='분당구', dong='서현1동' WHERE cell_id='SN-0121';
UPDATE public.risk_grid SET gu='분당구', dong='운중동' WHERE cell_id='SN-0200';
UPDATE public.risk_grid SET gu='분당구', dong='운중동' WHERE cell_id='SN-0201';
UPDATE public.risk_grid SET gu='분당구', dong='운중동' WHERE cell_id='SN-0202';
UPDATE public.risk_grid SET gu='분당구', dong='운중동' WHERE cell_id='SN-0203';
UPDATE public.risk_grid SET gu='분당구', dong='운중동' WHERE cell_id='SN-0204';
UPDATE public.risk_grid SET gu='분당구', dong='판교동' WHERE cell_id='SN-0205';
UPDATE public.risk_grid SET gu='분당구', dong='판교동' WHERE cell_id='SN-0206';
UPDATE public.risk_grid SET gu='분당구', dong='판교동' WHERE cell_id='SN-0207';
UPDATE public.risk_grid SET gu='분당구', dong='백현동' WHERE cell_id='SN-0208';
UPDATE public.risk_grid SET gu='분당구', dong='백현동' WHERE cell_id='SN-0209';
UPDATE public.risk_grid SET gu='분당구', dong='백현동' WHERE cell_id='SN-0210';
UPDATE public.risk_grid SET gu='분당구', dong='서현1동' WHERE cell_id='SN-0211';
UPDATE public.risk_grid SET gu='분당구', dong='서현1동' WHERE cell_id='SN-0212';
UPDATE public.risk_grid SET gu='분당구', dong='이매1동' WHERE cell_id='SN-0213';
UPDATE public.risk_grid SET gu='분당구', dong='서현1동' WHERE cell_id='SN-0214';
UPDATE public.risk_grid SET gu='분당구', dong='서현1동' WHERE cell_id='SN-0215';
UPDATE public.risk_grid SET gu='분당구', dong='서현1동' WHERE cell_id='SN-0216';
UPDATE public.risk_grid SET gu='분당구', dong='서현1동' WHERE cell_id='SN-0217';
UPDATE public.risk_grid SET gu='분당구', dong='서현1동' WHERE cell_id='SN-0218';
UPDATE public.risk_grid SET gu='분당구', dong='서현1동' WHERE cell_id='SN-0219';
UPDATE public.risk_grid SET gu='분당구', dong='서현1동' WHERE cell_id='SN-0220';
UPDATE public.risk_grid SET gu='분당구', dong='서현1동' WHERE cell_id='SN-0221';
UPDATE public.risk_grid SET gu='분당구', dong='서현1동' WHERE cell_id='SN-0222';
UPDATE public.risk_grid SET gu='분당구', dong='운중동' WHERE cell_id='SN-0300';
UPDATE public.risk_grid SET gu='분당구', dong='운중동' WHERE cell_id='SN-0301';
UPDATE public.risk_grid SET gu='분당구', dong='운중동' WHERE cell_id='SN-0302';
UPDATE public.risk_grid SET gu='분당구', dong='운중동' WHERE cell_id='SN-0303';
UPDATE public.risk_grid SET gu='분당구', dong='운중동' WHERE cell_id='SN-0304';
UPDATE public.risk_grid SET gu='분당구', dong='판교동' WHERE cell_id='SN-0305';
UPDATE public.risk_grid SET gu='분당구', dong='판교동' WHERE cell_id='SN-0306';
UPDATE public.risk_grid SET gu='분당구', dong='판교동' WHERE cell_id='SN-0307';
UPDATE public.risk_grid SET gu='분당구', dong='백현동' WHERE cell_id='SN-0308';
UPDATE public.risk_grid SET gu='분당구', dong='백현동' WHERE cell_id='SN-0309';
UPDATE public.risk_grid SET gu='분당구', dong='백현동' WHERE cell_id='SN-0310';
UPDATE public.risk_grid SET gu='분당구', dong='백현동' WHERE cell_id='SN-0311';
UPDATE public.risk_grid SET gu='분당구', dong='이매1동' WHERE cell_id='SN-0312';
UPDATE public.risk_grid SET gu='분당구', dong='이매1동' WHERE cell_id='SN-0313';
UPDATE public.risk_grid SET gu='분당구', dong='이매1동' WHERE cell_id='SN-0314';
UPDATE public.risk_grid SET gu='분당구', dong='이매1동' WHERE cell_id='SN-0315';
UPDATE public.risk_grid SET gu='분당구', dong='이매1동' WHERE cell_id='SN-0316';
UPDATE public.risk_grid SET gu='분당구', dong='서현1동' WHERE cell_id='SN-0317';
UPDATE public.risk_grid SET gu='분당구', dong='서현1동' WHERE cell_id='SN-0318';
UPDATE public.risk_grid SET gu='분당구', dong='서현1동' WHERE cell_id='SN-0319';
UPDATE public.risk_grid SET gu='분당구', dong='서현1동' WHERE cell_id='SN-0320';
UPDATE public.risk_grid SET gu='분당구', dong='서현1동' WHERE cell_id='SN-0321';
UPDATE public.risk_grid SET gu='분당구', dong='운중동' WHERE cell_id='SN-0400';
UPDATE public.risk_grid SET gu='분당구', dong='운중동' WHERE cell_id='SN-0401';
UPDATE public.risk_grid SET gu='분당구', dong='운중동' WHERE cell_id='SN-0402';
UPDATE public.risk_grid SET gu='분당구', dong='운중동' WHERE cell_id='SN-0403';
UPDATE public.risk_grid SET gu='분당구', dong='운중동' WHERE cell_id='SN-0404';
UPDATE public.risk_grid SET gu='분당구', dong='판교동' WHERE cell_id='SN-0405';
UPDATE public.risk_grid SET gu='분당구', dong='판교동' WHERE cell_id='SN-0406';
UPDATE public.risk_grid SET gu='분당구', dong='판교동' WHERE cell_id='SN-0407';
UPDATE public.risk_grid SET gu='분당구', dong='삼평동' WHERE cell_id='SN-0408';
UPDATE public.risk_grid SET gu='분당구', dong='삼평동' WHERE cell_id='SN-0409';
UPDATE public.risk_grid SET gu='분당구', dong='삼평동' WHERE cell_id='SN-0410';
UPDATE public.risk_grid SET gu='분당구', dong='삼평동' WHERE cell_id='SN-0411';
UPDATE public.risk_grid SET gu='분당구', dong='이매2동' WHERE cell_id='SN-0412';
UPDATE public.risk_grid SET gu='분당구', dong='이매1동' WHERE cell_id='SN-0413';
UPDATE public.risk_grid SET gu='분당구', dong='이매1동' WHERE cell_id='SN-0414';
UPDATE public.risk_grid SET gu='분당구', dong='이매1동' WHERE cell_id='SN-0415';
UPDATE public.risk_grid SET gu='분당구', dong='이매1동' WHERE cell_id='SN-0416';
UPDATE public.risk_grid SET gu='분당구', dong='야탑3동' WHERE cell_id='SN-0417';
UPDATE public.risk_grid SET gu='분당구', dong='야탑3동' WHERE cell_id='SN-0418';
UPDATE public.risk_grid SET gu='분당구', dong='야탑3동' WHERE cell_id='SN-0419';
UPDATE public.risk_grid SET gu='분당구', dong='야탑3동' WHERE cell_id='SN-0420';
UPDATE public.risk_grid SET gu='분당구', dong='야탑3동' WHERE cell_id='SN-0421';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0500';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0501';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0502';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0503';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0504';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0505';
UPDATE public.risk_grid SET gu='분당구', dong='판교동' WHERE cell_id='SN-0506';
UPDATE public.risk_grid SET gu='분당구', dong='삼평동' WHERE cell_id='SN-0507';
UPDATE public.risk_grid SET gu='분당구', dong='삼평동' WHERE cell_id='SN-0508';
UPDATE public.risk_grid SET gu='분당구', dong='삼평동' WHERE cell_id='SN-0509';
UPDATE public.risk_grid SET gu='분당구', dong='삼평동' WHERE cell_id='SN-0510';
UPDATE public.risk_grid SET gu='분당구', dong='삼평동' WHERE cell_id='SN-0511';
UPDATE public.risk_grid SET gu='분당구', dong='이매2동' WHERE cell_id='SN-0512';
UPDATE public.risk_grid SET gu='분당구', dong='이매1동' WHERE cell_id='SN-0513';
UPDATE public.risk_grid SET gu='분당구', dong='야탑3동' WHERE cell_id='SN-0514';
UPDATE public.risk_grid SET gu='분당구', dong='이매1동' WHERE cell_id='SN-0515';
UPDATE public.risk_grid SET gu='분당구', dong='야탑3동' WHERE cell_id='SN-0516';
UPDATE public.risk_grid SET gu='분당구', dong='야탑3동' WHERE cell_id='SN-0517';
UPDATE public.risk_grid SET gu='분당구', dong='야탑3동' WHERE cell_id='SN-0518';
UPDATE public.risk_grid SET gu='분당구', dong='야탑3동' WHERE cell_id='SN-0519';
UPDATE public.risk_grid SET gu='분당구', dong='야탑3동' WHERE cell_id='SN-0520';
UPDATE public.risk_grid SET gu='분당구', dong='야탑3동' WHERE cell_id='SN-0521';
UPDATE public.risk_grid SET gu='분당구', dong='야탑3동' WHERE cell_id='SN-0522';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0600';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0601';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0602';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0603';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0604';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0605';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0606';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0607';
UPDATE public.risk_grid SET gu='분당구', dong='삼평동' WHERE cell_id='SN-0608';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0609';
UPDATE public.risk_grid SET gu='분당구', dong='삼평동' WHERE cell_id='SN-0610';
UPDATE public.risk_grid SET gu='분당구', dong='삼평동' WHERE cell_id='SN-0611';
UPDATE public.risk_grid SET gu='분당구', dong='야탑2동' WHERE cell_id='SN-0612';
UPDATE public.risk_grid SET gu='분당구', dong='야탑2동' WHERE cell_id='SN-0613';
UPDATE public.risk_grid SET gu='분당구', dong='야탑2동' WHERE cell_id='SN-0614';
UPDATE public.risk_grid SET gu='분당구', dong='야탑3동' WHERE cell_id='SN-0615';
UPDATE public.risk_grid SET gu='분당구', dong='야탑3동' WHERE cell_id='SN-0616';
UPDATE public.risk_grid SET gu='분당구', dong='야탑3동' WHERE cell_id='SN-0617';
UPDATE public.risk_grid SET gu='분당구', dong='야탑3동' WHERE cell_id='SN-0618';
UPDATE public.risk_grid SET gu='분당구', dong='야탑3동' WHERE cell_id='SN-0619';
UPDATE public.risk_grid SET gu='분당구', dong='야탑3동' WHERE cell_id='SN-0620';
UPDATE public.risk_grid SET gu='중원구', dong='도촌동' WHERE cell_id='SN-0621';
UPDATE public.risk_grid SET gu='중원구', dong='도촌동' WHERE cell_id='SN-0622';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0700';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0701';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0702';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0703';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0704';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0705';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0706';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0707';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0708';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0709';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0710';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0711';
UPDATE public.risk_grid SET gu='분당구', dong='야탑1동' WHERE cell_id='SN-0712';
UPDATE public.risk_grid SET gu='분당구', dong='야탑1동' WHERE cell_id='SN-0713';
UPDATE public.risk_grid SET gu='분당구', dong='야탑1동' WHERE cell_id='SN-0714';
UPDATE public.risk_grid SET gu='분당구', dong='야탑3동' WHERE cell_id='SN-0715';
UPDATE public.risk_grid SET gu='분당구', dong='야탑3동' WHERE cell_id='SN-0716';
UPDATE public.risk_grid SET gu='중원구', dong='도촌동' WHERE cell_id='SN-0717';
UPDATE public.risk_grid SET gu='중원구', dong='도촌동' WHERE cell_id='SN-0718';
UPDATE public.risk_grid SET gu='중원구', dong='도촌동' WHERE cell_id='SN-0719';
UPDATE public.risk_grid SET gu='중원구', dong='도촌동' WHERE cell_id='SN-0720';
UPDATE public.risk_grid SET gu='중원구', dong='도촌동' WHERE cell_id='SN-0721';
UPDATE public.risk_grid SET gu='중원구', dong='도촌동' WHERE cell_id='SN-0722';
UPDATE public.risk_grid SET gu='중원구', dong='도촌동' WHERE cell_id='SN-0723';
UPDATE public.risk_grid SET gu='수정구', dong='고등동' WHERE cell_id='SN-0800';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0801';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0802';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0803';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0804';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0805';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0806';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0807';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0808';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0809';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0810';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0811';
UPDATE public.risk_grid SET gu='중원구', dong='도촌동' WHERE cell_id='SN-0812';
UPDATE public.risk_grid SET gu='중원구', dong='도촌동' WHERE cell_id='SN-0813';
UPDATE public.risk_grid SET gu='중원구', dong='도촌동' WHERE cell_id='SN-0814';
UPDATE public.risk_grid SET gu='중원구', dong='도촌동' WHERE cell_id='SN-0815';
UPDATE public.risk_grid SET gu='중원구', dong='도촌동' WHERE cell_id='SN-0816';
UPDATE public.risk_grid SET gu='중원구', dong='도촌동' WHERE cell_id='SN-0817';
UPDATE public.risk_grid SET gu='중원구', dong='도촌동' WHERE cell_id='SN-0818';
UPDATE public.risk_grid SET gu='중원구', dong='도촌동' WHERE cell_id='SN-0819';
UPDATE public.risk_grid SET gu='중원구', dong='도촌동' WHERE cell_id='SN-0820';
UPDATE public.risk_grid SET gu='중원구', dong='도촌동' WHERE cell_id='SN-0821';
UPDATE public.risk_grid SET gu='중원구', dong='도촌동' WHERE cell_id='SN-0822';
UPDATE public.risk_grid SET gu='중원구', dong='도촌동' WHERE cell_id='SN-0823';
UPDATE public.risk_grid SET gu='수정구', dong='고등동' WHERE cell_id='SN-0900';
UPDATE public.risk_grid SET gu='수정구', dong='고등동' WHERE cell_id='SN-0901';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0902';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0903';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0904';
UPDATE public.risk_grid SET gu='수정구', dong='고등동' WHERE cell_id='SN-0905';
UPDATE public.risk_grid SET gu='수정구', dong='고등동' WHERE cell_id='SN-0906';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0907';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0908';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0909';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-0910';
UPDATE public.risk_grid SET gu='중원구', dong='도촌동' WHERE cell_id='SN-0911';
UPDATE public.risk_grid SET gu='중원구', dong='도촌동' WHERE cell_id='SN-0912';
UPDATE public.risk_grid SET gu='중원구', dong='도촌동' WHERE cell_id='SN-0913';
UPDATE public.risk_grid SET gu='중원구', dong='도촌동' WHERE cell_id='SN-0914';
UPDATE public.risk_grid SET gu='중원구', dong='도촌동' WHERE cell_id='SN-0915';
UPDATE public.risk_grid SET gu='중원구', dong='도촌동' WHERE cell_id='SN-0916';
UPDATE public.risk_grid SET gu='중원구', dong='하대원동' WHERE cell_id='SN-0917';
UPDATE public.risk_grid SET gu='중원구', dong='도촌동' WHERE cell_id='SN-0918';
UPDATE public.risk_grid SET gu='중원구', dong='도촌동' WHERE cell_id='SN-0919';
UPDATE public.risk_grid SET gu='중원구', dong='도촌동' WHERE cell_id='SN-0920';
UPDATE public.risk_grid SET gu='중원구', dong='도촌동' WHERE cell_id='SN-0921';
UPDATE public.risk_grid SET gu='중원구', dong='도촌동' WHERE cell_id='SN-0922';
UPDATE public.risk_grid SET gu='중원구', dong='도촌동' WHERE cell_id='SN-0923';
UPDATE public.risk_grid SET gu='수정구', dong='고등동' WHERE cell_id='SN-1000';
UPDATE public.risk_grid SET gu='수정구', dong='고등동' WHERE cell_id='SN-1001';
UPDATE public.risk_grid SET gu='수정구', dong='고등동' WHERE cell_id='SN-1002';
UPDATE public.risk_grid SET gu='수정구', dong='고등동' WHERE cell_id='SN-1003';
UPDATE public.risk_grid SET gu='수정구', dong='고등동' WHERE cell_id='SN-1004';
UPDATE public.risk_grid SET gu='수정구', dong='고등동' WHERE cell_id='SN-1005';
UPDATE public.risk_grid SET gu='수정구', dong='고등동' WHERE cell_id='SN-1006';
UPDATE public.risk_grid SET gu='수정구', dong='고등동' WHERE cell_id='SN-1007';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-1008';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-1009';
UPDATE public.risk_grid SET gu='수정구', dong='시흥동' WHERE cell_id='SN-1010';
UPDATE public.risk_grid SET gu='수정구', dong='고등동' WHERE cell_id='SN-1011';
UPDATE public.risk_grid SET gu='중원구', dong='성남동' WHERE cell_id='SN-1012';
UPDATE public.risk_grid SET gu='중원구', dong='성남동' WHERE cell_id='SN-1013';
UPDATE public.risk_grid SET gu='중원구', dong='하대원동' WHERE cell_id='SN-1014';
UPDATE public.risk_grid SET gu='중원구', dong='하대원동' WHERE cell_id='SN-1015';
UPDATE public.risk_grid SET gu='중원구', dong='하대원동' WHERE cell_id='SN-1016';
UPDATE public.risk_grid SET gu='중원구', dong='하대원동' WHERE cell_id='SN-1017';
UPDATE public.risk_grid SET gu='중원구', dong='하대원동' WHERE cell_id='SN-1018';
UPDATE public.risk_grid SET gu='중원구', dong='하대원동' WHERE cell_id='SN-1019';
UPDATE public.risk_grid SET gu='중원구', dong='도촌동' WHERE cell_id='SN-1020';
UPDATE public.risk_grid SET gu='중원구', dong='상대원1동' WHERE cell_id='SN-1021';
UPDATE public.risk_grid SET gu='중원구', dong='상대원1동' WHERE cell_id='SN-1022';
UPDATE public.risk_grid SET gu='중원구', dong='상대원1동' WHERE cell_id='SN-1023';
UPDATE public.risk_grid SET gu='수정구', dong='고등동' WHERE cell_id='SN-1102';
UPDATE public.risk_grid SET gu='수정구', dong='고등동' WHERE cell_id='SN-1103';
UPDATE public.risk_grid SET gu='수정구', dong='고등동' WHERE cell_id='SN-1104';
UPDATE public.risk_grid SET gu='수정구', dong='고등동' WHERE cell_id='SN-1105';
UPDATE public.risk_grid SET gu='수정구', dong='고등동' WHERE cell_id='SN-1106';
UPDATE public.risk_grid SET gu='수정구', dong='고등동' WHERE cell_id='SN-1107';
UPDATE public.risk_grid SET gu='수정구', dong='고등동' WHERE cell_id='SN-1108';
UPDATE public.risk_grid SET gu='수정구', dong='고등동' WHERE cell_id='SN-1109';
UPDATE public.risk_grid SET gu='수정구', dong='고등동' WHERE cell_id='SN-1110';
UPDATE public.risk_grid SET gu='수정구', dong='고등동' WHERE cell_id='SN-1111';
UPDATE public.risk_grid SET gu='중원구', dong='성남동' WHERE cell_id='SN-1112';
UPDATE public.risk_grid SET gu='중원구', dong='성남동' WHERE cell_id='SN-1113';
UPDATE public.risk_grid SET gu='중원구', dong='성남동' WHERE cell_id='SN-1114';
UPDATE public.risk_grid SET gu='중원구', dong='성남동' WHERE cell_id='SN-1115';
UPDATE public.risk_grid SET gu='중원구', dong='성남동' WHERE cell_id='SN-1116';
UPDATE public.risk_grid SET gu='중원구', dong='하대원동' WHERE cell_id='SN-1117';
UPDATE public.risk_grid SET gu='중원구', dong='하대원동' WHERE cell_id='SN-1118';
UPDATE public.risk_grid SET gu='중원구', dong='하대원동' WHERE cell_id='SN-1119';
UPDATE public.risk_grid SET gu='중원구', dong='상대원1동' WHERE cell_id='SN-1120';
UPDATE public.risk_grid SET gu='중원구', dong='상대원1동' WHERE cell_id='SN-1121';
UPDATE public.risk_grid SET gu='중원구', dong='상대원1동' WHERE cell_id='SN-1122';
UPDATE public.risk_grid SET gu='중원구', dong='상대원1동' WHERE cell_id='SN-1123';
UPDATE public.risk_grid SET gu='수정구', dong='고등동' WHERE cell_id='SN-1203';
UPDATE public.risk_grid SET gu='수정구', dong='고등동' WHERE cell_id='SN-1204';
UPDATE public.risk_grid SET gu='수정구', dong='고등동' WHERE cell_id='SN-1205';
UPDATE public.risk_grid SET gu='수정구', dong='고등동' WHERE cell_id='SN-1206';
UPDATE public.risk_grid SET gu='수정구', dong='고등동' WHERE cell_id='SN-1207';
UPDATE public.risk_grid SET gu='수정구', dong='고등동' WHERE cell_id='SN-1208';
UPDATE public.risk_grid SET gu='수정구', dong='고등동' WHERE cell_id='SN-1209';
UPDATE public.risk_grid SET gu='수정구', dong='고등동' WHERE cell_id='SN-1210';
UPDATE public.risk_grid SET gu='수정구', dong='고등동' WHERE cell_id='SN-1211';
UPDATE public.risk_grid SET gu='수정구', dong='수진2동' WHERE cell_id='SN-1212';
UPDATE public.risk_grid SET gu='수정구', dong='수진2동' WHERE cell_id='SN-1213';
UPDATE public.risk_grid SET gu='수정구', dong='수진2동' WHERE cell_id='SN-1214';
UPDATE public.risk_grid SET gu='수정구', dong='수진1동' WHERE cell_id='SN-1215';
UPDATE public.risk_grid SET gu='중원구', dong='성남동' WHERE cell_id='SN-1216';
UPDATE public.risk_grid SET gu='중원구', dong='중앙동' WHERE cell_id='SN-1217';
UPDATE public.risk_grid SET gu='중원구', dong='중앙동' WHERE cell_id='SN-1218';
UPDATE public.risk_grid SET gu='중원구', dong='상대원2동' WHERE cell_id='SN-1219';
UPDATE public.risk_grid SET gu='중원구', dong='상대원3동' WHERE cell_id='SN-1220';
UPDATE public.risk_grid SET gu='중원구', dong='상대원1동' WHERE cell_id='SN-1221';
UPDATE public.risk_grid SET gu='중원구', dong='상대원1동' WHERE cell_id='SN-1222';
UPDATE public.risk_grid SET gu='중원구', dong='상대원1동' WHERE cell_id='SN-1223';
UPDATE public.risk_grid SET gu='수정구', dong='고등동' WHERE cell_id='SN-1305';
UPDATE public.risk_grid SET gu='수정구', dong='신촌동' WHERE cell_id='SN-1306';
UPDATE public.risk_grid SET gu='수정구', dong='신촌동' WHERE cell_id='SN-1307';
UPDATE public.risk_grid SET gu='수정구', dong='신촌동' WHERE cell_id='SN-1308';
UPDATE public.risk_grid SET gu='수정구', dong='신촌동' WHERE cell_id='SN-1309';
UPDATE public.risk_grid SET gu='수정구', dong='신촌동' WHERE cell_id='SN-1310';
UPDATE public.risk_grid SET gu='수정구', dong='신촌동' WHERE cell_id='SN-1311';
UPDATE public.risk_grid SET gu='수정구', dong='태평1동' WHERE cell_id='SN-1312';
UPDATE public.risk_grid SET gu='수정구', dong='태평1동' WHERE cell_id='SN-1313';
UPDATE public.risk_grid SET gu='수정구', dong='태평3동' WHERE cell_id='SN-1314';
UPDATE public.risk_grid SET gu='수정구', dong='신흥1동' WHERE cell_id='SN-1315';
UPDATE public.risk_grid SET gu='수정구', dong='신흥1동' WHERE cell_id='SN-1316';
UPDATE public.risk_grid SET gu='수정구', dong='신흥3동' WHERE cell_id='SN-1317';
UPDATE public.risk_grid SET gu='중원구', dong='중앙동' WHERE cell_id='SN-1318';
UPDATE public.risk_grid SET gu='중원구', dong='중앙동' WHERE cell_id='SN-1319';
UPDATE public.risk_grid SET gu='중원구', dong='금광1동' WHERE cell_id='SN-1320';
UPDATE public.risk_grid SET gu='중원구', dong='상대원3동' WHERE cell_id='SN-1321';
UPDATE public.risk_grid SET gu='중원구', dong='상대원1동' WHERE cell_id='SN-1322';
UPDATE public.risk_grid SET gu='중원구', dong='상대원1동' WHERE cell_id='SN-1323';
UPDATE public.risk_grid SET gu='수정구', dong='신촌동' WHERE cell_id='SN-1406';
UPDATE public.risk_grid SET gu='수정구', dong='신촌동' WHERE cell_id='SN-1407';
UPDATE public.risk_grid SET gu='수정구', dong='신촌동' WHERE cell_id='SN-1408';
UPDATE public.risk_grid SET gu='수정구', dong='신촌동' WHERE cell_id='SN-1409';
UPDATE public.risk_grid SET gu='수정구', dong='신촌동' WHERE cell_id='SN-1410';
UPDATE public.risk_grid SET gu='수정구', dong='신촌동' WHERE cell_id='SN-1411';
UPDATE public.risk_grid SET gu='수정구', dong='태평1동' WHERE cell_id='SN-1412';
UPDATE public.risk_grid SET gu='수정구', dong='태평1동' WHERE cell_id='SN-1413';
UPDATE public.risk_grid SET gu='수정구', dong='태평3동' WHERE cell_id='SN-1414';
UPDATE public.risk_grid SET gu='수정구', dong='태평2동' WHERE cell_id='SN-1415';
UPDATE public.risk_grid SET gu='수정구', dong='태평4동' WHERE cell_id='SN-1416';
UPDATE public.risk_grid SET gu='수정구', dong='신흥2동' WHERE cell_id='SN-1417';
UPDATE public.risk_grid SET gu='수정구', dong='신흥2동' WHERE cell_id='SN-1418';
UPDATE public.risk_grid SET gu='수정구', dong='단대동' WHERE cell_id='SN-1419';
UPDATE public.risk_grid SET gu='중원구', dong='금광2동' WHERE cell_id='SN-1420';
UPDATE public.risk_grid SET gu='중원구', dong='금광2동' WHERE cell_id='SN-1421';
UPDATE public.risk_grid SET gu='중원구', dong='금광1동' WHERE cell_id='SN-1422';
UPDATE public.risk_grid SET gu='중원구', dong='상대원1동' WHERE cell_id='SN-1423';
UPDATE public.risk_grid SET gu='수정구', dong='신촌동' WHERE cell_id='SN-1506';
UPDATE public.risk_grid SET gu='수정구', dong='신촌동' WHERE cell_id='SN-1507';
UPDATE public.risk_grid SET gu='수정구', dong='신촌동' WHERE cell_id='SN-1508';
UPDATE public.risk_grid SET gu='수정구', dong='신촌동' WHERE cell_id='SN-1509';
UPDATE public.risk_grid SET gu='수정구', dong='신촌동' WHERE cell_id='SN-1510';
UPDATE public.risk_grid SET gu='수정구', dong='신촌동' WHERE cell_id='SN-1511';
UPDATE public.risk_grid SET gu='수정구', dong='태평1동' WHERE cell_id='SN-1512';
UPDATE public.risk_grid SET gu='수정구', dong='복정동' WHERE cell_id='SN-1513';
UPDATE public.risk_grid SET gu='수정구', dong='복정동' WHERE cell_id='SN-1514';
UPDATE public.risk_grid SET gu='수정구', dong='태평4동' WHERE cell_id='SN-1515';
UPDATE public.risk_grid SET gu='수정구', dong='신흥2동' WHERE cell_id='SN-1516';
UPDATE public.risk_grid SET gu='수정구', dong='신흥2동' WHERE cell_id='SN-1517';
UPDATE public.risk_grid SET gu='수정구', dong='산성동' WHERE cell_id='SN-1518';
UPDATE public.risk_grid SET gu='수정구', dong='단대동' WHERE cell_id='SN-1519';
UPDATE public.risk_grid SET gu='중원구', dong='은행1동' WHERE cell_id='SN-1520';
UPDATE public.risk_grid SET gu='중원구', dong='은행1동' WHERE cell_id='SN-1521';
UPDATE public.risk_grid SET gu='중원구', dong='금광2동' WHERE cell_id='SN-1522';
UPDATE public.risk_grid SET gu='중원구', dong='금광2동' WHERE cell_id='SN-1523';
UPDATE public.risk_grid SET gu='수정구', dong='신촌동' WHERE cell_id='SN-1608';
UPDATE public.risk_grid SET gu='수정구', dong='신촌동' WHERE cell_id='SN-1609';
UPDATE public.risk_grid SET gu='수정구', dong='신촌동' WHERE cell_id='SN-1610';
UPDATE public.risk_grid SET gu='수정구', dong='복정동' WHERE cell_id='SN-1611';
UPDATE public.risk_grid SET gu='수정구', dong='복정동' WHERE cell_id='SN-1612';
UPDATE public.risk_grid SET gu='수정구', dong='복정동' WHERE cell_id='SN-1613';
UPDATE public.risk_grid SET gu='수정구', dong='복정동' WHERE cell_id='SN-1614';
UPDATE public.risk_grid SET gu='수정구', dong='복정동' WHERE cell_id='SN-1615';
UPDATE public.risk_grid SET gu='수정구', dong='복정동' WHERE cell_id='SN-1616';
UPDATE public.risk_grid SET gu='수정구', dong='복정동' WHERE cell_id='SN-1617';
UPDATE public.risk_grid SET gu='수정구', dong='산성동' WHERE cell_id='SN-1618';
UPDATE public.risk_grid SET gu='수정구', dong='단대동' WHERE cell_id='SN-1619';
UPDATE public.risk_grid SET gu='수정구', dong='양지동' WHERE cell_id='SN-1620';
UPDATE public.risk_grid SET gu='중원구', dong='은행2동' WHERE cell_id='SN-1621';
UPDATE public.risk_grid SET gu='중원구', dong='은행2동' WHERE cell_id='SN-1622';
UPDATE public.risk_grid SET gu='중원구', dong='은행2동' WHERE cell_id='SN-1623';
UPDATE public.risk_grid SET gu='수정구', dong='복정동' WHERE cell_id='SN-1712';
UPDATE public.risk_grid SET gu='수정구', dong='복정동' WHERE cell_id='SN-1713';
UPDATE public.risk_grid SET gu='수정구', dong='복정동' WHERE cell_id='SN-1714';
UPDATE public.risk_grid SET gu='수정구', dong='복정동' WHERE cell_id='SN-1715';
UPDATE public.risk_grid SET gu='수정구', dong='위례동' WHERE cell_id='SN-1716';
UPDATE public.risk_grid SET gu='수정구', dong='위례동' WHERE cell_id='SN-1717';
UPDATE public.risk_grid SET gu='수정구', dong='산성동' WHERE cell_id='SN-1718';
UPDATE public.risk_grid SET gu='수정구', dong='단대동' WHERE cell_id='SN-1719';
UPDATE public.risk_grid SET gu='수정구', dong='양지동' WHERE cell_id='SN-1720';
UPDATE public.risk_grid SET gu='수정구', dong='양지동' WHERE cell_id='SN-1721';
UPDATE public.risk_grid SET gu='중원구', dong='은행2동' WHERE cell_id='SN-1722';
UPDATE public.risk_grid SET gu='중원구', dong='은행2동' WHERE cell_id='SN-1723';
UPDATE public.risk_grid SET gu='수정구', dong='복정동' WHERE cell_id='SN-1813';
UPDATE public.risk_grid SET gu='수정구', dong='위례동' WHERE cell_id='SN-1814';
UPDATE public.risk_grid SET gu='수정구', dong='위례동' WHERE cell_id='SN-1815';
UPDATE public.risk_grid SET gu='수정구', dong='위례동' WHERE cell_id='SN-1816';
UPDATE public.risk_grid SET gu='수정구', dong='위례동' WHERE cell_id='SN-1817';
UPDATE public.risk_grid SET gu='수정구', dong='위례동' WHERE cell_id='SN-1818';
UPDATE public.risk_grid SET gu='수정구', dong='위례동' WHERE cell_id='SN-1819';
UPDATE public.risk_grid SET gu='수정구', dong='위례동' WHERE cell_id='SN-1820';
UPDATE public.risk_grid SET gu='수정구', dong='양지동' WHERE cell_id='SN-1821';
UPDATE public.risk_grid SET gu='수정구', dong='양지동' WHERE cell_id='SN-1822';
UPDATE public.risk_grid SET gu='중원구', dong='은행2동' WHERE cell_id='SN-1823';
UPDATE public.risk_grid SET gu='수정구', dong='위례동' WHERE cell_id='SN-1915';
UPDATE public.risk_grid SET gu='수정구', dong='위례동' WHERE cell_id='SN-1916';
UPDATE public.risk_grid SET gu='수정구', dong='위례동' WHERE cell_id='SN-1917';
UPDATE public.risk_grid SET gu='수정구', dong='위례동' WHERE cell_id='SN-1918';
UPDATE public.risk_grid SET gu='중원구', dong='은행2동' WHERE cell_id='SN-1923';

-- 성남시 밖 격자 삭제. risk_score는 ON DELETE CASCADE로 함께 지워진다.
DELETE FROM public.risk_grid WHERE cell_id IN ('SN-1100', 'SN-1101', 'SN-1200', 'SN-1201', 'SN-1202', 'SN-1300', 'SN-1301', 'SN-1302', 'SN-1303', 'SN-1304', 'SN-1400', 'SN-1401', 'SN-1402', 'SN-1403', 'SN-1404', 'SN-1405', 'SN-1500', 'SN-1501', 'SN-1502', 'SN-1503', 'SN-1504', 'SN-1505', 'SN-1600', 'SN-1601', 'SN-1602', 'SN-1603', 'SN-1604', 'SN-1605', 'SN-1606', 'SN-1607', 'SN-1700', 'SN-1701', 'SN-1702', 'SN-1703', 'SN-1704', 'SN-1705', 'SN-1706', 'SN-1707', 'SN-1708', 'SN-1709', 'SN-1710', 'SN-1711', 'SN-1800', 'SN-1801', 'SN-1802', 'SN-1803', 'SN-1804', 'SN-1805', 'SN-1806', 'SN-1807', 'SN-1808', 'SN-1809', 'SN-1810', 'SN-1811', 'SN-1812', 'SN-1900', 'SN-1901', 'SN-1902', 'SN-1903', 'SN-1904', 'SN-1905', 'SN-1906', 'SN-1907', 'SN-1908', 'SN-1909', 'SN-1910', 'SN-1911', 'SN-1912', 'SN-1913', 'SN-1914');
COMMIT;

-- ───────────────────────────────────────────────────────────────────
-- [5] 20260817120000_route_history.sql — 경로 탐색 이력 저장
-- ───────────────────────────────────────────────────────────────────
create table if not exists public.route_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  origin_label text not null,
  origin_lat double precision not null,
  origin_lng double precision not null,
  dest_label text not null,
  dest_lat double precision not null,
  dest_lng double precision not null,
  is_night boolean not null default false,
  avoid_cell_id text,
  distance_m integer,
  duration_min integer,
  safety_score integer,
  routes_count integer default 1,
  summary text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.route_history enable row level security;

drop policy if exists "Users can view own route history" on public.route_history;
create policy "Users can view own route history"
  on public.route_history
  for select
  using (auth.uid() = user_id or user_id is null);

drop policy if exists "Users can insert route history" on public.route_history;
create policy "Users can insert route history"
  on public.route_history
  for insert
  with check (auth.uid() = user_id or user_id is null);

drop policy if exists "Users can delete own route history" on public.route_history;
create policy "Users can delete own route history"
  on public.route_history
  for delete
  using (auth.uid() = user_id or user_id is null);

create index if not exists idx_route_history_user_created
  on public.route_history (user_id, created_at desc);

create index if not exists idx_route_history_created
  on public.route_history (created_at desc);

-- ═══════════════════════════════════════════════════════════════════════
--  적용 후 확인 쿼리 — 아래를 실행해 결과를 확인한다
-- ═══════════════════════════════════════════════════════════════════════
-- select gu, count(*) from public.risk_grid group by gu order by 2 desc;
--   → 수정구 163 / 분당구 143 / 중원구 87  (총 393) 이어야 한다
--
-- select cell_id, gu, dong from public.risk_grid where cell_id = 'SN-1216';
--   → 중원구 성남동  (교정 전에는 상대원동)
--
-- select * from public.route_risk(
--   '{"type":"LineString","coordinates":[[127.13,37.44],[127.14,37.45]]}'::jsonb, false);
--   → weighted_score 등 7개 컬럼이 반환되어야 한다
--
-- select id, public from storage.buckets where id in ('reports','public-assets');
--   → reports(false) / public-assets(true) 2행
--
-- select count(*) from public.route_history;
--   → route_history 테이블 존재 확인
