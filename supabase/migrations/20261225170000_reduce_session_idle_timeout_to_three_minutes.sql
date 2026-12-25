-- Tighten idle session expiry from five minutes to three minutes.
-- Absolute session age remains eight hours; no business or financial data changes.

begin;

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
      and s.last_activity_at > statement_timestamp() - interval '3 minutes'
      and s.absolute_expires_at > statement_timestamp()
  );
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
    and last_activity_at > statement_timestamp() - interval '3 minutes'
    and absolute_expires_at > statement_timestamp();

  return found;
end;
$function$;

commit;
