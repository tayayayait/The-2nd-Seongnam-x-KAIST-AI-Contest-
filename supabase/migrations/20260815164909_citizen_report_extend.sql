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
