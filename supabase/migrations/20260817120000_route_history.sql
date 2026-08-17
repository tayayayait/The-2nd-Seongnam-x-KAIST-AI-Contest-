-- ── 경로 탐색 기록 (route_history) 테이블 ──────────────────────────────
-- 사용자가 안전경로 화면에서 탐색한 경로의 출발지/도착지 및 안전 요약을 저장한다.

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

-- RLS 활성화
alter table public.route_history enable row level security;

-- 조회: 본인 레코드 또는 비로그인(게스트) 레코드
drop policy if exists "Users can view own route history" on public.route_history;
create policy "Users can view own route history"
  on public.route_history
  for select
  using (auth.uid() = user_id or user_id is null);

-- 추가: 본인 레코드 또는 비로그인 레코드 생성 허용
drop policy if exists "Users can insert route history" on public.route_history;
create policy "Users can insert route history"
  on public.route_history
  for insert
  with check (auth.uid() = user_id or user_id is null);

-- 삭제: 본인 레코드 또는 비로그인 레코드 삭제 허용
drop policy if exists "Users can delete own route history" on public.route_history;
create policy "Users can delete own route history"
  on public.route_history
  for delete
  using (auth.uid() = user_id or user_id is null);

-- 최신순 조회를 위한 인덱스
create index if not exists idx_route_history_user_created
  on public.route_history (user_id, created_at desc);

create index if not exists idx_route_history_created
  on public.route_history (created_at desc);
