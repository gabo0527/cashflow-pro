create table public.payroll_history_archive (
  id uuid primary key,
  company_id uuid not null references public.companies(id),
  tax_year integer not null check (tax_year between 2000 and 2100),
  pay_date date,
  period_start date,
  period_end date,
  employee_code text,
  kind text not null check (kind in ('original','reconstructed','register','source','review')),
  filename text not null,
  note text,
  media_type text,
  content_base64 text,
  sha256 text,
  published boolean not null default false,
  check ((content_base64 is null and media_type is null and sha256 is null) or
    (content_base64 is not null and sha256 is not null and media_type in
      ('application/pdf','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'))),
  check (pay_date is null or extract(year from pay_date) = tax_year)
);
create index payroll_history_archive_year on public.payroll_history_archive (company_id, tax_year, pay_date desc);
alter table public.payroll_history_archive enable row level security;
revoke all on public.payroll_history_archive from public, anon, authenticated, service_role;
grant select on public.payroll_history_archive to service_role;
