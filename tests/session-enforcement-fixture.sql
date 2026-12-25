-- Minimal PostgreSQL/Supabase contract fixture for session migration tests.
do $roles$
begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
  if not exists (select 1 from pg_roles where rolname='authenticator') then create role authenticator nologin; end if;
end;
$roles$;

create schema if not exists auth;
create schema if not exists private;
create schema if not exists storage;

create table auth.users (id uuid primary key);
create or replace function auth.jwt()
returns jsonb language sql stable
as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb); $$;
create or replace function auth.uid()
returns uuid language sql stable
as $$ select nullif(auth.jwt()->>'sub','')::uuid; $$;

create table public.app_records_manual_backups (id bigint generated always as identity primary key, payload jsonb);
grant select, insert, update, delete on public.app_records_manual_backups to anon, authenticated;

create table public.session_fixture (id integer primary key, value text);
alter table public.session_fixture enable row level security;
create policy "fixture authenticated reads" on public.session_fixture
  for select to authenticated using (true);
create policy "fixture authenticated writes" on public.session_fixture
  for insert to authenticated with check (true);

create table storage.objects (id bigint generated always as identity primary key, name text, bucket_id text);
alter table storage.objects enable row level security;
create policy "fixture storage reads" on storage.objects
  for select to authenticated using (true);
create policy "fixture storage writes" on storage.objects
  for insert to authenticated with check (true);
