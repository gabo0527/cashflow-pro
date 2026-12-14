alter table public.payroll_employees
  add column setup jsonb not null default '{}'::jsonb
  check (jsonb_typeof(setup) = 'object');

create table public.payroll_payment_receipts (
  company_id uuid not null references public.companies(id),
  run_id uuid not null,
  employee_id uuid not null,
  paid_on date not null,
  method text not null check (method in ('direct-deposit','check','other')),
  reference text check (char_length(reference) <= 120),
  recorded_by uuid not null,
  recorded_at timestamptz not null default now(),
  primary key (company_id, run_id, employee_id),
  constraint payroll_payment_receipts_run_fk foreign key (company_id, run_id)
    references public.payroll_runs (company_id, id)
);
create index payroll_payment_receipts_paid_on on public.payroll_payment_receipts (company_id, paid_on desc);
alter table public.payroll_payment_receipts enable row level security;
revoke all on public.payroll_payment_receipts from public, anon, authenticated, service_role;
grant select, insert on public.payroll_payment_receipts to service_role;
