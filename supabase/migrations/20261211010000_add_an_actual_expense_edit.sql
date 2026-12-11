create or replace function public.expense_reviewer_update_actual_expense(
  p_expense_id text,
  p_category text,
  p_description text,
  p_amount numeric,
  p_date date default current_date,
  p_car_id text default null,
  p_payment_method text default 'نقداً',
  p_recipient text default null,
  p_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_manager uuid := (select auth.uid());
  v_owner uuid;
  v_payload jsonb;
  v_expense jsonb;
  v_updated jsonb;
  v_expenses jsonb;
  v_old_amount numeric(14,2);
  v_delta numeric(14,2);
  v_balance numeric(14,2);
  v_old_car text;
  v_new_car text;
  v_old_prep numeric(14,2);
  v_new_prep numeric(14,2);
  v_car_prep numeric(14,2);
  v_old_category text;
begin
  if v_manager is null or not coalesce(private.is_is_motors_expense_reviewer(),false) then
    raise exception 'AN expense reviewer access required' using errcode='42501';
  end if;
  if p_expense_id is null or p_expense_id not like 'an_expense_%'
    or char_length(trim(coalesce(p_description,''))) not between 3 and 500
    or p_category not in ('إيجار','رواتب وأجور','كهرباء ومرافق','مستلزمات','صيانة','تسويق وإعلانات','انتقالات','رسوم حكومية','أخرى')
    or p_amount is null or p_amount<=0 or p_amount>1000000000
    or char_length(trim(coalesce(p_payment_method,''))) not between 1 and 80
    or char_length(coalesce(p_recipient,''))>160
    or char_length(coalesce(p_notes,''))>1000 then
    raise exception 'invalid AN expense details' using errcode='22023';
  end if;

  select r.user_id into v_owner
  from private.user_roles r where r.role='admin'
  order by r.user_id limit 1;
  if v_owner is null then raise exception 'system owner account not found' using errcode='P0002'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_owner::text));

  select ar.payload into v_payload
  from public.app_records ar
  where ar.user_id=v_owner and ar.record_type='settings' and ar.record_key='main'
  order by ar.updated_at desc limit 1 for update;
  if v_payload is null then raise exception 'system data record not found' using errcode='P0002'; end if;

  select e.value into v_expense
  from jsonb_array_elements(coalesce(v_payload->'expenses','[]'::jsonb)) as e(value)
  where e.value->>'id'=p_expense_id
    and e.value->>'createdBy'='AN'
    and nullif(e.value->>'requestId','') is null
  limit 1;
  if v_expense is null then raise exception 'AN manual expense not found' using errcode='P0002'; end if;

  v_old_amount := coalesce(nullif(v_expense->>'amount','')::numeric,0);
  v_delta := round(p_amount-v_old_amount,2);
  v_old_category := coalesce(v_expense->>'category','');
  v_old_car := nullif(v_expense->>'carId','');
  v_new_car := nullif(trim(coalesce(p_car_id,'')),'');
  v_old_prep := coalesce(nullif(v_expense->>'carPrepApplied','')::numeric,
    case when v_old_category='صيانة' then v_old_amount else 0 end);
  v_new_prep := case when p_category='صيانة' then round(p_amount,2) else 0 end;

  if p_category='صيانة' and v_new_car is null then
    raise exception 'مصروف الصيانة يتطلب اختيار السيارة' using errcode='22023';
  end if;

  if v_old_prep>0 then
    if v_old_car is null then raise exception 'مصروف الصيانة القديم غير مرتبط بسيارة' using errcode='22023'; end if;
    select coalesce(nullif(c.value->>'prepCost','')::numeric,0) into v_car_prep
    from jsonb_array_elements(coalesce(v_payload->'cars','[]'::jsonb)) as c(value)
    where c.value->>'id'=v_old_car limit 1;
    if not found then raise exception 'السيارة المرتبطة بالمصروف القديم غير موجودة' using errcode='22023'; end if;
    if coalesce(v_car_prep,0)<v_old_prep then
      raise exception 'تكلفة تجهيز السيارة الحالية لا تسمح بعكس قيمة الصيانة القديمة' using errcode='22023';
    end if;
    v_payload := jsonb_set(v_payload,'{cars}',(
      select coalesce(jsonb_agg(
        case when c->>'id'=v_old_car
          then jsonb_set(c,'{prepCost}',to_jsonb(coalesce(nullif(c->>'prepCost','')::numeric,0)-v_old_prep),true)
          else c end order by ord
      ),'[]'::jsonb)
      from jsonb_array_elements(coalesce(v_payload->'cars','[]'::jsonb)) with ordinality x(c,ord)
    ),true);
  end if;

  if v_new_prep>0 then
    select coalesce(nullif(c.value->>'prepCost','')::numeric,0) into v_car_prep
    from jsonb_array_elements(coalesce(v_payload->'cars','[]'::jsonb)) as c(value)
    where c.value->>'id'=v_new_car limit 1;
    if not found then raise exception 'السيارة الجديدة المرتبطة بالصيانة غير موجودة' using errcode='22023'; end if;
    v_payload := jsonb_set(v_payload,'{cars}',(
      select coalesce(jsonb_agg(
        case when c->>'id'=v_new_car
          then jsonb_set(c,'{prepCost}',to_jsonb(coalesce(nullif(c->>'prepCost','')::numeric,0)+v_new_prep),true)
          else c end order by ord
      ),'[]'::jsonb)
      from jsonb_array_elements(coalesce(v_payload->'cars','[]'::jsonb)) with ordinality x(c,ord)
    ),true);
  end if;

  select coalesce(sum(case when m.movement_type in ('funding','return') then m.amount else -m.amount end),0)
    into v_balance
  from public.expense_custody_movements m where m.owner_id=v_owner;
  if v_delta>0 and v_balance<v_delta then
    raise exception 'رصيد العهدة لا يكفي لزيادة المصروف بهذا الفرق. الرصيد الحالي: %',v_balance using errcode='22023';
  end if;

  v_updated := v_expense || jsonb_build_object(
    'description',trim(p_description),
    'category',p_category,
    'amount',round(p_amount,2),
    'date',coalesce(p_date,current_date),
    'carId',coalesce(v_new_car,''),
    'paymentMethod',trim(p_payment_method),
    'recipient',trim(coalesce(p_recipient,'')),
    'notes',coalesce(p_notes,''),
    'carPrepApplied',v_new_prep
  );

  select coalesce(jsonb_agg(
    case when e->>'id'=p_expense_id then v_updated else e end order by ord
  ),'[]'::jsonb) into v_expenses
  from jsonb_array_elements(coalesce(v_payload->'expenses','[]'::jsonb)) with ordinality x(e,ord);
  v_payload := jsonb_set(v_payload,'{expenses}',v_expenses,true);
  update public.app_records set payload=v_payload,updated_at=pg_catalog.now()
  where user_id=v_owner and record_type='settings' and record_key='main';

  if v_delta>0 then
    insert into public.expense_custody_movements(owner_id,movement_type,amount,movement_date,description,source_type,source_id,created_by)
    values(v_owner,'expense',v_delta,coalesce(p_date,current_date),'فرق زيادة بعد تعديل مصروف: '||trim(p_description),'expense_edit',p_expense_id,v_manager);
  elsif v_delta<0 then
    insert into public.expense_custody_movements(owner_id,movement_type,amount,movement_date,description,source_type,source_id,created_by)
    values(v_owner,'return',abs(v_delta),coalesce(p_date,current_date),'فرق مسترد بعد تعديل مصروف: '||trim(p_description),'expense_edit',p_expense_id,v_manager);
  end if;

  select coalesce(sum(case when m.movement_type in ('funding','return') then m.amount else -m.amount end),0)
    into v_balance
  from public.expense_custody_movements m where m.owner_id=v_owner;

  insert into public.audit_logs(user_id,event_type,entity_type,entity_id,description,before_data,after_data,created_by)
  values(v_owner,'update','expense',p_expense_id,'تعديل مصروف يدوي بواسطة AN مع تسوية فرق العهدة',
    v_expense,v_updated,v_manager);

  return jsonb_build_object('ok',true,'expense_id',p_expense_id,'custody_balance',v_balance,'amount_difference',v_delta);
end;
$function$;

revoke all on function public.expense_reviewer_update_actual_expense(text,text,text,numeric,date,text,text,text,text) from public, anon;
grant execute on function public.expense_reviewer_update_actual_expense(text,text,text,numeric,date,text,text,text,text) to authenticated;
