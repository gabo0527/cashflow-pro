-- RPCs are restricted to the service role. All mutations lock the member first.
alter table public.contractor_profile_changes
  add column if not exists submission_fingerprint text,
  add column if not exists notification_sent_at timestamptz,
  add column if not exists notification_failed boolean not null default false;

create index if not exists contractor_changes_latest_idx on public.contractor_profile_changes
  (contractor_id,submitted_at desc,id desc);

-- Apply a payment/tax switch as a unit. Keep unrelated pending fields, including
-- signed PDFs submitted in earlier steps. JSON null denotes an explicit clear.
create or replace function public.onboarding_patch(p_base jsonb, p_delta jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  d jsonb;
  k text;
  method text;
  form_type text;
  ach text[] := array['account_type','routing_number','account_number'];
  wire text[] := array['swift_code','clabe','iban','intermediary_bank','bank_address','bank_id_type','bank_id','bank_address_1','bank_address_2','bank_address_3','recipient_name','recipient_account','recipient_address_1','recipient_address_2','recipient_address_3'];
begin
  select coalesce(jsonb_object_agg(key,value),'{}'::jsonb) into d
    from jsonb_each(p_delta)
    where key = any(array[
      'name','phone','entity_name','entity_type','residency_status',
      'address','city','state','zip','country',
      'ap_contact_name','ap_email','ap_phone','payment_method','bank_name',
      'account_type','routing_number','account_number','swift_code','clabe',
      'iban','intermediary_bank','bank_address','bank_id_type','bank_id',
      'bank_address_1','bank_address_2','bank_address_3','recipient_name','recipient_account',
      'recipient_address_1','recipient_address_2','recipient_address_3','tax_id','tax_id_type',
      'tax_form_type','w9_url','w8ben_url','w8bene_url','nda_url',
      'mspa_url','psa_schedule_url','nda_expires','mspa_expires','psa_expires'
    ]) and jsonb_typeof(value) in ('string','null');
  method := d->>'payment_method';
  if method in ('ACH','Wire') then
    foreach k in array (case when method='ACH' then wire else ach end) loop
      d := d || jsonb_build_object(k,null::text);
    end loop;
    if (p_base->>'payment_method') is distinct from method and not (d ? 'bank_name') then
      d := d || '{"bank_name":null}'::jsonb;
    end if;
  end if;
  form_type := case
    when nullif(d->>'w9_url','') is not null then 'W-9'
    when nullif(d->>'w8ben_url','') is not null then 'W-8BEN'
    when nullif(d->>'w8bene_url','') is not null then 'W-8BEN-E'
    else coalesce(d->>'tax_form_type',case d->>'residency_status'
      when 'US' then 'W-9' when 'Foreign-Individual' then 'W-8BEN' when 'Foreign-Entity' then 'W-8BEN-E' end)
    end;
  if form_type in ('W-9','W-8BEN','W-8BEN-E') then
    if p_base->>'tax_form_type' is not null and p_base->>'tax_form_type' <> form_type then
      d := '{"tax_id":null,"tax_id_type":null}'::jsonb || d;
    end if;
    d := d || jsonb_build_object('tax_form_type',form_type,'residency_status',
      case form_type when 'W-9' then 'US' when 'W-8BEN' then 'Foreign-Individual' else 'Foreign-Entity' end);
    if form_type <> 'W-9' then d := d || '{"w9_url":null}'::jsonb; end if;
    if form_type <> 'W-8BEN' then d := d || '{"w8ben_url":null}'::jsonb; end if;
    if form_type <> 'W-8BEN-E' then d := d || '{"w8bene_url":null}'::jsonb; end if;
  end if;
  return d;
end $$;

create or replace function public.apply_onboarding_patch(p_id uuid,p_patch jsonb)
returns void language plpgsql set search_path = '' as $$
declare
  v public.team_members%rowtype;
begin
  select * into strict v from public.team_members where id=p_id for update;
  v := jsonb_populate_record(v,public.onboarding_patch(to_jsonb(v),p_patch));
  update public.team_members set
    name = v.name,
    phone = v.phone,
    entity_name = v.entity_name,
    entity_type = v.entity_type,
    residency_status = v.residency_status,
    address = v.address,
    city = v.city,
    state = v.state,
    zip = v.zip,
    country = v.country,
    ap_contact_name = v.ap_contact_name,
    ap_email = v.ap_email,
    ap_phone = v.ap_phone,
    payment_method = v.payment_method,
    bank_name = v.bank_name,
    account_type = v.account_type,
    routing_number = v.routing_number,
    account_number = v.account_number,
    swift_code = v.swift_code,
    clabe = v.clabe,
    iban = v.iban,
    intermediary_bank = v.intermediary_bank,
    bank_address = v.bank_address,
    bank_id_type = v.bank_id_type,
    bank_id = v.bank_id,
    bank_address_1 = v.bank_address_1,
    bank_address_2 = v.bank_address_2,
    bank_address_3 = v.bank_address_3,
    recipient_name = v.recipient_name,
    recipient_account = v.recipient_account,
    recipient_address_1 = v.recipient_address_1,
    recipient_address_2 = v.recipient_address_2,
    recipient_address_3 = v.recipient_address_3,
    tax_id = v.tax_id,
    tax_id_type = v.tax_id_type,
    tax_form_type = v.tax_form_type,
    w9_url = v.w9_url,
    w8ben_url = v.w8ben_url,
    w8bene_url = v.w8bene_url,
    nda_url = v.nda_url,
    mspa_url = v.mspa_url,
    psa_schedule_url = v.psa_schedule_url,
    nda_expires = v.nda_expires,
    mspa_expires = v.mspa_expires,
    psa_expires = v.psa_expires
    where id=p_id;
end $$;

create or replace function public.submit_contractor_onboarding(
  p_contractor_id uuid,p_payload jsonb,p_fingerprint text,p_actor text,p_kind text
) returns jsonb language plpgsql set search_path = '' as $$
declare
  member public.team_members%rowtype;
  prev public.contractor_profile_changes%rowtype;
  patch jsonb;
  merged jsonb := '{}';
  new_id uuid;
  keys text[];
begin
  if p_kind is null or p_kind not in ('admin','edit','onboarding') or jsonb_typeof(p_payload) is distinct from 'object' then
    raise exception 'Invalid onboarding request';
  end if;
  select * into strict member from public.team_members where id=p_contractor_id for update;
  if p_kind='admin' then
    patch := public.onboarding_patch(to_jsonb(member),p_payload);
    select array_agg(key) into keys from jsonb_object_keys(patch) key;
    if keys is not null then
      perform public.apply_onboarding_patch(p_contractor_id,patch);
      -- A pending change may no longer override these manually completed fields.
      update public.contractor_profile_changes set payload=payload-keys
        where contractor_id=p_contractor_id and status='pending';
      insert into public.profile_audit_log(contractor_id,changed_by,field,new_value,action)
        values(p_contractor_id,p_actor,'onboarding',array_to_string(keys,','),'admin_update');
    end if;
    return jsonb_build_object('created',false,'change_id',null);
  end if;

  select * into prev from public.contractor_profile_changes
    where contractor_id=p_contractor_id order by submitted_at desc,id desc limit 1;
  if prev.submission_fingerprint=p_fingerprint and prev.status in ('pending','approved')
      and (prev.status='pending' or coalesce(member.onboarding_status,'active') not in ('invited','onboarding')) then
    return jsonb_build_object('created',false,'change_id',prev.id,'summary',to_jsonb(member)||prev.payload);
  end if;
  for prev in select * from public.contractor_profile_changes
    where contractor_id=p_contractor_id and status='pending' order by submitted_at,id for update
  loop
    merged := merged || public.onboarding_patch(to_jsonb(member)||merged,prev.payload);
  end loop;
  patch := public.onboarding_patch(to_jsonb(member)||merged,p_payload);
  merged := merged || patch;
  update public.contractor_profile_changes set status='superseded'
    where contractor_id=p_contractor_id and status='pending';
  insert into public.contractor_profile_changes(contractor_id,payload,kind,status,submission_fingerprint,submitted_at)
    values(p_contractor_id,merged,p_kind,'pending',p_fingerprint,clock_timestamp()) returning id into new_id;
  if member.onboarding_status in ('invited','onboarding') then
    update public.team_members set onboarding_status='pending' where id=p_contractor_id;
  end if;
  insert into public.profile_audit_log(contractor_id,changed_by,field,new_value,action)
    values(p_contractor_id,p_actor,'onboarding',new_id::text,'submit');
  return jsonb_build_object('created',true,'change_id',new_id,'summary',to_jsonb(member)||merged);
end $$;

create or replace function public.review_contractor_onboarding(p_change_id uuid,p_action text,p_actor text)
returns text language plpgsql set search_path = '' as $$
declare
  member_id uuid;
  item public.contractor_profile_changes%rowtype;
  result text;
begin
  if p_action is null or p_action not in ('approve','reject') then raise exception 'Invalid review action'; end if;
  select contractor_id into strict member_id from public.contractor_profile_changes where id=p_change_id;
  perform 1 from public.team_members where id=member_id for update;
  select * into strict item from public.contractor_profile_changes
    where id=p_change_id and contractor_id=member_id and status='pending' for update;
  if exists (select 1 from public.contractor_profile_changes where contractor_id=member_id
      and (submitted_at,id)>(item.submitted_at,item.id)) then
    raise no_data_found;
  end if;
  if p_action='approve' then
    perform public.apply_onboarding_patch(member_id,item.payload);
  end if;
  result := case when p_action='approve' then 'approved' else 'rejected' end;
  update public.contractor_profile_changes set status='superseded'
    where contractor_id=member_id and status='pending' and id<>p_change_id;
  update public.contractor_profile_changes set status=result, reviewed_by=p_actor, reviewed_at=now()
    where id=p_change_id;
  update public.team_members set onboarding_status='active' where id=member_id
    and onboarding_status in ('pending','invited','onboarding');
  insert into public.profile_audit_log(contractor_id,changed_by,field,new_value,action)
    values(member_id,p_actor,'onboarding',result,p_action);
  return result;
end $$;

revoke all on function public.onboarding_patch(jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.onboarding_patch(jsonb,jsonb) to service_role;

revoke all on function public.apply_onboarding_patch(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.apply_onboarding_patch(uuid,jsonb) to service_role;

revoke all on function public.submit_contractor_onboarding(uuid,jsonb,text,text,text) from public, anon, authenticated;
grant execute on function public.submit_contractor_onboarding(uuid,jsonb,text,text,text) to service_role;

revoke all on function public.review_contractor_onboarding(uuid,text,text) from public, anon, authenticated;
grant execute on function public.review_contractor_onboarding(uuid,text,text) to service_role;
