-- Only server actions read submission payloads or create document access links.
create table if not exists public.onboarding_requests (
  contractor_id uuid primary key references public.team_members(id) on delete cascade,
  request text not null check(length(request)<=1500),
  requested_by text not null,
  updated_at timestamptz not null default now()
);
alter table public.onboarding_requests enable row level security;
revoke all on public.onboarding_requests from anon,authenticated,public;
grant all on public.onboarding_requests to service_role;
create table if not exists public.onboarding_documents (
  id uuid primary key default gen_random_uuid(),
  contractor_id uuid not null references public.team_members(id) on delete cascade,
  path text unique not null,
  label text not null,
  uploaded_by text not null,
  created_at timestamptz default now()
);
alter table public.onboarding_documents enable row level security;
revoke all on public.onboarding_documents from anon,authenticated,public;
grant all on public.onboarding_documents to service_role;
insert into storage.buckets(id,name,public) values ('onboarding-private','onboarding-private',false) on conflict(id) do nothing;
do $$ begin
 if not exists(select from storage.buckets where id='onboarding-private' and not public) then raise exception 'Private storage required'; end if;
end $$;
create policy onboarding_documents_server_only on storage.objects as restrictive for all to anon,authenticated
 using (bucket_id <> 'onboarding-private' and not (bucket_id='contractor-uploads' and split_part(name,'/',1) in ('tax-forms','contracts')))
 with check (bucket_id <> 'onboarding-private' and not (bucket_id='contractor-uploads' and split_part(name,'/',1) in ('tax-forms','contracts')));
create or replace function public.onboarding_legacy_paths()
returns table(path text) language sql stable set search_path='' as $$
 select name from storage.objects where bucket_id='contractor-uploads'
 and split_part(name,'/',1) in ('contracts','tax-forms') and split_part(name,'/',2) ~ '^[0-9a-f-]{36}$'
$$;
revoke all on function public.onboarding_legacy_paths() from public,anon,authenticated;
grant execute on function public.onboarding_legacy_paths() to service_role;
