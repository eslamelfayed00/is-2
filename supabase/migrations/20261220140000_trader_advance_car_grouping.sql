alter table public.trader_advance_movements
  add column if not exists car_id text,
  add column if not exists car_name text;

create index if not exists trader_advance_movements_car_idx
  on public.trader_advance_movements (user_id, car_id, trader_name, movement_type);

create or replace function public.save_trader_advance_movement_for_car(
  p_id uuid,
  p_movement_type text,
  p_trader_name text,
  p_amount numeric,
  p_movement_date date,
  p_payment_method text,
  p_note text default '',
  p_commission_amount numeric default 0,
  p_related_advance_id uuid default null,
  p_car_id text default null,
  p_car_name text default null
)
returns public.trader_advance_movements
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_row public.trader_advance_movements;
  v_existing public.trader_advance_movements;
  v_advance public.trader_advance_movements;
  v_due numeric(14,2);
  v_left numeric(14,2);
  v_part numeric(14,2);
  v_alloc jsonb := '[]'::jsonb;
  v_item record;
  v_car_name text := nullif(btrim(coalesce(p_car_name,'')),'');
begin
  if v_user is null or not (select private.is_is_motors_admin()) then
    raise exception 'غير مصرح بتنفيذ العملية';
  end if;
  if p_movement_type not in ('disbursement','collection','commission_collection') then
    raise exception 'نوع الحركة غير صحيح';
  end if;
  if p_id is not null then
    select * into v_existing from public.trader_advance_movements
    where id=p_id and user_id=v_user for update;
    if not found then raise exception 'الحركة غير موجودة'; end if;
    if v_existing.movement_type <> p_movement_type then raise exception 'لا يمكن تغيير نوع الحركة'; end if;
  end if;

  if p_movement_type='disbursement' then
    if (p_car_id is null and (p_id is null or v_existing.car_id is not null)) or v_car_name is null then raise exception 'اختر السيارة المرتبطة بالسلفة'; end if;
    if exists (
      select 1 from public.trader_advance_movements d
      where d.user_id=v_user and d.movement_type='disbursement'
        and d.car_id=p_car_id and d.trader_name<>btrim(p_trader_name)
        and (p_id is null or d.id<>p_id)
    ) then raise exception 'السيارة مرتبطة بالفعل بسلفة لتاجر آخر. راجع السلفة الحالية قبل تغيير التاجر.'; end if;
    if p_id is not null and v_existing.car_id is distinct from p_car_id and (
      exists (select 1 from public.trader_advance_movements c
        where c.user_id=v_user and c.movement_type='commission_collection' and c.related_advance_id=p_id)
      or exists (select 1 from public.trader_advance_movements c,
        lateral jsonb_array_elements(c.allocations) a(value)
        where c.user_id=v_user and c.movement_type='collection' and a.value->>'advance_id'=p_id::text)
    ) then raise exception 'لا يمكن نقل السلفة إلى سيارة أخرى بعد تسجيل تحصيلات عليها'; end if;

    v_row := public.save_trader_advance_movement(
      p_id,p_movement_type,p_trader_name,p_amount,p_movement_date,
      p_payment_method,p_note,p_commission_amount,p_related_advance_id
    );
    update public.trader_advance_movements set car_id=p_car_id, car_name=v_car_name
    where id=v_row.id and user_id=v_user returning * into v_row;
    return v_row;

  elsif p_movement_type='collection' then
    if v_car_name is null then raise exception 'حدد العربية المرتبطة بالتحصيل'; end if;
    select coalesce(sum(d.amount),0) into v_due
    from public.trader_advance_movements d
    where d.user_id=v_user and d.movement_type='disbursement'
      and d.trader_name=btrim(p_trader_name) and d.car_id is not distinct from p_car_id;
    select v_due-coalesce(sum((a.value->>'amount')::numeric),0) into v_due
    from public.trader_advance_movements c, lateral jsonb_array_elements(c.allocations) a(value)
    where c.user_id=v_user and c.movement_type='collection'
      and (p_id is null or c.id<>p_id)
      and exists (select 1 from public.trader_advance_movements d
        where d.id=(a.value->>'advance_id')::uuid and d.user_id=v_user
          and d.trader_name=btrim(p_trader_name) and d.car_id is not distinct from p_car_id);
    if p_amount is null or p_amount<=0 or p_amount>v_due then
      raise exception 'مبلغ التحصيل أكبر من المتبقي على هذه العربية';
    end if;
    v_left:=p_amount;
    for v_item in
      select d.id,d.amount,d.amount-coalesce((
        select sum((a.value->>'amount')::numeric)
        from public.trader_advance_movements c, lateral jsonb_array_elements(c.allocations) a(value)
        where c.user_id=v_user and c.movement_type='collection'
          and (p_id is null or c.id<>p_id) and a.value->>'advance_id'=d.id::text
      ),0) as open_amount
      from public.trader_advance_movements d
      where d.user_id=v_user and d.movement_type='disbursement'
        and d.trader_name=btrim(p_trader_name) and d.car_id is not distinct from p_car_id
      order by d.movement_date,d.created_at for update
    loop
      exit when v_left<=0;
      v_part:=least(v_left,v_item.open_amount);
      if v_part>0 then
        v_alloc:=v_alloc||jsonb_build_array(jsonb_build_object('advance_id',v_item.id,'amount',v_part));
        v_left:=v_left-v_part;
      end if;
    end loop;
    if v_left>0 then raise exception 'تعذر توزيع التحصيل على سلف هذه العربية'; end if;
    v_row := public.save_trader_advance_movement(
      p_id,p_movement_type,p_trader_name,p_amount,p_movement_date,p_payment_method,p_note,0,null
    );
    update public.trader_advance_movements set allocations=v_alloc, car_id=p_car_id, car_name=v_car_name
    where id=v_row.id and user_id=v_user returning * into v_row;
    return v_row;

  else
    if p_related_advance_id is null then raise exception 'حدد السلفة المطلوب تحصيل عمولتها'; end if;
    select * into v_advance from public.trader_advance_movements
    where id=p_related_advance_id and user_id=v_user and movement_type='disbursement' for update;
    if not found then raise exception 'السلفة المحددة غير موجودة'; end if;
    if v_advance.car_id is distinct from p_car_id then raise exception 'العربية لا تطابق السلفة المحددة'; end if;
    v_row := public.save_trader_advance_movement(
      p_id,p_movement_type,p_trader_name,p_amount,p_movement_date,p_payment_method,p_note,0,p_related_advance_id
    );
    update public.trader_advance_movements set car_id=v_advance.car_id, car_name=v_advance.car_name
    where id=v_row.id and user_id=v_user returning * into v_row;
    return v_row;
  end if;
end;
$function$;

revoke all on function public.save_trader_advance_movement_for_car(uuid,text,text,numeric,date,text,text,numeric,uuid,text,text) from public;
revoke all on function public.save_trader_advance_movement_for_car(uuid,text,text,numeric,date,text,text,numeric,uuid,text,text) from anon;
grant execute on function public.save_trader_advance_movement_for_car(uuid,text,text,numeric,date,text,text,numeric,uuid,text,text) to authenticated;
