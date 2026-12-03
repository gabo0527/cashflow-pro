alter table public.contractor_invoices
  add column if not exists invoice_purpose text not null default 'service'
    check (invoice_purpose in ('service', 'expense_reimbursement')),
  add column if not exists trip_report_id uuid references public.expense_reports(id);

alter table public.contractor_invoices
  add constraint contractor_invoice_purpose_trip
  check ((invoice_purpose = 'expense_reimbursement') = (trip_report_id is not null));

create unique index if not exists contractor_invoice_one_reimbursement_per_trip
  on public.contractor_invoices(trip_report_id) where trip_report_id is not null;

alter table public.expense_reports
  add column if not exists internal_trip boolean;

insert into storage.buckets (id, name, public, allowed_mime_types)
values ('contractor-trip-reports', 'contractor-trip-reports', false, array['application/pdf'])
on conflict (id) do nothing;

create function public.submit_trip_reimbursement(p_report_id uuid, p_member_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  trip public.expense_reports%rowtype;
  payable public.contractor_invoices%rowtype;
  trip_total numeric;
  first_date date;
  last_date date;
  can_reimburse boolean;
  issued_on date := (now() at time zone 'America/Puerto_Rico')::date;
begin
  select r.* into trip from public.expense_reports r
  join public.team_members m on m.id = r.team_member_id and m.company_id = r.company_id
  where r.id = p_report_id and m.id = p_member_id and m.status = 'active'
  for update of r;

  if not found then
    raise exception 'Trip report could not be found.';
  end if;

  if trip.invoice_id is not null then
    select * into payable from public.contractor_invoices
    where id = trip.invoice_id and trip_report_id = trip.id
      and company_id = trip.company_id and team_member_id = trip.team_member_id;
    if not found then
      raise exception 'This trip already belongs to an existing invoice.';
    end if;
    return jsonb_build_object('id', payable.id, 'number', payable.invoice_number, 'amount', payable.total_amount, 'created', false);
  end if;

  if trip.status <> 'approved' then
    raise exception 'Only approved trips can be submitted for reimbursement.';
  end if;
  if trip.client_id is null and trip.internal_trip is distinct from true then
    raise exception 'Confirm the trip client or internal travel with your administrator.';
  end if;

  perform 1 from public.contractor_expenses where report_id = trip.id for update;
  select round(sum(amount), 2), min(date), max(date),
    bool_and(status = 'approved' and team_member_id = trip.team_member_id
      and company_id is not distinct from trip.company_id and client_id is not distinct from trip.client_id)
  into trip_total, first_date, last_date, can_reimburse
  from public.contractor_expenses where report_id = trip.id;
  if trip_total is null or trip_total <= 0 or can_reimburse is distinct from true then
    raise exception 'Trip expenses require reconciliation before reimbursement.';
  end if;

  insert into public.contractor_invoices
    (team_member_id, company_id, client_id, invoice_purpose, trip_report_id, invoice_number,
     invoice_date, period_start, period_end, total_amount, status, submitted_at, payment_terms)
  values
    (trip.team_member_id, trip.company_id, trip.client_id, 'expense_reimbursement', trip.id,
     'EXP-' || replace(trip.id::text, '-', ''), issued_on, coalesce(trip.trip_start, first_date),
     coalesce(trip.trip_end, last_date), trip_total, 'submitted', now(), 'Manual')
  returning * into payable;

  insert into public.contractor_invoice_lines
    (invoice_id, client_id, description, hours, rate, amount)
  values
    (payable.id, trip.client_id, 'Expense reimbursement — ' || trip.title, 0, 0, trip_total);

  update public.expense_reports set invoice_id = payable.id, status = 'invoiced',
    invoiced_at = now(), updated_at = now() where id = trip.id;
  return jsonb_build_object('id', payable.id, 'number', payable.invoice_number, 'amount', trip_total, 'created', true);
end;
$$;

revoke all on function public.submit_trip_reimbursement(uuid, uuid) from public, anon, authenticated;
grant execute on function public.submit_trip_reimbursement(uuid, uuid) to service_role;

create function private.sync_trip_reimbursement_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'paid' then
    update public.expense_reports set status = 'paid', updated_at = now()
    where id = new.trip_report_id and invoice_id = new.id and company_id = new.company_id;
    update public.contractor_expenses set status = 'paid', reviewed_at = now()
    where report_id = new.trip_report_id and company_id = new.company_id and status = 'approved';
  end if;
  return new;
end;
$$;

create trigger sync_trip_reimbursement_status
after update of status on public.contractor_invoices
for each row when (new.trip_report_id is not null and old.status is distinct from new.status)
execute function private.sync_trip_reimbursement_status();

revoke all on function private.sync_trip_reimbursement_status() from public, anon, authenticated;

create function public.submit_trip_report(p_report_id uuid, p_member_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  trip public.expense_reports%rowtype;
  trip_total numeric;
  line_count integer;
begin
  select * into trip from public.expense_reports
    where id = p_report_id and team_member_id = p_member_id for update;
  if not found or trip.status not in ('draft', 'submitted') then
    raise exception 'Only draft trips can be submitted.';
  end if;

  select count(*), round(sum(amount), 2) into line_count, trip_total from public.contractor_expenses
    where report_id = trip.id and team_member_id = p_member_id and company_id = trip.company_id;
  if line_count = 0 or trip_total <= 0 then
    raise exception 'Add at least one positive expense before submitting.';
  end if;
  if trip.status = 'submitted' then
    return jsonb_build_object('changed', false, 'total', trip_total, 'count', line_count);
  end if;
  if trip.client_id is null and trip.internal_trip is distinct from true then
    raise exception 'Choose a client or confirm internal travel before submitting.';
  end if;

  update public.contractor_expenses set status = 'submitted', submitted_at = now(), client_id = trip.client_id
    where report_id = trip.id and team_member_id = p_member_id and company_id = trip.company_id and status = 'draft';
  update public.expense_reports set status = 'submitted', submitted_at = now(), updated_at = now()
    where id = trip.id;
  return jsonb_build_object('changed', true, 'total', trip_total, 'count', line_count);
end;
$$;

revoke all on function public.submit_trip_report(uuid, uuid) from public, anon, authenticated;
grant execute on function public.submit_trip_report(uuid, uuid) to service_role;

create function private.lock_trip_expense_changes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  parent_id uuid;
  trip_status text;
  trip_internal boolean;
begin
  -- Ignore review-only changes. Receipt contents are frozen at submission.
  if tg_op = 'UPDATE' and new.report_id is not distinct from old.report_id
    and row(new.date, new.amount, new.description, new.category, new.merchant, new.currency,
            new.original_amount, new.fx_rate, new.fx_date, new.line_items, new.receipt_url)
      is not distinct from
        row(old.date, old.amount, old.description, old.category, old.merchant, old.currency,
            old.original_amount, old.fx_rate, old.fx_date, old.line_items, old.receipt_url) then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.report_id is distinct from new.report_id then
    raise exception 'A receipt cannot be moved to a different report.';
  end if;
  if tg_op = 'DELETE' then parent_id := old.report_id; else parent_id := new.report_id; end if;
  if parent_id is not null then
    select status, internal_trip into trip_status, trip_internal from public.expense_reports where id = parent_id for update;
    if trip_internal is not null and trip_status is distinct from 'draft' then
      raise exception 'Receipts can only change while the trip is a draft.';
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

create trigger lock_trip_expense_changes
before insert or update or delete on public.contractor_expenses
for each row execute function private.lock_trip_expense_changes();
revoke all on function private.lock_trip_expense_changes() from public, anon, authenticated;

create policy trip_reports_server_only on storage.objects as restrictive
for all to anon, authenticated
using (bucket_id <> 'contractor-trip-reports')
with check (bucket_id <> 'contractor-trip-reports');

create function private.protect_trip_reimbursement()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.invoice_purpose = 'expense_reimbursement' and current_user not in ('service_role', 'postgres') then
      raise exception 'Submit reimbursements from the trip report.';
    end if;
    return new;
  end if;
  if old.invoice_purpose = 'expense_reimbursement' then
    if tg_op = 'DELETE' then raise exception 'Reimbursements have a permanent payment history.'; end if;
    if row(new.total_amount, new.invoice_purpose, new.trip_report_id, new.company_id, new.team_member_id,
           new.client_id, new.invoice_number, new.invoice_date, new.period_start, new.period_end)
      is distinct from row(old.total_amount, old.invoice_purpose, old.trip_report_id, old.company_id, old.team_member_id,
           old.client_id, old.invoice_number, old.invoice_date, old.period_start, old.period_end)
      or (old.status = 'paid' and new.status is distinct from old.status) then
      raise exception 'The original reimbursement record cannot be changed.';
    end if;
  elsif tg_op = 'UPDATE' and new.invoice_purpose is distinct from old.invoice_purpose then
    raise exception 'Existing invoices keep their original purpose.';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

create trigger protect_trip_reimbursement
before insert or update or delete on public.contractor_invoices
for each row execute function private.protect_trip_reimbursement();
revoke all on function private.protect_trip_reimbursement() from public, anon, authenticated;

create function public.review_trip_report(
  p_report_id uuid, p_company_id uuid, p_status text, p_billable boolean, p_note text
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  trip public.expense_reports%rowtype;
begin
  if p_status not in ('approved', 'rejected') then
    raise exception 'Invalid trip decision.';
  end if;
  select * into trip from public.expense_reports
    where id = p_report_id and company_id = p_company_id for update;
  if not found or trip.status <> 'submitted' then
    return false;
  end if;
  update public.contractor_expenses set status = p_status
    where report_id = trip.id and team_member_id = trip.team_member_id and company_id = trip.company_id
      and status = 'submitted';
  update public.expense_reports
    set status = p_status, review_note = p_note, updated_at = now(),
      approved_at = case when p_status = 'approved' then now() else null end,
      billable = case when p_status = 'approved' then coalesce(p_billable, billable) else billable end
    where id = trip.id;
  return true;
end;
$$;

revoke all on function public.review_trip_report(uuid, uuid, text, boolean, text) from public, anon, authenticated;
grant execute on function public.review_trip_report(uuid, uuid, text, boolean, text) to service_role;

create function public.delete_draft_trip(p_report_id uuid, p_member_id uuid)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
begin
  perform 1 from public.expense_reports
    where id = p_report_id and team_member_id = p_member_id and status = 'draft' for update;
  if not found then return false; end if;
  delete from public.contractor_expenses where report_id = p_report_id;
  delete from public.expense_reports where id = p_report_id;
  return true;
end;
$$;

revoke all on function public.delete_draft_trip(uuid, uuid) from public, anon, authenticated;
grant execute on function public.delete_draft_trip(uuid, uuid) to service_role;
