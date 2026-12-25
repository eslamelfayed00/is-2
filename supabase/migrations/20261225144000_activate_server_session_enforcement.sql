-- Activate server-side session enforcement after all application entry points
-- have been deployed with register/touch and session checks.

begin;

create or replace function private.enforce_active_auth_session()
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := auth.jwt() ->> 'role';
  v_path text := coalesce(current_setting('request.path', true), '');
  v_user_id uuid := auth.uid();
  v_session_id uuid := private.current_auth_session_id();
  v_lock_key bigint;
begin
  -- Auth API and anonymous integrations are not user sessions.
  if v_role is distinct from 'authenticated' then
    return;
  end if;

  if v_user_id is null or v_session_id is null then
    raise sqlstate 'PGRST' using
      message = json_build_object(
        'code', 'SESSION_EXPIRED',
        'message', 'تعذر التحقق من جلسة الدخول. سجّل الدخول مرة أخرى.',
        'details', null,
        'hint', null
      )::text,
      detail = json_build_object('status', 401)::text;
  end if;

  v_lock_key := hashtextextended(v_user_id::text || ':' || v_session_id::text, 0);

  -- Session registration participates in the same transaction lock, but is
  -- exempt from the active-row check so a new login can create its row.
  if v_path in ('rpc/register_current_session', '/rpc/register_current_session') then
    perform pg_advisory_xact_lock_shared(v_lock_key);
    return;
  end if;

  -- Revocation takes the exclusive lock. It waits for all in-flight Data API
  -- transactions in every tab to finish before marking the session revoked.
  if v_path in ('rpc/revoke_current_session', '/rpc/revoke_current_session') then
    perform pg_advisory_xact_lock(v_lock_key);
    return;
  end if;

  -- Every other authenticated request holds a shared lock for its full DB
  -- transaction, so revocation cannot cut across a financial write.
  perform pg_advisory_xact_lock_shared(v_lock_key);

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
