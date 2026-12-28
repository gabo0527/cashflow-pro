-- The authenticated server handles these requests. Keep unrelated portal queries usable.
revoke all on public.contractor_profile_changes,public.profile_audit_log from anon, authenticated;
grant all on public.contractor_profile_changes,public.profile_audit_log to service_role;
revoke select on public.team_members from anon;
grant select (id,name,email,status,cost_type,cost_amount,company_id,phone,address,city,state,zip,country,entity_name,onboarding_status,role,employment_type,member_type) on public.team_members to anon;
create or replace function public.onboarding_encryption_candidates()
returns table(source text,id uuid,row_version text,fields jsonb)
language sql stable set search_path='' as $$
with records as (
 select 'changes' as src,c.id,c.xmin::text as ver,c.payload as obj from public.contractor_profile_changes c
 union all select 'member',t.id,t.xmin::text,to_jsonb(t) from public.team_members t
 where exists(select from public.contractor_profile_changes c where c.contractor_id=t.id)
)
select r.src,r.id,r.ver,jsonb_object_agg(j.key,j.value)
from records r cross join lateral jsonb_each_text(r.obj) j
where j.key in ('tax_id','routing_number','account_number','swift_code','iban','clabe','bank_id','recipient_account')
 and j.value<>'' and j.value not like 'enc:v1:%'
group by r.src,r.id,r.ver
$$;
create or replace function public.secure_onboarding_row(p_id uuid,p_source text,p_actor text,p_fields jsonb,p_version text)
returns void language plpgsql set search_path='' as $$
declare owner_id uuid;
begin
 if exists(select from jsonb_each_text(p_fields) where key not in ('tax_id','routing_number','account_number','swift_code','iban','clabe','bank_id','recipient_account') or value not like 'enc:v1:%') then raise exception 'Invalid encrypted fields'; end if;
 if p_source='member' then
   select id into strict owner_id from public.team_members where id=p_id and xmin::text=p_version for update;
   perform public.apply_onboarding_patch(p_id,p_fields);
 elsif p_source='changes' then
   update public.contractor_profile_changes set payload=payload||p_fields where id=p_id and xmin::text=p_version returning contractor_id into strict owner_id;
 else raise exception 'Invalid record type';
 end if;
 insert into public.profile_audit_log(contractor_id,changed_by,field,action) values(owner_id,p_actor,p_source,'encrypt_onboarding');
end $$;
revoke all on function public.onboarding_encryption_candidates(), public.secure_onboarding_row(uuid,text,text,jsonb,text) from public,anon,authenticated;
grant execute on function public.onboarding_encryption_candidates(), public.secure_onboarding_row(uuid,text,text,jsonb,text) to service_role;
grant select(id,status) on public.contractor_profile_changes to authenticated;
