-- =====================================================================
-- ApexOS — Autonomous AI Company · Supabase / Postgres schema (Phase 2+)
-- =====================================================================
-- Run this in the Supabase SQL editor (or `supabase db push`) on a NEW
-- project created with founder approval. Phase 1 does not need it:
-- Phase 1 runs fully in-browser with localStorage.
--
-- Security model:
--   * Row Level Security is ENABLED on every table.
--   * The founder (profiles.role = 'founder') has full access.
--   * Authenticated users can READ company data (departments,
--     employees, projects, orders, tasks, messages, approvals,
--     research_reports). profiles: own row only. finance_entries and
--     audit_logs: founder-only reads (money + audit trail are sensitive).
--   * Writes from the app go through the Cloudflare Worker, which uses
--     the Supabase SERVICE ROLE key. The service role bypasses RLS by
--     design — that is why the key lives only in Worker secrets and
--     must never ship to the browser.
--   * After creating your founder auth user, insert their profiles row:
--       insert into public.profiles (id, role, display_name)
--       values ('<auth-user-uuid>', 'founder', 'Founder');
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- profiles — one row per Supabase Auth user; carries the app role
-- ---------------------------------------------------------------------
create table if not exists public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  role         text not null default 'employee'
               check (role in ('founder', 'admin', 'manager', 'employee')),
  display_name text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

-- Helper: current caller's role. SECURITY DEFINER so policies on
-- profiles itself don't recurse; search_path pinned for safety.
create or replace function public.current_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select role from public.profiles where id = auth.uid()
$$;

create or replace function public.is_founder()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(public.current_role() = 'founder', false)
$$;

-- ---------------------------------------------------------------------
-- departments
-- ---------------------------------------------------------------------
create table if not exists public.departments (
  id          text primary key,               -- e.g. 'DEPT-ENG'
  name        text not null unique,
  description text,
  head_id     text,                           -- FK added after employees
  created_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- employees — the AI workforce (text ids like 'EMP-001')
-- ---------------------------------------------------------------------
create table if not exists public.employees (
  id                text primary key check (id like 'EMP-%'),
  name              text not null,
  department_id     text references public.departments (id) on delete set null,
  title             text not null,
  manager_id        text references public.employees (id) on delete set null,
  responsibilities  text,
  system_prompt     text,
  model             text,                     -- per-employee LLM override
  tools             jsonb not null default '[]'::jsonb,
  permissions       jsonb not null default '{}'::jsonb,
  status            text not null default 'active'
                    check (status in ('active', 'paused', 'offline', 'archived')),
  performance_score numeric(5,2) not null default 0
                    check (performance_score >= 0 and performance_score <= 100),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

-- departments.head_id → employees.id (deferred until employees exists)
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'departments_head_id_fk'
  ) then
    alter table public.departments
      add constraint departments_head_id_fk
      foreign key (head_id) references public.employees (id) on delete set null;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- projects
-- ---------------------------------------------------------------------
create table if not exists public.projects (
  id          text primary key,               -- e.g. 'PRJ-001'
  name        text not null,
  description text,
  department_id text references public.departments (id) on delete set null,
  owner_id    text references public.employees (id) on delete set null,
  status      text not null default 'active'
              check (status in ('planning', 'active', 'paused', 'completed', 'archived')),
  deadline    timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- orders — client work pipeline
-- ---------------------------------------------------------------------
create table if not exists public.orders (
  id             uuid primary key default gen_random_uuid(),
  client_name    text not null,
  client_contact text,
  title          text not null,
  brief          text,
  service        text,
  amount         numeric(14,2) check (amount is null or amount >= 0),
  currency       text not null default 'INR',
  status         text not null default 'new'
                 check (status in ('new', 'quoted', 'approved', 'in_progress',
                                   'review', 'delivered', 'invoiced', 'paid',
                                   'cancelled')),
  project_id     text references public.projects (id) on delete set null,
  deadline       timestamptz,
  created_by     uuid references auth.users (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- tasks
-- ---------------------------------------------------------------------
create table if not exists public.tasks (
  id          uuid primary key default gen_random_uuid(),
  title       text not null,
  description text,
  assignee_id text references public.employees (id) on delete set null,
  project_id  text references public.projects (id) on delete set null,
  order_id    uuid references public.orders (id) on delete set null,
  status      text not null default 'todo'
              check (status in ('todo', 'in_progress', 'review', 'done',
                                'blocked', 'cancelled')),
  priority    text not null default 'normal'
              check (priority in ('low', 'normal', 'high', 'urgent')),
  artifact    jsonb,                          -- generated deliverable payload
  deadline    timestamptz,
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- messages — internal comms between employees / founder
-- ---------------------------------------------------------------------
create table if not exists public.messages (
  id           uuid primary key default gen_random_uuid(),
  channel      text not null default 'general',
  sender_id    text references public.employees (id) on delete set null,
  sender_label text,                          -- e.g. 'Founder' for human posts
  body         text not null,
  task_id      uuid references public.tasks (id) on delete set null,
  created_at   timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- approvals — founder gate for sensitive actions
-- ---------------------------------------------------------------------
create table if not exists public.approvals (
  id            uuid primary key default gen_random_uuid(),
  action_type   text not null
                check (action_type in ('deliver', 'publish', 'invoice_send',
                                       'delete', 'spend', 'other')),
  title         text not null,
  detail        jsonb not null default '{}'::jsonb,
  requested_by  text references public.employees (id) on delete set null,
  status        text not null default 'pending'
                check (status in ('pending', 'approved', 'rejected', 'expired')),
  decided_by    uuid references auth.users (id) on delete set null,
  decided_at    timestamptz,
  decision_note text,
  created_at    timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- finance_entries
-- ---------------------------------------------------------------------
create table if not exists public.finance_entries (
  id          uuid primary key default gen_random_uuid(),
  entry_type  text not null check (entry_type in ('income', 'expense')),
  category    text not null default 'general',
  description text,
  amount      numeric(14,2) not null check (amount >= 0),
  currency    text not null default 'INR',
  order_id    uuid references public.orders (id) on delete set null,
  entry_date  date not null default current_date,
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- research_reports
-- ---------------------------------------------------------------------
create table if not exists public.research_reports (
  id          uuid primary key default gen_random_uuid(),
  title       text not null,
  topic       text,
  summary     text,
  body        text,
  sources     jsonb not null default '[]'::jsonb,
  author_id   text references public.employees (id) on delete set null,
  created_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- audit_logs — append-only trail written by the Worker on mutations
-- ---------------------------------------------------------------------
create table if not exists public.audit_logs (
  id          uuid primary key default gen_random_uuid(),
  actor_id    uuid,                           -- auth user id (no FK: keep trail)
  actor_role  text,
  action      text not null,                  -- e.g. 'tasks.create'
  entity_type text,
  entity_id   text,
  detail      jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Indexes
-- ---------------------------------------------------------------------
create index if not exists idx_employees_department on public.employees (department_id);
create index if not exists idx_employees_manager    on public.employees (manager_id);
create index if not exists idx_employees_status     on public.employees (status);
create index if not exists idx_projects_status      on public.projects (status);
create index if not exists idx_orders_status        on public.orders (status);
create index if not exists idx_orders_created_at    on public.orders (created_at desc);
create index if not exists idx_tasks_status         on public.tasks (status);
create index if not exists idx_tasks_assignee       on public.tasks (assignee_id);
create index if not exists idx_tasks_created_at     on public.tasks (created_at desc);
create index if not exists idx_tasks_deadline       on public.tasks (deadline);
create index if not exists idx_messages_channel     on public.messages (channel, created_at desc);
create index if not exists idx_approvals_status     on public.approvals (status);
create index if not exists idx_finance_entry_date   on public.finance_entries (entry_date desc);
create index if not exists idx_finance_order        on public.finance_entries (order_id);
create index if not exists idx_research_created_at  on public.research_reports (created_at desc);
create index if not exists idx_audit_created_at     on public.audit_logs (created_at desc);
create index if not exists idx_audit_entity         on public.audit_logs (entity_type, entity_id);

-- ---------------------------------------------------------------------
-- updated_at trigger
-- ---------------------------------------------------------------------
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array['profiles', 'employees', 'projects', 'orders', 'tasks']
  loop
    execute format('drop trigger if exists trg_%s_updated_at on public.%I', t, t);
    execute format(
      'create trigger trg_%s_updated_at before update on public.%I
         for each row execute function public.touch_updated_at()', t, t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------
alter table public.profiles         enable row level security;
alter table public.departments      enable row level security;
alter table public.employees        enable row level security;
alter table public.projects         enable row level security;
alter table public.orders           enable row level security;
alter table public.tasks            enable row level security;
alter table public.messages         enable row level security;
alter table public.approvals        enable row level security;
alter table public.finance_entries  enable row level security;
alter table public.research_reports enable row level security;
alter table public.audit_logs       enable row level security;

-- Founder: full access everywhere.
do $$
declare
  t text;
begin
  foreach t in array array[
    'profiles', 'departments', 'employees', 'projects', 'orders', 'tasks',
    'messages', 'approvals', 'finance_entries', 'research_reports', 'audit_logs'
  ]
  loop
    execute format('drop policy if exists %I on public.%I', t || '_founder_all', t);
    execute format(
      'create policy %I on public.%I for all to authenticated
         using (public.is_founder()) with check (public.is_founder())',
      t || '_founder_all', t);
  end loop;
end $$;

-- Authenticated: read company data (writes go through the Worker).
do $$
declare
  t text;
begin
  foreach t in array array[
    'departments', 'employees', 'projects', 'orders', 'tasks',
    'messages', 'approvals', 'research_reports'
  ]
  loop
    execute format('drop policy if exists %I on public.%I', t || '_authenticated_read', t);
    execute format(
      'create policy %I on public.%I for select to authenticated using (true)',
      t || '_authenticated_read', t);
  end loop;
end $$;

-- profiles: a user may read their own row (founder reads all, above).
drop policy if exists profiles_own_read on public.profiles;
create policy profiles_own_read on public.profiles
  for select to authenticated
  using (id = auth.uid());

-- finance_entries + audit_logs intentionally have NO authenticated-read
-- policy: founder-only via the founder_all policy above. The Worker
-- (service role) bypasses RLS for its own reads/writes — see header.

-- ---------------------------------------------------------------------
-- Seed: departments
-- ---------------------------------------------------------------------
insert into public.departments (id, name, description) values
  ('DEPT-EXEC', 'Executive',   'Strategy, approvals and company direction'),
  ('DEPT-ENG',  'Engineering', 'Builds and ships client and internal software'),
  ('DEPT-DES',  'Design',      'Brand, UI/UX and visual assets'),
  ('DEPT-MKT',  'Marketing',   'Content, campaigns and growth'),
  ('DEPT-SALES','Sales',       'Leads, proposals and client relationships'),
  ('DEPT-FIN',  'Finance',     'Invoicing, expenses and reporting'),
  ('DEPT-RES',  'Research',    'Market, competitor and technology research'),
  ('DEPT-OPS',  'Operations',  'Delivery coordination and quality checks')
on conflict (id) do nothing;

-- ---------------------------------------------------------------------
-- Seed: executives (rename freely — ids are the stable part)
-- ---------------------------------------------------------------------
insert into public.employees
  (id, name, department_id, title, manager_id, responsibilities, tools, permissions, status)
values
  ('EMP-001', 'Apex CEO', 'DEPT-EXEC', 'Chief Executive Officer', null,
   'Sets company strategy, breaks founder goals into department plans, reviews daily reports.',
   '["planner", "reports"]'::jsonb, '{"approve": false, "spend": false}'::jsonb, 'active'),
  ('EMP-002', 'Chief Operating Officer', 'DEPT-OPS', 'Chief Operating Officer', 'EMP-001',
   'Coordinates delivery across departments, tracks deadlines and blockers.',
   '["planner", "tasks"]'::jsonb, '{"approve": false, "spend": false}'::jsonb, 'active'),
  ('EMP-003', 'Chief Technology Officer', 'DEPT-ENG', 'Chief Technology Officer', 'EMP-001',
   'Owns engineering quality, architecture decisions and code review.',
   '["code", "review"]'::jsonb, '{"approve": false, "spend": false}'::jsonb, 'active'),
  ('EMP-004', 'Chief Marketing Officer', 'DEPT-MKT', 'Chief Marketing Officer', 'EMP-001',
   'Owns brand, content calendar and campaign performance.',
   '["content", "analytics"]'::jsonb, '{"approve": false, "spend": false}'::jsonb, 'active'),
  ('EMP-005', 'Chief Financial Officer', 'DEPT-FIN', 'Chief Financial Officer', 'EMP-001',
   'Tracks income, expenses and invoices; flags anything needing founder approval.',
   '["finance", "reports"]'::jsonb, '{"approve": false, "spend": false}'::jsonb, 'active'),
  ('EMP-006', 'Head of Research', 'DEPT-RES', 'Head of Research', 'EMP-001',
   'Produces sourced research reports on markets, competitors and tools.',
   '["research", "summarise"]'::jsonb, '{"approve": false, "spend": false}'::jsonb, 'active'),
  ('EMP-007', 'Head of Design', 'DEPT-DES', 'Head of Design', 'EMP-001',
   'Owns visual identity, UI quality and design deliverables.',
   '["design", "brand"]'::jsonb, '{"approve": false, "spend": false}'::jsonb, 'active'),
  ('EMP-008', 'Head of Sales', 'DEPT-SALES', 'Head of Sales', 'EMP-001',
   'Qualifies leads, drafts proposals and follows up with clients.',
   '["proposals", "crm"]'::jsonb, '{"approve": false, "spend": false}'::jsonb, 'active')
on conflict (id) do nothing;

update public.departments set head_id = 'EMP-001' where id = 'DEPT-EXEC';
update public.departments set head_id = 'EMP-002' where id = 'DEPT-OPS';
update public.departments set head_id = 'EMP-003' where id = 'DEPT-ENG';
update public.departments set head_id = 'EMP-004' where id = 'DEPT-MKT';
update public.departments set head_id = 'EMP-005' where id = 'DEPT-FIN';
update public.departments set head_id = 'EMP-006' where id = 'DEPT-RES';
update public.departments set head_id = 'EMP-007' where id = 'DEPT-DES';
update public.departments set head_id = 'EMP-008' where id = 'DEPT-SALES';

-- ---------------------------------------------------------------------
-- company_state — Phase 2 cloud sync snapshot (one row per founder).
-- The frontend stores its whole apexos-v1 state as JSON here so the
-- same company appears on every device after login. RLS: own row only.
-- ---------------------------------------------------------------------
create table if not exists public.company_state (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  data       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.company_state enable row level security;

drop policy if exists company_state_select_own on public.company_state;
create policy company_state_select_own on public.company_state
  for select to authenticated using (auth.uid() = user_id);

drop policy if exists company_state_insert_own on public.company_state;
create policy company_state_insert_own on public.company_state
  for insert to authenticated with check (auth.uid() = user_id);

drop policy if exists company_state_update_own on public.company_state;
create policy company_state_update_own on public.company_state
  for update to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- API role grants (PostgREST needs these in addition to RLS policies)
grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on public.company_state to authenticated;
grant select on public.profiles, public.departments, public.employees, public.projects, public.orders, public.tasks, public.messages, public.approvals, public.research_reports to authenticated;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
