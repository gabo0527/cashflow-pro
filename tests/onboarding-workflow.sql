-- Run with psql -X -v ON_ERROR_STOP=1 -f tests/onboarding-workflow.sql
-- ONLY in an empty disposable PostgreSQL database. No live contractor data.
begin;
create role service_role;
create role anon;
create role authenticated;
create table public.team_members(id uuid primary key, onboarding_status text,
  name text, phone text, entity_name text, entity_type text, residency_status text, address text, city text, state text, zip text, country text, ap_contact_name text, ap_email text, ap_phone text, payment_method text, bank_name text, account_type text, routing_number text, account_number text, swift_code text, clabe text, iban text, intermediary_bank text, bank_address text, bank_id_type text, bank_id text, bank_address_1 text, bank_address_2 text, bank_address_3 text, recipient_name text, recipient_account text, recipient_address_1 text, recipient_address_2 text, recipient_address_3 text, tax_id text, tax_id_type text, tax_form_type text, w9_url text, w8ben_url text, w8bene_url text, nda_url text, mspa_url text, psa_schedule_url text, nda_expires text, mspa_expires text, psa_expires text);
create table public.contractor_profile_changes(
  id uuid primary key default gen_random_uuid(), contractor_id uuid references public.team_members,
  payload jsonb, kind text, status text, submitted_at timestamptz, reviewed_by text, reviewed_at timestamptz);
create table public.profile_audit_log(contractor_id uuid, changed_by text, field text, new_value text, action text);
\ir ../supabase/migrations/20261228180000_contractor_onboarding.sql
do $$
declare
  who uuid := gen_random_uuid();
  a jsonb;
  b jsonb;
  m public.team_members%rowtype;
begin
  insert into public.team_members(id,onboarding_status,payment_method,account_number) values(who,'invited','ACH','dummy');
  a := public.submit_contractor_onboarding(who,'{}','first','test','onboarding');
  assert (select onboarding_status from public.team_members where id=who)='pending';
  b := public.submit_contractor_onboarding(who,'{}','first','test','onboarding');
  assert a->>'change_id'=b->>'change_id' and b->>'created'='false';
  perform public.submit_contractor_onboarding(who,'{"payment_method":"Wire","bank_id":"wire","city":"Old"}','second','test','edit');
  perform public.submit_contractor_onboarding(who,'{"w8bene_url":"example.pdf"}','third','test','edit');
  b := public.submit_contractor_onboarding(who,'{"recipient_account":"wire-test"}','fourth','test','edit');
  perform public.submit_contractor_onboarding(who,'{"city":"New"}',null,'operator','admin');
  begin
    perform public.review_contractor_onboarding((a->>'change_id')::uuid,'approve','operator');
    raise exception 'Stale submission must fail';
  exception when no_data_found then null;
  end;
  perform public.review_contractor_onboarding((b->>'change_id')::uuid,'approve','operator');
  select * into strict m from public.team_members where id=who;
  assert m.city='New' and m.onboarding_status='active';
  assert m.w8bene_url='example.pdf' and m.w9_url is null;
  assert m.account_number is null and m.recipient_account='wire-test' and m.bank_id='wire';
  b := public.submit_contractor_onboarding(who,'{"payment_method":"ACH"}','fifth','test','edit');
  assert (select onboarding_status from public.team_members where id=who)='active';
  perform public.review_contractor_onboarding((b->>'change_id')::uuid,'reject','operator');
  select * into strict m from public.team_members where id=who;
  assert m.payment_method='Wire' and m.onboarding_status='active';
  assert not exists(select 1 from public.contractor_profile_changes where status='pending');
  assert not has_function_privilege('anon','public.submit_contractor_onboarding(uuid,jsonb,text,text,text)','EXECUTE');
end $$;
rollback;
