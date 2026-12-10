-- Extend the AN custody workspace summary with lifetime totals.
-- Employee advances are already recorded as expense movements with source_type='employee_advance'.
create or replace function public.admin_get_expense_custody_workspace()
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_owner uuid;
  v_balance numeric(14,2);
  v_funding_total numeric(14,2);
  v_expenses_total numeric(14,2);
  v_advances_total numeric(14,2);
  v_movements jsonb;
begin
  if not exists(
    select 1 from private.user_roles r
    where r.user_id=(select auth.uid()) and r.role='admin'
  ) then
    raise exception 'admin access required' using errcode='42501';
  end if;

  select r.user_id into v_owner
  from private.user_roles r
  where r.role='admin'
  order by r.user_id
  limit 1;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_owner::text));

  select coalesce(sum(
    case when movement_type in ('funding','return') then amount else -amount end
  ),0)::numeric(14,2)
  into v_balance
  from public.expense_custody_movements
  where owner_id=v_owner;

  select
    coalesce(sum(amount) filter(where movement_type='funding'),0)::numeric(14,2),
    coalesce(sum(amount) filter(where movement_type='expense' and source_type<>'employee_advance'),0)::numeric(14,2),
    coalesce(sum(amount) filter(where movement_type='expense' and source_type='employee_advance'),0)::numeric(14,2)
  into v_funding_total,v_expenses_total,v_advances_total
  from public.expense_custody_movements
  where owner_id=v_owner;

  select coalesce(jsonb_agg(to_jsonb(x) order by x.movement_date desc,x.created_at desc),'[]'::jsonb)
  into v_movements
  from (
    select id,movement_type,amount,movement_date,description,source_type,created_at
    from public.expense_custody_movements
    where owner_id=v_owner
    order by movement_date desc,created_at desc
    limit 300
  ) x;

  return jsonb_build_object(
    'custody_balance',v_balance,
    'funding_total',v_funding_total,
    'expenses_total',v_expenses_total,
    'advances_total',v_advances_total,
    'disbursed_total',v_expenses_total+v_advances_total,
    'custody_movements',v_movements,
    'custody_holder','AN'
  );
end;
$function$;
