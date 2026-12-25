-- Assertions after applying the legacy-backup and server-session migrations.
do $assert$
declare
  v_user uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  v_session uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  v_ok boolean;
  v_setting text;
begin
  if not (select relrowsecurity from pg_class where oid='public.app_records_manual_backups'::regclass) then
    raise exception 'legacy manual backup table RLS was not enabled';
  end if;
  if has_table_privilege('anon','public.app_records_manual_backups','select')
     or has_table_privilege('authenticated','public.app_records_manual_backups','select') then
    raise exception 'browser roles still have access to legacy manual backups';
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname='public' and tablename='session_fixture'
      and policyname='fixture authenticated reads'
      and qual like '%is_current_session_active%'
  ) then raise exception 'public RLS policy was not session guarded'; end if;

  if not exists (
    select 1 from pg_policies
    where schemaname='storage' and tablename='objects'
      and policyname='fixture storage reads'
      and qual like '%is_current_session_active%'
  ) then raise exception 'Storage RLS policy was not session guarded'; end if;

  select setting into v_setting
  from pg_db_role_setting s
  cross join lateral unnest(s.setconfig) as setting
  where s.setrole='authenticator'::regrole and setting like 'pgrst.db_pre_request=%'
  limit 1;
  if v_setting is null then raise exception 'PostgREST pre-request hook was not configured'; end if;
  if pg_get_functiondef('private.enforce_active_auth_session()'::regprocedure) not like '%pg_advisory_xact_lock_shared%'
     or pg_get_functiondef('private.enforce_active_auth_session()'::regprocedure) not like '%pg_advisory_xact_lock(%' then
    raise exception 'session transaction locks are missing';
  end if;

  insert into auth.users(id) values(v_user);
  perform set_config('request.jwt.claims',
    json_build_object('sub',v_user::text,'role','authenticated','session_id',v_session::text)::text, true);
  perform set_config('request.path','rpc/register_current_session',true);
  -- A brand-new authenticated session is allowed through only to register itself.
  perform private.enforce_active_auth_session();

  select public.register_current_session() into v_ok;
  if v_ok is distinct from true then raise exception 'new session registration failed'; end if;
  if public.is_current_session_active() is distinct from true then raise exception 'new session is not active'; end if;

  update private.auth_session_registry
  set last_activity_at=statement_timestamp()-interval '4 minutes'
  where session_id=v_session;
  if public.register_current_session() is distinct from true then raise exception 'active session re-registration failed'; end if;
  if (select last_activity_at > statement_timestamp()-interval '3 minutes' from private.auth_session_registry where session_id=v_session) then
    raise exception 'session registration incorrectly refreshed the idle timer';
  end if;

  perform set_config('request.path','session_fixture',true);
  perform private.enforce_active_auth_session();

  update private.auth_session_registry
  set last_activity_at=statement_timestamp()-interval '6 minutes'
  where session_id=v_session;
  if public.register_current_session() is distinct from false then raise exception 'expired session was revived by registration'; end if;
  if public.touch_current_session() is distinct from false then raise exception 'expired idle session was renewed'; end if;
  if public.is_current_session_active() is distinct from false then raise exception 'idle session remained active'; end if;

  begin
    perform private.enforce_active_auth_session();
    raise exception 'expired session unexpectedly passed pre-request hook';
  exception when sqlstate 'PGRST' then
    null;
  end;

  update private.auth_session_registry
  set last_activity_at=statement_timestamp(), absolute_expires_at=statement_timestamp()-interval '1 second'
  where session_id=v_session;
  if public.is_current_session_active() is distinct from false then raise exception 'absolute session expiry was not enforced'; end if;

  -- Even an expired session may revoke itself; this route takes the exclusive
  -- transaction lock and waits for any in-flight shared-lock requests.
  perform set_config('request.path','rpc/revoke_current_session',true);
  perform private.enforce_active_auth_session();
  if public.revoke_current_session() is distinct from true then raise exception 'session revocation failed'; end if;
  if public.is_current_session_active() is distinct from false then raise exception 'revoked session remained active'; end if;
end;
$assert$;
