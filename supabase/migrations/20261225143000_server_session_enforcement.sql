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
  on conflict (session_id) do nothing;

  -- Repeated calls must never refresh an existing session. Only the dedicated
  -- activity RPC may advance last_activity_at, and it enforces the idle window.
  if found then
    return true;
  end if;

  return private.is_current_session_active();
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



-- Phase one exposes only the narrowly scoped session lifecycle RPCs. The
-- request hook and RLS enforcement are activated in the second migration.
revoke all on function public.register_current_session() from public, anon;
revoke all on function public.touch_current_session() from public, anon;
revoke all on function public.is_current_session_active() from public, anon;
revoke all on function public.revoke_current_session() from public, anon;

grant execute on function public.register_current_session() to authenticated;
grant execute on function public.touch_current_session() to authenticated;
grant execute on function public.is_current_session_active() to authenticated, service_role;
grant execute on function public.revoke_current_session() to authenticated;

commit;
