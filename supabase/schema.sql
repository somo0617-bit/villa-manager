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
