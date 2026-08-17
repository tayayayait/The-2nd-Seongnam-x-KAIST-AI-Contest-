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
