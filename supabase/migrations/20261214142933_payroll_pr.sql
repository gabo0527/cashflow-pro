create table public.payroll_employees (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  name text not null check (char_length(name) between 1 and 120),
  employee_code text not null check (char_length(employee_code) between 1 and 35),
  jurisdiction text not null default 'PR' check (jurisdiction = 'PR'),
  frequency text not null check (frequency in ('Weekly', 'Biweekly', 'Semimonthly', 'Monthly')),
  sinot_plan text not null check (sinot_plan in ('shared', 'employer')),
  active boolean not null default true,
  unique (company_id, employee_code)
);

create table public.payroll_runs (
  id uuid primary key,
  company_id uuid not null references public.companies(id),
  position bigint generated always as identity,
  previous_run_id uuid,
  kind text not null default 'payroll' check (kind in ('opening', 'payroll')),
  pay_date date not null,
  period_start date not null,
  period_end date not null,
  lines jsonb not null check (jsonb_typeof(lines) = 'array' and jsonb_array_length(lines) between 1 and 30),
  documents jsonb not null check (jsonb_typeof(documents) = 'object' and (kind = 'opening' or documents ? 'register')),
  approved_by uuid not null,
  approval_hash text not null,
  source_reference text,
  check (kind = 'payroll' or source_reference is not null),
  rule_version text not null,
  finalized_at timestamptz not null default now(),
  check (period_start <= period_end and period_start <= pay_date),
  unique (company_id, id),
  unique nulls not distinct (company_id, previous_run_id),
  foreign key (company_id, previous_run_id) references public.payroll_runs (company_id, id)
);

create unique index payroll_runs_company_position on public.payroll_runs(company_id, position desc);
create index payroll_runs_company_pay_date on public.payroll_runs(company_id, pay_date desc, position desc);
alter table public.payroll_employees enable row level security;
alter table public.payroll_runs enable row level security;
revoke all on public.payroll_employees, public.payroll_runs from public, anon, authenticated, service_role;
grant select, insert, update on public.payroll_employees to service_role;
grant select, insert on public.payroll_runs to service_role;
