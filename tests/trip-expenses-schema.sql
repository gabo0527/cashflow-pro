create role anon;
create role authenticated;
create role service_role;
create schema private;
create schema storage;

create table storage.buckets (id text primary key, name text, public boolean, allowed_mime_types text[]);
create table storage.objects (bucket_id text);
alter table storage.objects enable row level security;

create table team_members (id uuid primary key, company_id uuid, status text);
create table contractor_invoices (
  id uuid primary key default gen_random_uuid(), company_id uuid, team_member_id uuid, client_id uuid,
  invoice_number text not null, invoice_date date not null, status text not null,
  period_start date not null, period_end date not null, total_amount numeric(12,2) not null,
  submitted_at timestamptz, payment_terms text
);
create table expense_reports (
  id uuid primary key, company_id uuid, team_member_id uuid, title text, status text,
  client_id uuid, invoice_id uuid references contractor_invoices(id), trip_start date, trip_end date,
  submitted_at timestamptz, invoiced_at timestamptz, updated_at timestamptz, approved_at timestamptz, review_note text, billable boolean
);
create table contractor_expenses (
  report_id uuid references expense_reports(id), company_id uuid, team_member_id uuid, status text,
  amount numeric(12,2) not null, date date not null default current_date, client_id uuid,
  description text, category text, merchant text, currency text, original_amount numeric,
  fx_rate numeric, fx_date date, line_items jsonb, receipt_url text, reviewed_at timestamptz, submitted_at timestamptz
);
create table contractor_invoice_lines (
  invoice_id uuid references contractor_invoices(id), client_id uuid, description text, hours numeric, rate numeric, amount numeric not null
);
