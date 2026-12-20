-- Fix trader advance deletion when authenticated admins lack UPDATE on the
-- financial_transactions table. The advance row itself remains locked, which
-- serializes deletion attempts for the same movement. Reading the linked
-- finance row does not require FOR UPDATE; the reversal is still inserted
-- under the existing admin-only INSERT policy in the same transaction.
create or replace function public.delete_trader_advance_movement(p_id uuid)
returns void
language plpgsql
set search_path to ''
as $function$
declare
  v_user uuid := auth.uid();
  v_row public.trader_advance_movements;
  v_old_tx public.financial_transactions;
begin
  if v_user is null or not (select private.is_is_motors_admin()) then
    raise exception 'غير مصرح بحذف الحركة';
  end if;

  select * into v_row
  from public.trader_advance_movements
  where id=p_id and user_id=v_user
  for update;

  if not found then
    raise exception 'الحركة غير موجودة أو تم حذفها بالفعل';
  end if;

  if v_row.movement_type='disbursement' then
    if exists (
      select 1 from public.trader_advance_movements c
      cross join lateral jsonb_array_elements(c.allocations) a(value)
      where c.user_id=v_user and c.movement_type='collection'
        and a.value->>'advance_id'=v_row.id::text
    ) or exists (
      select 1 from public.trader_advance_movements c
      where c.user_id=v_user and c.movement_type='commission_collection'
        and c.related_advance_id=v_row.id
    ) then
      raise exception 'لا يمكن حذف سلفة عليها تحصيل أصل أو عمولة. احذف التحصيلات المرتبطة أولًا.';
    end if;
  end if;

  select tx.* into v_old_tx
  from public.financial_transactions tx
  where tx.user_id=v_user
    and tx.source_type in ('trader_advance','trader_advance_commission')
    and tx.source_id=p_id::text
    and not exists (
      select 1 from public.financial_transactions rev
      where rev.user_id=v_user and rev.reversal_of=tx.id
    )
  order by tx.created_at desc
  limit 1;

  if found then
    insert into public.financial_transactions
      (user_id,transaction_date,direction,category,payment_method,amount,person_name,description,reference,source_type,source_id,source_key,is_legacy,reversal_of,created_by)
    values
      (v_user,current_date,
       case when v_old_tx.direction='inflow' then 'outflow' else 'inflow' end,
       'reversal',v_old_tx.payment_method,v_old_tx.amount,v_old_tx.person_name,
       'عكس حركة محذوفة من دفتر السلف — '||v_old_tx.description,
       p_id::text,v_old_tx.source_type,p_id::text,
       'tadv-delete-reversal:'||v_old_tx.id::text||':'||gen_random_uuid()::text,
       false,v_old_tx.id,v_user);
  end if;

  delete from public.trader_advance_movements
  where id=p_id and user_id=v_user;
end;
$function$;
