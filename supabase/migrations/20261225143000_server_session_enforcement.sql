-- Server-enforced per-auth-session idle and absolute expiry.
-- This migration is additive: it does not modify business tables, balances,
-- financial formulas, user roles, or existing financial records.

begin;

create table if not exists private.auth_session_registry (
  session_id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default clock_timestamp(),
  last_activity_at timestamptz not null default clock_timestamp(),
  absolute_expires_at timestamptz not null,
  revoked_at timestamptz
);

create index if not exists auth_session_registry_user_id_idx
  on private.auth_session_registry(user_id);

alter table private.auth_session_registry enable row level security;
revoke all on table private.auth_session_registry from public, anon, authenticated, service_role;

create or replace function private.current_auth_session_id()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_session_id text;
begin
  v_session_id := auth.jwt() ->> 'session_id';
  if v_session_id is null or v_session_id = '' then
    return null;
  end if;
  begin
    return v_session_id::uuid;
  exception when invalid_text_representation then
    return null;
  end;
end;
$function$;

create or replace function private.is_current_session_active()
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from private.auth_session_registry s
    where s.session_id = private.current_auth_session_id()
      and s.user_id = auth.uid()
      and s.revoked_at is null
      and s.last_activity_at > statement_timestamp() - interval '5 minutes'
      and s.absolute_expires_at > statement_timestamp()
  );
$function$;

create or replace function public.register_current_session()
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_session_id uuid := private.current_auth_session_id();
  v_registered boolean := false;
begin
  if v_user_id is null or v_session_id is null then
    return false;
  end if;

  insert into private.auth_session_registry(
    session_id, user_id, created_at, last_activity_at, absolute_expires_at
  )
  values (
    v_session_id, v_user_id, clock_timestamp(), clock_timestamp(),
    clock_timestamp() + interval '8 hours'
  )
  on conflict (session_id) do update
    set last_activity_at = clock_timestamp()
    where private.auth_session_registry.user_id = excluded.user_id
      and private.auth_session_registry.revoked_at is null
      and private.auth_session_registry.last_activity_at > statement_timestamp() - interval '5 minutes'
      and private.auth_session_registry.absolute_expires_at > statement_timestamp()
  returning true into v_registered;

  return coalesce(v_registered, false);
end;
$function$;

create or replace function public.touch_current_session()
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_session_id uuid := private.current_auth_session_id();
begin
  if v_user_id is null or v_session_id is null then
    return false;
  end if;

  update private.auth_session_registry
  set last_activity_at = clock_timestamp()
  where session_id = v_session_id
    and user_id = v_user_id
    and revoked_at is null
    and last_activity_at > statement_timestamp() - interval '5 minutes'
    and absolute_expires_at > statement_timestamp();

  return found;
end;
$function$;

create or replace function public.is_current_session_active()
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select private.is_current_session_active();
$function$;

create or replace function public.revoke_current_session()
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_session_id uuid := private.current_auth_session_id();
begin
  if v_user_id is null or v_session_id is null then
    return false;
  end if;

  update private.auth_session_registry
  set revoked_at = coalesce(revoked_at, clock_timestamp())
  where session_id = v_session_id
    and user_id = v_user_id
    and revoked_at is null;

  return found;
end;
$function$;

create or replace function private.enforce_active_auth_session()
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := auth.jwt() ->> 'role';
  v_path text := coalesce(current_setting('request.path', true), '');
begin
  -- Auth API and anonymous integrations are not user sessions.
  if v_role is distinct from 'authenticated' then
    return;
  end if;

  -- A newly authenticated session must be able to register itself exactly once.
  -- The registration RPC independently binds the row to auth.uid() and JWT session_id.
  if v_path in ('rpc/register_current_session', '/rpc/register_current_session') then
    return;
  end if;

  if not private.is_current_session_active() then
    raise sqlstate 'PGRST' using
      message = json_build_object(
        'code', 'SESSION_EXPIRED',
        'message', 'انتهت صلاحية الجلسة بسبب عدم النشاط أو تجاوز المدة القصوى. سجّل الدخول مرة أخرى.',
        'details', null,
        'hint', null
      )::text,
      detail = json_build_object('status', 401)::text;
  end if;
end;
$function$;

-- The pre-request hook protects all authenticated PostgREST table and RPC
-- requests, including SECURITY DEFINER RPCs. Storage and Realtime are guarded
-- separately by the RLS policies below.
grant usage on schema private to authenticator, authenticated, service_role;
grant execute on function private.enforce_active_auth_session() to authenticator, authenticated, service_role;
grant execute on function private.is_current_session_active() to authenticated, service_role;
grant execute on function private.current_auth_session_id() to authenticated, service_role;

revoke all on function public.register_current_session() from public, anon;
revoke all on function public.touch_current_session() from public, anon;
revoke all on function public.is_current_session_active() from public, anon;
revoke all on function public.revoke_current_session() from public, anon;

grant execute on function public.register_current_session() to authenticated;
grant execute on function public.touch_current_session() to authenticated;
grant execute on function public.is_current_session_active() to authenticated, service_role;
grant execute on function public.revoke_current_session() to authenticated;

alter role authenticator set pgrst.db_pre_request = 'private.enforce_active_auth_session';
notify pgrst, 'reload config';

-- Add the same session check to existing authenticated RLS policies so
-- Realtime and Storage authorization do not rely on the Data API hook.
do $policy_guard$
declare
  p record;
  v_sql text;
  v_using text;
  v_check text;
begin
  for p in
    select schemaname, tablename, policyname, roles, qual, with_check
    from pg_policies
    where schemaname = 'public'
      and roles::text like '%authenticated%'
  loop
    v_using := case when p.qual is null then null
      else '(' || p.qual || ') AND (SELECT private.is_current_session_active())' end;
    v_check := case when p.with_check is null then null
      else '(' || p.with_check || ') AND (SELECT private.is_current_session_active())' end;

    v_sql := format('ALTER POLICY %I ON %I.%I', p.policyname, p.schemaname, p.tablename);
    if v_using is not null then
      v_sql := v_sql || ' USING (' || v_using || ')';
    end if;
    if v_check is not null then
      v_sql := v_sql || ' WITH CHECK (' || v_check || ')';
    end if;
    execute v_sql;
  end loop;

  for p in
    select schemaname, tablename, policyname, roles, qual, with_check
    from pg_policies
    where schemaname = 'storage'
      and tablename = 'objects'
      and roles::text like '%authenticated%'
  loop
    v_using := case when p.qual is null then null
      else '(' || p.qual || ') AND (SELECT private.is_current_session_active())' end;
    v_check := case when p.with_check is null then null
      else '(' || p.with_check || ') AND (SELECT private.is_current_session_active())' end;

    v_sql := format('ALTER POLICY %I ON %I.%I', p.policyname, p.schemaname, p.tablename);
    if v_using is not null then
      v_sql := v_sql || ' USING (' || v_using || ')';
    end if;
    if v_check is not null then
      v_sql := v_sql || ' WITH CHECK (' || v_check || ')';
    end if;
    execute v_sql;
  end loop;
end;
$policy_guard$;

commit;
