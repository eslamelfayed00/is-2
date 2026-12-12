-- Owner-only deletion for standalone cashbook transactions.
-- Linked entries must be changed from their source module to preserve accounting consistency.
create or replace function private.is_is_motors_owner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from private.user_roles r
    where r.user_id = (select auth.uid())
      and r.role = 'admin'
      and r.user_id = (
        select owner_role.user_id
        from private.user_roles owner_role
        where owner_role.role = 'admin'
        order by owner_role.created_at asc, owner_role.user_id asc
        limit 1
      )
  );
$function$;
revoke all on function private.is_is_motors_owner() from public, anon, authenticated;

create or replace function public.get_my_is_motors_owner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(private.is_is_motors_owner(), false);
$function$;
revoke all on function public.get_my_is_motors_owner() from public, anon;
grant execute on function public.get_my_is_motors_owner() to authenticated;

create or replace function public.delete_financial_transaction(p_transaction_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_tx public.financial_transactions%rowtype;
begin
  if not coalesce(private.is_is_motors_owner(), false) then
    raise exception 'هذه العملية متاحة لمالك النظام فقط.' using errcode = '42501';
  end if;

  select * into v_tx
  from public.financial_transactions
  where id = p_transaction_id and user_id = (select auth.uid())
  for update;

  if not found then
    raise exception 'المعاملة غير موجودة أو لا تملك صلاحية الوصول إليها.' using errcode = 'P0002';
  end if;
  if v_tx.is_legacy then
    raise exception 'لا يمكن حذف حركة افتتاحية مرحّلة من السجلات القديمة.' using errcode = '22023';
  end if;
  if v_tx.category = 'reversal' or v_tx.reversal_of is not null then
    raise exception 'لا يمكن حذف قيد عكسي من دفتر الحركة.' using errcode = '22023';
  end if;
  if exists (select 1 from public.financial_transactions child where child.reversal_of = v_tx.id) then
    raise exception 'لا يمكن حذف المعاملة لأنها مرتبطة بقيد عكسي.' using errcode = '23503';
  end if;
  if coalesce(v_tx.source_type, '') = any(array[
    'expense','capital','car_cash','car_sale_payment','car_purchase_payment',
    'rental_income','rental_expense','rental_deposit','rental_deposit_refund',
    'finance_commission'
  ]) then
    raise exception 'هذه الحركة مرتبطة بسجل في قسم آخر. احذف أو عدّل السجل الأصلي من قسمه.' using errcode = '23514';
  end if;

  insert into public.audit_logs(user_id,event_type,entity_type,entity_id,description,before_data,after_data,created_by)
  values (v_tx.user_id,'delete','financial_transactions',v_tx.id::text,
    'حذف معاملة من دفتر الحركة والخزينة بواسطة مالك النظام',
    pg_catalog.to_jsonb(v_tx),null,(select auth.uid()));

  delete from public.financial_transactions where id = v_tx.id;
  return pg_catalog.jsonb_build_object('deleted',true,'transaction_id',v_tx.id,'amount',v_tx.amount);
end;
$function$;
revoke all on function public.delete_financial_transaction(uuid) from public, anon;
grant execute on function public.delete_financial_transaction(uuid) to authenticated;
