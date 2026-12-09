alter table public.expense_custody_movements
  drop constraint if exists expense_custody_movements_source_type_check;
alter table public.expense_custody_movements
  add constraint expense_custody_movements_source_type_check
  check (source_type = any (array[
    'manual_funding','aw_approval','an_expense','admin_adjustment',
    'employee_advance','employee_advance_repayment','expense_edit','expense_delete'
  ]::text[]));

alter table public.expense_submissions
  drop constraint if exists expense_submissions_status_check;
alter table public.expense_submissions
  add constraint expense_submissions_status_check
  check (status = any (array['pending','recorded','rejected','voided']::text[]));

create or replace function public.expense_reviewer_update_approved_expense(
  p_expense_id text,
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
set search_path = ''
as $function$
declare
  v_manager uuid := (select auth.uid());
  v_owner uuid;
  v_payload jsonb;
  v_expense jsonb;
  v_updated jsonb;
  v_expenses jsonb;
  v_request_id text;
  v_request_uuid uuid;
  v_old_amount numeric(14,2);
  v_delta numeric(14,2);
  v_balance numeric(14,2);
  v_old_car text;
  v_new_car text;
  v_old_prep numeric(14,2);
  v_new_prep numeric(14,2);
  v_car_prep numeric(14,2);
  v_category text;
  v_movement_count integer;
begin
  if v_manager is null or not coalesce(private.is_is_motors_expense_reviewer(),false) then
    raise exception 'AN expense reviewer access required' using errcode='42501';
  end if;
  if p_expense_id is null or char_length(trim(p_expense_id)) not between 1 and 180
    or char_length(trim(coalesce(p_description,''))) not between 3 and 500
    or p_amount is null or p_amount<=0 or p_amount>1000000000
    or char_length(trim(coalesce(p_payment_method,''))) not between 1 and 80
    or char_length(coalesce(p_recipient,''))>160 or char_length(coalesce(p_notes,''))>1000 then
    raise exception 'invalid approved expense details' using errcode='22023';
  end if;

  select r.user_id into v_owner
  from private.user_roles r where r.role='admin' order by r.user_id limit 1;
  if v_owner is null then raise exception 'system owner account not found' using errcode='P0002'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_owner::text));

  select ar.payload into v_payload
  from public.app_records ar
  where ar.user_id=v_owner and ar.record_type='settings' and ar.record_key='main'
  order by ar.updated_at desc limit 1 for update;
  if v_payload is null then raise exception 'system data record not found' using errcode='P0002'; end if;

  select e.value into v_expense
  from jsonb_array_elements(coalesce(v_payload->'expenses','[]'::jsonb)) as e(value)
  where e.value->>'id'=p_expense_id and nullif(e.value->>'requestId','') is not null
  limit 1;
  if v_expense is null then raise exception 'approved AW expense not found' using errcode='P0002'; end if;

  v_request_id := nullif(v_expense->>'requestId','');
  v_request_uuid := v_request_id::uuid;
  if not exists(select 1 from public.expense_submissions s where s.id=v_request_uuid and s.status='recorded') then
    raise exception 'expense request is not in approved state' using errcode='22023';
  end if;
  select count(*) into v_movement_count
  from public.expense_custody_movements m
  where m.owner_id=v_owner and m.source_type='aw_approval' and m.source_id=v_request_id;
  if v_movement_count<>1 then
    raise exception 'approved expense custody movement is missing or duplicated' using errcode='22023';
  end if;

  v_old_amount := coalesce(nullif(v_expense->>'amount','')::numeric,0);
  v_delta := round(p_amount-v_old_amount,2);
  v_old_car := nullif(v_expense->>'carId','');
  v_new_car := nullif(trim(coalesce(p_car_id,'')),'');
  v_category := coalesce(v_expense->>'category','');
  v_old_prep := coalesce(
    nullif(v_expense->>'carPrepApplied','')::numeric,
    case when v_category='صيانة' then v_old_amount else 0 end
  );
  v_new_prep := case when v_category='صيانة' then p_amount else 0 end;

  if v_category='صيانة' and v_new_car is null then
    raise exception 'مصروف الصيانة يتطلب اختيار السيارة' using errcode='22023';
  end if;

  if v_old_prep>0 then
    if v_old_car is null then raise exception 'لا يمكن تسوية تكلفة الصيانة القديمة لعدم وجود سيارة مرتبطة' using errcode='22023'; end if;
    select coalesce(nullif(c.value->>'prepCost','')::numeric,0) into v_car_prep
    from jsonb_array_elements(coalesce(v_payload->'cars','[]'::jsonb)) as c(value)
    where c.value->>'id'=v_old_car limit 1;
    if not found then raise exception 'السيارة المرتبطة بالمصروف القديم غير موجودة' using errcode='22023'; end if;
    if coalesce(v_car_prep,0)<v_old_prep then
      raise exception 'تكلفة تجهيز السيارة الحالية أقل من قيمة الصيانة المسجلة؛ لم يتم تعديل المصروف' using errcode='22023';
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
  into v_balance from public.expense_custody_movements m where m.owner_id=v_owner;
  if v_delta>0 and v_balance<v_delta then
    raise exception 'رصيد العهدة لا يكفي لزيادة المصروف بهذا الفرق. الرصيد الحالي: %',v_balance using errcode='22023';
  end if;

  v_updated := v_expense || jsonb_build_object(
    'description',trim(p_description),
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
  update public.app_records
  set payload=v_payload,updated_at=pg_catalog.now()
  where user_id=v_owner and record_type='settings' and record_key='main';

  update public.expense_submissions
  set description=trim(p_description),amount=round(p_amount,2),expense_date=coalesce(p_date,current_date),
      car_id=v_new_car
  where id=v_request_uuid and status='recorded';

  if v_delta>0 then
    insert into public.expense_custody_movements(owner_id,movement_type,amount,movement_date,description,source_type,source_id,created_by)
    values(v_owner,'expense',v_delta,current_date,'فرق زيادة بعد تعديل مصروف معتمد: '||trim(p_description),'expense_edit',p_expense_id,v_manager);
  elsif v_delta<0 then
    insert into public.expense_custody_movements(owner_id,movement_type,amount,movement_date,description,source_type,source_id,created_by)
    values(v_owner,'return',abs(v_delta),current_date,'فرق مسترد بعد تعديل مصروف معتمد: '||trim(p_description),'expense_edit',p_expense_id,v_manager);
  end if;

  select coalesce(sum(case when m.movement_type in ('funding','return') then m.amount else -m.amount end),0)
  into v_balance from public.expense_custody_movements m where m.owner_id=v_owner;
  insert into public.audit_logs(user_id,event_type,entity_type,entity_id,description,before_data,after_data,created_by)
  values(v_owner,'update','expense',p_expense_id,'تعديل مصروف معتمد بواسطة AN',v_expense,v_updated,v_manager);

  return jsonb_build_object('ok',true,'expense_id',p_expense_id,'custody_balance',v_balance);
end;
$function$;

create or replace function public.expense_reviewer_delete_approved_expense(p_expense_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_manager uuid := (select auth.uid());
  v_owner uuid;
  v_payload jsonb;
  v_expense jsonb;
  v_expenses jsonb;
  v_request_id text;
  v_request_uuid uuid;
  v_amount numeric(14,2);
  v_balance numeric(14,2);
  v_car text;
  v_prep numeric(14,2);
  v_car_prep numeric(14,2);
  v_movement_count integer;
begin
  if v_manager is null or not coalesce(private.is_is_motors_expense_reviewer(),false) then
    raise exception 'AN expense reviewer access required' using errcode='42501';
  end if;
  if p_expense_id is null or char_length(trim(p_expense_id)) not between 1 and 180 then
    raise exception 'invalid expense id' using errcode='22023';
  end if;
  select r.user_id into v_owner from private.user_roles r where r.role='admin' order by r.user_id limit 1;
  if v_owner is null then raise exception 'system owner account not found' using errcode='P0002'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_owner::text));

  select ar.payload into v_payload from public.app_records ar
  where ar.user_id=v_owner and ar.record_type='settings' and ar.record_key='main'
  order by ar.updated_at desc limit 1 for update;
  if v_payload is null then raise exception 'system data record not found' using errcode='P0002'; end if;

  select e into v_expense
  from jsonb_array_elements(coalesce(v_payload->'expenses','[]'::jsonb)) e
  where e->>'id'=p_expense_id and nullif(e->>'requestId','') is not null
  limit 1;
  if v_expense is null then raise exception 'approved AW expense not found' using errcode='P0002'; end if;
  v_request_id := nullif(v_expense->>'requestId','');
  v_request_uuid := v_request_id::uuid;
  if not exists(select 1 from public.expense_submissions s where s.id=v_request_uuid and s.status='recorded') then
    raise exception 'expense request is not in approved state' using errcode='22023';
  end if;
  select count(*) into v_movement_count from public.expense_custody_movements m
  where m.owner_id=v_owner and m.source_type='aw_approval' and m.source_id=v_request_id;
  if v_movement_count<>1 then raise exception 'approved expense custody movement is missing or duplicated' using errcode='22023'; end if;

  v_amount := coalesce(nullif(v_expense->>'amount','')::numeric,0);
  v_car := nullif(v_expense->>'carId','');
  v_prep := coalesce(nullif(v_expense->>'carPrepApplied','')::numeric,
    case when v_expense->>'category'='صيانة' then v_amount else 0 end);
  if v_prep>0 then
    if v_car is null then raise exception 'لا يمكن تسوية تكلفة الصيانة لعدم وجود سيارة مرتبطة' using errcode='22023'; end if;
    select coalesce(nullif(c.value->>'prepCost','')::numeric,0) into v_car_prep
    from jsonb_array_elements(coalesce(v_payload->'cars','[]'::jsonb)) as c(value) where c.value->>'id'=v_car limit 1;
    if not found then raise exception 'السيارة المرتبطة بالمصروف غير موجودة' using errcode='22023'; end if;
    if coalesce(v_car_prep,0)<v_prep then raise exception 'تكلفة تجهيز السيارة الحالية لا تسمح بعكس هذا المصروف' using errcode='22023'; end if;
    v_payload := jsonb_set(v_payload,'{cars}',(
      select coalesce(jsonb_agg(
        case when c->>'id'=v_car then jsonb_set(c,'{prepCost}',to_jsonb(coalesce(nullif(c->>'prepCost','')::numeric,0)-v_prep),true)
          else c end order by ord
      ),'[]'::jsonb)
      from jsonb_array_elements(coalesce(v_payload->'cars','[]'::jsonb)) with ordinality x(c,ord)
    ),true);
  end if;

  select coalesce(jsonb_agg(e order by ord),'[]'::jsonb) into v_expenses
  from jsonb_array_elements(coalesce(v_payload->'expenses','[]'::jsonb)) with ordinality x(e,ord)
  where e->>'id'<>p_expense_id;
  v_payload := jsonb_set(v_payload,'{expenses}',v_expenses,true);
  update public.app_records set payload=v_payload,updated_at=pg_catalog.now()
  where user_id=v_owner and record_type='settings' and record_key='main';

  update public.expense_submissions
  set status='voided',reviewed_by=v_manager,reviewed_at=pg_catalog.now(),
      rejection_reason='تم إلغاء المصروف بعد الاعتماد بواسطة AN'
  where id=v_request_uuid and status='recorded';

  insert into public.expense_custody_movements(owner_id,movement_type,amount,movement_date,description,source_type,source_id,created_by)
  values(v_owner,'return',v_amount,current_date,'استرداد عهدة بسبب حذف مصروف معتمد: '||coalesce(v_expense->>'description','مصروف'),'expense_delete',p_expense_id,v_manager);

  select coalesce(sum(case when m.movement_type in ('funding','return') then m.amount else -m.amount end),0)
  into v_balance from public.expense_custody_movements m where m.owner_id=v_owner;
  insert into public.audit_logs(user_id,event_type,entity_type,entity_id,description,before_data,after_data,created_by)
  values(v_owner,'delete','expense',p_expense_id,'حذف مصروف معتمد بواسطة AN مع عكسه في العهدة',
    v_expense,jsonb_build_object('request_id',v_request_id,'returned_to_custody',v_amount,'custody_balance_after',v_balance),v_manager);

  return jsonb_build_object('ok',true,'expense_id',p_expense_id,'returned_to_custody',v_amount,'custody_balance',v_balance);
end;
$function$;

revoke all on function public.expense_reviewer_update_approved_expense(text,text,numeric,date,text,text,text,text) from public;
revoke all on function public.expense_reviewer_delete_approved_expense(text) from public;
grant execute on function public.expense_reviewer_update_approved_expense(text,text,numeric,date,text,text,text,text) to authenticated;
grant execute on function public.expense_reviewer_delete_approved_expense(text) to authenticated;
