create or replace function public.expense_reviewer_get_workspace()
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $function$
declare
  v_owner uuid;
  v_payload jsonb;
  v_movements jsonb;
  v_balance numeric(14,2);
  v_custody_expenses_total numeric(14,2);
begin
  if not coalesce(private.is_is_motors_expense_reviewer(),false) then
    raise exception 'AN expense reviewer access required' using errcode='42501';
  end if;

  select r.user_id into v_owner from private.user_roles r
  where r.role='admin' order by r.user_id limit 1;
  if v_owner is null then raise exception 'system owner account not found' using errcode='P0002'; end if;

  select ar.payload into v_payload from public.app_records ar
  where ar.user_id=v_owner and ar.record_type='settings' and ar.record_key='main'
  order by ar.updated_at desc limit 1;
  if v_payload is null then raise exception 'system data record not found' using errcode='P0002'; end if;

  select coalesce(sum(case when movement_type in ('funding','return') then amount else -amount end),0)
  into v_balance from public.expense_custody_movements where owner_id=v_owner;

  select coalesce(sum(amount),0)::numeric(14,2) into v_custody_expenses_total
  from public.expense_custody_movements
  where owner_id=v_owner and movement_type='expense'
    and coalesce(source_type,'')<>'employee_advance';

  select coalesce(jsonb_agg(to_jsonb(x) order by x.movement_date desc,x.created_at desc),'[]'::jsonb)
  into v_movements from (
    select id,movement_type,amount,movement_date,description,source_type,created_at
    from public.expense_custody_movements where owner_id=v_owner
    order by movement_date desc,created_at desc limit 300
  ) x;

  return jsonb_build_object(
    'expenses',coalesce(v_payload->'expenses','[]'::jsonb),
    'cars',coalesce(v_payload->'cars','[]'::jsonb),
    'custody_balance',v_balance,
    'custody_expenses_total',v_custody_expenses_total,
    'custody_movements',v_movements
  );
end;
$function$;