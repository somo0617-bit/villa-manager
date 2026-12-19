-- ============================================================
-- 빌라매니저 클라우드(Supabase) 스키마
-- Supabase SQL Editor에서 그대로 실행합니다. (여러 번 실행해도 안전)
--   · 업체(companies) / 직원 멤버십(company_members)
--   · 건물(buildings) · 세입자(tenants) · 관리비 청구(bills)
--   · 공용배분 기록(allocations) · 부가 설정(settings_meta)
--   · 모든 테이블 RLS: company_members에 속한 인증 사용자만 자기 업체 데이터 접근
--   · 업체 생성 / 초대코드 합류는 SECURITY DEFINER RPC로만 처리
-- ============================================================

create extension if not exists pgcrypto;

-- ---------- 1. 테이블 ----------
create table if not exists public.companies (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  bank_name text not null default '',
  account_no text not null default '',
  account_holder text not null default '',
  phone text not null default '',
  giro_no text not null default '',
  notice_note text not null default '',
  invite_code text not null unique,
  owner_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.company_members (
  company_id uuid not null references public.companies(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member',
  created_at timestamptz not null default now(),
  primary key (company_id, user_id)
);

create table if not exists public.buildings (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  name text not null default '',
  address text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.tenants (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  building_id uuid references public.buildings(id) on delete set null,
  building text not null default '',
  unit text not null default '',
  name text not null default '',
  phone text not null default '',
  contract_start date,
  contract_end date,
  base_fee numeric not null default 0,
  deposit numeric not null default 0,
  rent numeric not null default 0,
  status text not null default '입주',
  memo text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.bills (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  month text not null,
  building text not null default '',
  unit text not null default '',
  tenant_name text not null default '',
  base_fee numeric not null default 0,
  water numeric not null default 0,
  electricity numeric not null default 0,
  internet numeric not null default 0,
  parking numeric not null default 0,
  cleaning numeric not null default 0,
  etc_fee numeric not null default 0,
  paid_amount numeric not null default 0,
  status text not null default 'unpaid',
  note text not null default '',
  updated_at timestamptz not null default now(),
  unique (tenant_id, month)
);

create table if not exists public.allocations (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  month text not null,
  building_id uuid references public.buildings(id) on delete cascade,
  building text not null default '',
  water numeric not null default 0,
  electricity numeric not null default 0,
  cleaning numeric not null default 0,
  units integer not null default 0,
  applied_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (company_id, month, building_id)
);

create table if not exists public.settings_meta (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  key text not null,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  unique (company_id, key)
);

create index if not exists idx_buildings_company on public.buildings(company_id);
create index if not exists idx_tenants_company on public.tenants(company_id);
create index if not exists idx_tenants_building on public.tenants(building_id);
create index if not exists idx_bills_company on public.bills(company_id);
create index if not exists idx_bills_tenant on public.bills(tenant_id);
create index if not exists idx_allocations_company on public.allocations(company_id);
create index if not exists idx_settings_meta_company on public.settings_meta(company_id);
create index if not exists idx_company_members_user on public.company_members(user_id);

-- ---------- 2. updated_at 자동 갱신 ----------
create or replace function public.vm_touch_updated_at()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array['buildings', 'tenants', 'bills', 'allocations', 'settings_meta'] loop
    execute format('drop trigger if exists trg_vm_touch_%I on public.%I', t, t);
    execute format('create trigger trg_vm_touch_%I before update on public.%I for each row execute function public.vm_touch_updated_at()', t, t);
  end loop;
end $$;

-- ---------- 3. 멤버 판별 헬퍼 (RLS 재귀 방지용 SECURITY DEFINER) ----------
create or replace function public.is_company_member(cid uuid)
returns boolean
language sql
security definer
set search_path = public, pg_temp
stable
as $$
  select exists (
    select 1 from public.company_members m
    where m.company_id = cid and m.user_id = auth.uid()
  );
$$;

-- ---------- 4. RLS ----------
alter table public.companies enable row level security;
alter table public.company_members enable row level security;
alter table public.buildings enable row level security;
alter table public.tenants enable row level security;
alter table public.bills enable row level security;
alter table public.allocations enable row level security;
alter table public.settings_meta enable row level security;

-- companies: 멤버만 조회·수정, 소유자만 삭제 (생성은 RPC)
drop policy if exists vm_companies_select on public.companies;
create policy vm_companies_select on public.companies
  for select to authenticated
  using (public.is_company_member(id) or owner_id = auth.uid());

drop policy if exists vm_companies_update on public.companies;
create policy vm_companies_update on public.companies
  for update to authenticated
  using (public.is_company_member(id))
  with check (public.is_company_member(id));

drop policy if exists vm_companies_delete on public.companies;
create policy vm_companies_delete on public.companies
  for delete to authenticated
  using (owner_id = auth.uid());

-- company_members: 본인 멤버십 또는 같은 업체 멤버십만 조회 (쓰기는 RPC 전용)
drop policy if exists vm_members_select on public.company_members;
create policy vm_members_select on public.company_members
  for select to authenticated
  using (user_id = auth.uid() or public.is_company_member(company_id));

-- 업체 데이터 테이블: 자기 업체만 전체 CRUD
do $$
declare t text;
begin
  foreach t in array array['buildings', 'tenants', 'bills', 'allocations', 'settings_meta'] loop
    execute format('drop policy if exists vm_all_%I on public.%I', t, t);
    execute format('create policy vm_all_%I on public.%I for all to authenticated using (public.is_company_member(company_id)) with check (public.is_company_member(company_id))', t, t);
  end loop;
end $$;

-- ---------- 5. RPC: 업체 생성 + 소유자 합류 ----------
create or replace function public.create_company_and_join(
  p_name text,
  p_phone text default '',
  p_bank_name text default '',
  p_account_no text default '',
  p_account_holder text default '',
  p_notice_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_code text;
  v_row public.companies;
  v_guard integer;
begin
  if v_uid is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;
  if p_name is null or length(trim(p_name)) = 0 then
    raise exception 'COMPANY_NAME_REQUIRED';
  end if;
  if length(trim(p_name)) > 80 then
    raise exception 'COMPANY_NAME_TOO_LONG';
  end if;

  v_guard := 0;
  loop
    v_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
    exit when not exists (select 1 from public.companies c where c.invite_code = v_code);
    v_guard := v_guard + 1;
    if v_guard > 20 then raise exception 'INVITE_CODE_GENERATION_FAILED'; end if;
  end loop;

  insert into public.companies (name, phone, bank_name, account_no, account_holder, notice_note, invite_code, owner_id)
  values (
    trim(p_name),
    coalesce(trim(p_phone), ''),
    coalesce(trim(p_bank_name), ''),
    coalesce(trim(p_account_no), ''),
    coalesce(trim(p_account_holder), ''),
    coalesce(trim(p_notice_note), ''),
    v_code,
    v_uid
  )
  returning * into v_row;

  insert into public.company_members (company_id, user_id, role)
  values (v_row.id, v_uid, 'owner')
  on conflict (company_id, user_id) do update set role = 'owner';

  return jsonb_build_object(
    'id', v_row.id,
    'name', v_row.name,
    'invite_code', v_row.invite_code,
    'role', 'owner',
    'owner_id', v_row.owner_id,
    'created_at', v_row.created_at
  );
end;
$$;

-- ---------- 6. RPC: 초대 코드로 기존 업체 합류 ----------
create or replace function public.join_company_by_invite_code(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '\s', '', 'g'));
  v_row public.companies;
  v_existing text;
begin
  if v_uid is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;
  if length(v_code) = 0 then
    raise exception 'INVITE_CODE_REQUIRED';
  end if;

  select * into v_row from public.companies c where c.invite_code = v_code;
  if not found then
    raise exception 'INVITE_CODE_NOT_FOUND';
  end if;

  select role into v_existing from public.company_members m
    where m.company_id = v_row.id and m.user_id = v_uid;
  if not found then
    insert into public.company_members (company_id, user_id, role)
    values (v_row.id, v_uid, 'member');
    v_existing := 'member';
  end if;

  return jsonb_build_object(
    'id', v_row.id,
    'name', v_row.name,
    'invite_code', v_row.invite_code,
    'role', v_existing,
    'owner_id', v_row.owner_id,
    'created_at', v_row.created_at
  );
end;
$$;

-- ---------- 7. 권한 ----------
revoke all on public.companies, public.company_members, public.buildings, public.tenants,
  public.bills, public.allocations, public.settings_meta from anon;
grant select, insert, update, delete on public.companies, public.company_members, public.buildings, public.tenants,
  public.bills, public.allocations, public.settings_meta to authenticated;

revoke all on function public.create_company_and_join(text, text, text, text, text, text) from public;
revoke all on function public.join_company_by_invite_code(text) from public;
revoke all on function public.is_company_member(uuid) from public;
grant execute on function public.create_company_and_join(text, text, text, text, text, text) to authenticated;
grant execute on function public.join_company_by_invite_code(text) to authenticated;
grant execute on function public.is_company_member(uuid) to authenticated;

-- ---------- 8. 실시간 동기화(Realtime) ----------
do $$
declare t text;
begin
  foreach t in array array['companies', 'company_members', 'buildings', 'tenants', 'bills', 'allocations', 'settings_meta'] loop
    execute format('alter table public.%I replica identity full', t);
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;

-- ---------- 9. 확인용 ----------
select tablename, rowsecurity
from pg_tables
where schemaname = 'public'
  and tablename in ('companies','company_members','buildings','tenants','bills','allocations','settings_meta')
order by tablename;


-- ============================================================
-- 빌라매니저 v3 — 운영자 콘솔 · 고객센터 · 원격지원
-- v2 스키마(schema.sql 상단) 실행 후 이어서 실행합니다. (여러 번 실행해도 안전)
-- ============================================================

-- ---------- 0. companies 확장 ----------
alter table public.companies add column if not exists plan text not null default 'trial';
alter table public.companies add column if not exists status text not null default 'active';
alter table public.companies add column if not exists expires_at timestamptz;
alter table public.companies add column if not exists remote_support_enabled boolean not null default false;
alter table public.companies add column if not exists contact_phone text not null default '';
alter table public.companies add column if not exists admin_memo text not null default '';

update public.companies set expires_at = now() + interval '14 days' where expires_at is null;
alter table public.companies alter column expires_at set default (now() + interval '14 days');
alter table public.companies alter column expires_at set not null;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'companies_plan_chk') then
    alter table public.companies add constraint companies_plan_chk check (plan in ('trial','lite','pro','enterprise'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'companies_status_chk') then
    alter table public.companies add constraint companies_status_chk check (status in ('active','suspended','expired'));
  end if;
end $$;

-- ---------- 0-1. buildings 확장 (v4 — 건물 주소: 주소·건물명별 자동 분류) ----------
-- v2에서 만든 buildings 테이블에는 이미 address 컬럼이 있지만, 기존 설치에도 안전하게 보강합니다.
alter table public.buildings add column if not exists address text not null default '';

-- ---------- 1. super_admins ----------
create table if not exists public.super_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null default '',
  role text not null default 'owner',
  created_at timestamptz not null default now()
);
alter table public.super_admins enable row level security;
drop policy if exists vm_super_admins_select_self on public.super_admins;
create policy vm_super_admins_select_self on public.super_admins
  for select to authenticated using (user_id = auth.uid());

create or replace function public.is_super_admin()
returns boolean
language sql
security definer
set search_path = public, pg_temp
stable
as $$
  select exists (select 1 from public.super_admins sa where sa.user_id = auth.uid());
$$;

create or replace function public.company_remote_enabled(cid uuid)
returns boolean
language sql
security definer
set search_path = public, pg_temp
stable
as $$
  select exists (select 1 from public.companies c where c.id = cid and c.remote_support_enabled = true);
$$;

-- ---------- 2. support_tickets ----------
create table if not exists public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  contact_email text not null default '',
  category text not null default 'usage',
  title text not null,
  message text not null default '',
  status text not null default 'open',
  admin_reply text,
  replied_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_support_tickets_company on public.support_tickets(company_id);
create index if not exists idx_support_tickets_status on public.support_tickets(status);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'support_tickets_status_chk') then
    alter table public.support_tickets add constraint support_tickets_status_chk check (status in ('open','in_progress','resolved'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'support_tickets_category_chk') then
    alter table public.support_tickets add constraint support_tickets_category_chk check (category in ('usage','excel','billing','feature','payment'));
  end if;
end $$;

alter table public.support_tickets enable row level security;

drop policy if exists vm_tickets_select on public.support_tickets;
create policy vm_tickets_select on public.support_tickets
  for select to authenticated
  using (public.is_company_member(company_id) or public.is_super_admin());

drop policy if exists vm_tickets_insert on public.support_tickets;
create policy vm_tickets_insert on public.support_tickets
  for insert to authenticated
  with check (public.is_company_member(company_id) and user_id = auth.uid() and status = 'open' and admin_reply is null);

drop policy if exists vm_tickets_update_admin on public.support_tickets;
create policy vm_tickets_update_admin on public.support_tickets
  for update to authenticated
  using (public.is_super_admin())
  with check (public.is_super_admin());

drop policy if exists vm_tickets_delete_admin on public.support_tickets;
create policy vm_tickets_delete_admin on public.support_tickets
  for delete to authenticated
  using (public.is_super_admin());

-- ---------- 3. system_notices ----------
create table if not exists public.system_notices (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  content text not null default '',
  level text not null default 'info',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'system_notices_level_chk') then
    alter table public.system_notices add constraint system_notices_level_chk check (level in ('info','warning'));
  end if;
end $$;

alter table public.system_notices enable row level security;

drop policy if exists vm_notices_select on public.system_notices;
create policy vm_notices_select on public.system_notices
  for select to authenticated
  using (is_active or public.is_super_admin());

drop policy if exists vm_notices_insert_admin on public.system_notices;
create policy vm_notices_insert_admin on public.system_notices
  for insert to authenticated with check (public.is_super_admin());

drop policy if exists vm_notices_update_admin on public.system_notices;
create policy vm_notices_update_admin on public.system_notices
  for update to authenticated using (public.is_super_admin()) with check (public.is_super_admin());

drop policy if exists vm_notices_delete_admin on public.system_notices;
create policy vm_notices_delete_admin on public.system_notices
  for delete to authenticated using (public.is_super_admin());

-- ---------- 4. updated_at 트리거 ----------
do $$
declare t text;
begin
  foreach t in array array['support_tickets', 'system_notices'] loop
    execute format('drop trigger if exists trg_vm_touch_%I on public.%I', t, t);
    execute format('create trigger trg_vm_touch_%I before update on public.%I for each row execute function public.vm_touch_updated_at()', t, t);
  end loop;
end $$;

-- ---------- 5. companies RLS · 보호 컬럼 가드 ----------
drop policy if exists vm_companies_select on public.companies;
create policy vm_companies_select on public.companies
  for select to authenticated
  using (public.is_company_member(id) or owner_id = auth.uid() or public.is_super_admin());

drop policy if exists vm_companies_update on public.companies;
create policy vm_companies_update on public.companies
  for update to authenticated
  using (public.is_company_member(id) or public.is_super_admin())
  with check (public.is_company_member(id) or public.is_super_admin());

drop policy if exists vm_companies_delete on public.companies;
create policy vm_companies_delete on public.companies
  for delete to authenticated
  using (owner_id = auth.uid() or public.is_super_admin());

create or replace function public.vm_guard_company_columns()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if public.is_super_admin() or coalesce(current_setting('vm.internal_company_update', true), '') = '1' then
    return new;
  end if;
  if new.plan is distinct from old.plan
     or new.status is distinct from old.status
     or new.expires_at is distinct from old.expires_at
     or new.remote_support_enabled is distinct from old.remote_support_enabled
     or new.contact_phone is distinct from old.contact_phone
     or new.admin_memo is distinct from old.admin_memo
     or new.owner_id is distinct from old.owner_id
     or new.invite_code is distinct from old.invite_code
     or new.created_at is distinct from old.created_at then
    raise exception 'ADMIN_ONLY_FIELD';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_vm_guard_company on public.companies;
create trigger trg_vm_guard_company before update on public.companies
  for each row execute function public.vm_guard_company_columns();

-- ---------- 6. 업체 데이터 테이블 — 원격지원 허용 시에만 운영자 접근 ----------
do $$
declare t text;
begin
  foreach t in array array['buildings', 'tenants', 'bills', 'allocations', 'settings_meta'] loop
    execute format('drop policy if exists vm_all_%I on public.%I', t, t);
    execute format('create policy vm_all_%I on public.%I for all to authenticated using (public.is_company_member(company_id) or (public.is_super_admin() and public.company_remote_enabled(company_id))) with check (public.is_company_member(company_id) or (public.is_super_admin() and public.company_remote_enabled(company_id)))', t, t);
  end loop;
end $$;

-- ---------- 7. RPC ----------
-- 7-1) 업체 관리자: 원격지원 허용 ON/OFF
create or replace function public.set_company_remote_support(p_company_id uuid, p_enabled boolean)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_role text;
  v_val boolean;
begin
  if auth.uid() is null then raise exception 'NOT_AUTHENTICATED'; end if;
  select role into v_role from public.company_members m where m.company_id = p_company_id and m.user_id = auth.uid();
  if v_role is null then raise exception 'NOT_COMPANY_MEMBER'; end if;
  if v_role <> 'owner' then raise exception 'OWNER_ONLY'; end if;
  perform set_config('vm.internal_company_update', '1', true);
  update public.companies set remote_support_enabled = coalesce(p_enabled, false) where id = p_company_id returning remote_support_enabled into v_val;
  perform set_config('vm.internal_company_update', '', true);
  if v_val is null then raise exception 'COMPANY_NOT_FOUND'; end if;
  return v_val;
end;
$$;

-- 7-2) 운영자: 업체별 관리 (요금제·상태·만료일·원격지원·연락처·메모)
create or replace function public.admin_update_company(
  p_company_id uuid,
  p_plan text default null,
  p_status text default null,
  p_expires_at timestamptz default null,
  p_remote_support_enabled boolean default null,
  p_contact_phone text default null,
  p_admin_memo text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.companies;
begin
  if not public.is_super_admin() then raise exception 'NOT_SUPER_ADMIN'; end if;
  if p_plan is not null and p_plan not in ('trial','lite','pro','enterprise') then raise exception 'INVALID_PLAN'; end if;
  if p_status is not null and p_status not in ('active','suspended','expired') then raise exception 'INVALID_STATUS'; end if;
  update public.companies set
    plan = coalesce(p_plan, plan),
    status = coalesce(p_status, status),
    expires_at = coalesce(p_expires_at, expires_at),
    remote_support_enabled = coalesce(p_remote_support_enabled, remote_support_enabled),
    contact_phone = coalesce(p_contact_phone, contact_phone),
    admin_memo = coalesce(p_admin_memo, admin_memo)
  where id = p_company_id
  returning * into v_row;
  if not found then raise exception 'COMPANY_NOT_FOUND'; end if;
  return jsonb_build_object(
    'id', v_row.id, 'name', v_row.name, 'plan', v_row.plan, 'status', v_row.status,
    'expires_at', v_row.expires_at, 'remote_support_enabled', v_row.remote_support_enabled,
    'contact_phone', v_row.contact_phone, 'admin_memo', v_row.admin_memo
  );
end;
$$;

-- 7-3) 운영자: 업체별 현황 목록 (세대수 · 고지서 수 등 집계 포함)
create or replace function public.admin_company_overview()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
stable
as $$
declare
  v jsonb;
begin
  if not public.is_super_admin() then raise exception 'NOT_SUPER_ADMIN'; end if;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc), '[]'::jsonb) into v
  from (
    select c.id, c.name, c.invite_code, c.plan, c.status, c.expires_at, c.remote_support_enabled,
           c.contact_phone, c.admin_memo, c.phone, c.created_at,
           (select u.email from auth.users u where u.id = c.owner_id) as owner_email,
           (select count(*) from public.company_members m where m.company_id = c.id)::int as member_count,
           (select count(*) from public.buildings b where b.company_id = c.id)::int as building_count,
           (select count(*) from public.tenants t where t.company_id = c.id and t.status <> '퇴실')::int as unit_count,
           (select count(*) from public.bills b where b.company_id = c.id)::int as bill_count,
           (select count(*) from public.support_tickets st where st.company_id = c.id and st.status <> 'resolved')::int as open_ticket_count
    from public.companies c
  ) x;
  return v;
end;
$$;

-- 7-4) 운영자: 대시보드 요약 수치
create or replace function public.admin_dashboard_stats()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
stable
as $$
declare
  v jsonb;
begin
  if not public.is_super_admin() then raise exception 'NOT_SUPER_ADMIN'; end if;
  select jsonb_build_object(
    'total_companies', count(*),
    'active_companies', count(*) filter (where c.status = 'active'),
    'suspended_companies', count(*) filter (where c.status = 'suspended'),
    'expired_companies', count(*) filter (where c.status = 'expired'),
    'trial_companies', count(*) filter (where c.plan = 'trial'),
    'paid_companies', count(*) filter (where c.plan <> 'trial'),
    'remote_enabled', count(*) filter (where c.remote_support_enabled),
    'total_units', (select count(*) from public.tenants t where t.status <> '퇴실'),
    'total_bills', (select count(*) from public.bills b),
    'open_tickets', (select count(*) from public.support_tickets st where st.status = 'open'),
    'in_progress_tickets', (select count(*) from public.support_tickets st where st.status = 'in_progress'),
    'resolved_tickets', (select count(*) from public.support_tickets st where st.status = 'resolved')
  ) into v
  from public.companies c;
  return v;
end;
$$;

-- ---------- 8. 권한 ----------
revoke all on public.super_admins, public.support_tickets, public.system_notices from anon;
grant select on public.super_admins to authenticated;
grant select, insert, update, delete on public.support_tickets, public.system_notices to authenticated;

revoke all on function public.is_super_admin() from public;
revoke all on function public.company_remote_enabled(uuid) from public;
revoke all on function public.set_company_remote_support(uuid, boolean) from public;
revoke all on function public.admin_update_company(uuid, text, text, timestamptz, boolean, text, text) from public;
revoke all on function public.admin_company_overview() from public;
revoke all on function public.admin_dashboard_stats() from public;
grant execute on function public.is_super_admin() to authenticated;
grant execute on function public.company_remote_enabled(uuid) to authenticated;
grant execute on function public.set_company_remote_support(uuid, boolean) to authenticated;
grant execute on function public.admin_update_company(uuid, text, text, timestamptz, boolean, text, text) to authenticated;
grant execute on function public.admin_company_overview() to authenticated;
grant execute on function public.admin_dashboard_stats() to authenticated;

-- ---------- 9. 실시간 동기화 ----------
do $$
declare t text;
begin
  foreach t in array array['support_tickets', 'system_notices'] loop
    execute format('alter table public.%I replica identity full', t);
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;

-- ---------- 10. 확인 ----------
select tablename, rowsecurity
from pg_tables
where schemaname = 'public'
  and tablename in ('companies','company_members','buildings','tenants','bills','allocations','settings_meta','super_admins','support_tickets','system_notices')
order by tablename;
