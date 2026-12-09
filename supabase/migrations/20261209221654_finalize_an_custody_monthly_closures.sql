
create table if not exists public.expense_custody_monthly_closures (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id),
  month_start date not null,
  status text not null default 'prepared' check (status in ('prepared','closed','reopened')),
  opening_balance numeric(14,2) not null default 0,
  funding_total numeric(14,2) not null default 0,
  expenses_total numeric(14,2) not null default 0,
  advances_total numeric(14,2) not null default 0,
  returns_total numeric(14,2) not null default 0,
  book_balance numeric(14,2) not null default 0,
  actual_balance numeric(14,2) not null default 0,
  difference numeric(14,2) not null default 0,
  notes text not null default '',
  snapshot jsonb not null default '{}'::jsonb,
  prepared_by uuid references auth.users(id),
  prepared_at timestamptz,
  approved_by uuid references auth.users(id),
  approved_at timestamptz,
  reopened_by uuid references auth.users(id),
  reopened_at timestamptz,
  reopen_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(owner_id, month_start),
  check (extract(day from month_start) = 1),
  check (actual_balance >= 0),
  check (char_length(notes) <= 2000),
  check (reopen_reason is null or char_length(reopen_reason) <= 2000)
);
alter table public.expense_custody_monthly_closures enable row level security;
revoke all on public.expense_custody_monthly_closures from public, anon, authenticated;


CREATE OR REPLACE FUNCTION private.expense_custody_month_is_closed(p_owner uuid, p_date date)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1
    from public.expense_custody_monthly_closures c
    where c.owner_id = p_owner
      and c.month_start = date_trunc('month', p_date)::date
      and c.status = 'closed'
  );
$function$;

CREATE OR REPLACE FUNCTION private.prevent_closed_expense_custody_period_mutation()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_owner uuid;
  v_item jsonb;
  v_date date;
  v_old_date date;
  v_new_date date;
begin
  if tg_table_name = 'app_records' then
    if tg_op = 'DELETE' then
      if old.record_type <> 'settings' or old.record_key <> 'main' then return old; end if;
      for v_item in select e.value from jsonb_array_elements(coalesce(old.payload->'expenses','[]'::jsonb)) e(value)
      loop
        begin v_date := nullif(v_item->>'date','')::date; exception when others then v_date := null; end;
        if v_date is not null and private.expense_custody_month_is_closed(old.user_id,v_date) then
          raise exception 'لا يمكن حذف مصروفات شهر عهدة مقفل. اطلب إعادة فتح الشهر بإذن ومبرر.' using errcode='55000';
        end if;
      end loop;
      return old;
    elsif tg_op = 'INSERT' then
      if new.record_type <> 'settings' or new.record_key <> 'main' then return new; end if;
      for v_item in select e.value from jsonb_array_elements(coalesce(new.payload->'expenses','[]'::jsonb)) e(value)
      loop
        begin v_date := nullif(v_item->>'date','')::date; exception when others then v_date := null; end;
        if v_date is not null and private.expense_custody_month_is_closed(new.user_id,v_date) then
          raise exception 'لا يمكن إضافة مصروف داخل شهر عهدة مقفل. اطلب إعادة فتح الشهر بإذن ومبرر.' using errcode='55000';
        end if;
      end loop;
      return new;
    else
      if new.record_type <> 'settings' or new.record_key <> 'main' then return new; end if;
      if old.payload->'expenses' is not distinct from new.payload->'expenses' then return new; end if;
      for v_item in
        select e.value from jsonb_array_elements(coalesce(old.payload->'expenses','[]'::jsonb)) e(value)
        where not exists (
          select 1 from jsonb_array_elements(coalesce(new.payload->'expenses','[]'::jsonb)) n(value)
          where (n.value->>'id') is not distinct from (e.value->>'id') and n.value=e.value
        )
      loop
        begin v_date := nullif(v_item->>'date','')::date; exception when others then v_date := null; end;
        if v_date is not null and private.expense_custody_month_is_closed(old.user_id,v_date) then
          raise exception 'لا يمكن تعديل أو حذف مصروف في شهر عهدة مقفل. اطلب إعادة فتح الشهر بإذن ومبرر.' using errcode='55000';
        end if;
      end loop;
      for v_item in
        select e.value from jsonb_array_elements(coalesce(new.payload->'expenses','[]'::jsonb)) e(value)
        where not exists (
          select 1 from jsonb_array_elements(coalesce(old.payload->'expenses','[]'::jsonb)) o(value)
          where (o.value->>'id') is not distinct from (e.value->>'id') and o.value=e.value
        )
      loop
        begin v_date := nullif(v_item->>'date','')::date; exception when others then v_date := null; end;
        if v_date is not null and private.expense_custody_month_is_closed(new.user_id,v_date) then
          raise exception 'لا يمكن إضافة أو تعديل مصروف داخل شهر عهدة مقفل. اطلب إعادة فتح الشهر بإذن ومبرر.' using errcode='55000';
        end if;
      end loop;
      return new;
    end if;
  end if;

  if tg_op <> 'INSERT' then
    if tg_table_name = 'expense_custody_movements' then
      v_owner := old.owner_id; v_old_date := old.movement_date;
    elsif tg_table_name = 'employee_advances' then
      select r.user_id into v_owner from private.user_roles r where r.role='admin' order by r.user_id limit 1;
      v_old_date := old.advance_date;
    elsif tg_table_name = 'employee_advance_repayments' then
      select r.user_id into v_owner from private.user_roles r where r.role='admin' order by r.user_id limit 1;
      v_old_date := old.repayment_date;
    elsif tg_table_name = 'expense_submissions' then
      select r.user_id into v_owner from private.user_roles r where r.role='admin' order by r.user_id limit 1;
      v_old_date := old.expense_date;
    elsif tg_table_name = 'expense_custody_counts' then
      v_owner := old.owner_id; v_old_date := old.counted_on;
    end if;
  end if;
  if tg_op <> 'DELETE' then
    if tg_table_name = 'expense_custody_movements' then
      v_owner := new.owner_id; v_new_date := new.movement_date;
    elsif tg_table_name = 'employee_advances' then
      select r.user_id into v_owner from private.user_roles r where r.role='admin' order by r.user_id limit 1;
      v_new_date := new.advance_date;
    elsif tg_table_name = 'employee_advance_repayments' then
      select r.user_id into v_owner from private.user_roles r where r.role='admin' order by r.user_id limit 1;
      v_new_date := new.repayment_date;
    elsif tg_table_name = 'expense_submissions' then
      select r.user_id into v_owner from private.user_roles r where r.role='admin' order by r.user_id limit 1;
      v_new_date := new.expense_date;
    elsif tg_table_name = 'expense_custody_counts' then
      v_owner := new.owner_id; v_new_date := new.counted_on;
    end if;
  end if;
  if v_owner is not null and v_old_date is not null and private.expense_custody_month_is_closed(v_owner,v_old_date) then
    raise exception 'هذا الشهر مقفل في عهدة المصروفات. لا يمكن تعديل أو حذف حركاته إلا بعد إعادة فتحه بإذن ومبرر.' using errcode='55000';
  end if;
  if v_owner is not null and v_new_date is not null and private.expense_custody_month_is_closed(v_owner,v_new_date) then
    raise exception 'هذا الشهر مقفل في عهدة المصروفات. لا يمكن إضافة أو تعديل حركاته إلا بعد إعادة فتحه بإذن ومبرر.' using errcode='55000';
  end if;
  if tg_op='DELETE' then return old; else return new; end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_approve_expense_custody_month_close(p_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_owner uuid;
  v_start date;
  v_end date;
  v_row public.expense_custody_monthly_closures%rowtype;
  v_pending integer;
  v_opening numeric(14,2);
  v_previous_actual numeric(14,2);
  v_funding numeric(14,2);
  v_expenses numeric(14,2);
  v_advances numeric(14,2);
  v_returns numeric(14,2);
  v_book numeric(14,2);
  v_current_expenses jsonb;
  v_current_advances jsonb;
  v_current_movements jsonb;
  v_current_pending jsonb;
begin
  if not exists(select 1 from private.user_roles r where r.user_id=auth.uid() and r.role='admin') then
    raise exception 'Admin access required' using errcode='42501';
  end if;
  if p_month is null then raise exception 'اختر الشهر المطلوب.' using errcode='22023'; end if;
  v_start:=date_trunc('month',p_month)::date;
  v_end:=(v_start+interval '1 month - 1 day')::date;
  select r.user_id into v_owner from private.user_roles r where r.role='admin' order by r.user_id limit 1;
  select * into v_row from public.expense_custody_monthly_closures c
  where c.owner_id=v_owner and c.month_start=v_start for update;
  if not found or v_row.status<>'prepared' then
    raise exception 'لا يوجد تقفيل مجهز ينتظر الاعتماد لهذا الشهر.' using errcode='55000';
  end if;

  select count(*) into v_pending from public.expense_submissions s
  where s.status='pending' and s.expense_date between v_start and v_end;
  if v_pending>0 then raise exception 'يوجد طلبات معلقة؛ لا يمكن اعتماد التقفيل.' using errcode='22023'; end if;

  select c.actual_balance into v_previous_actual
  from public.expense_custody_monthly_closures c
  where c.owner_id=v_owner and c.month_start=(v_start-interval '1 month')::date and c.status='closed';
  if found then
    v_opening:=v_previous_actual;
  else
    select coalesce(sum(case when m.movement_type in ('funding','return') then m.amount else -m.amount end),0)::numeric(14,2)
      into v_opening from public.expense_custody_movements m
      where m.owner_id=v_owner and m.movement_date<v_start;
  end if;

  select
    coalesce(sum(m.amount) filter(where m.movement_type='funding'),0),
    coalesce(sum(m.amount) filter(where m.movement_type='expense' and m.source_type<>'employee_advance'),0),
    coalesce(sum(m.amount) filter(where m.movement_type='expense' and m.source_type='employee_advance'),0),
    coalesce(sum(m.amount) filter(where m.movement_type='return'),0)
  into v_funding,v_expenses,v_advances,v_returns
  from public.expense_custody_movements m
  where m.owner_id=v_owner and m.movement_date between v_start and v_end;
  v_book:=(v_opening+v_funding-v_expenses-v_advances+v_returns)::numeric(14,2);

  select coalesce(jsonb_agg(e.value order by (e.value->>'date'),(e.value->>'id')),'[]'::jsonb)
  into v_current_expenses
  from public.app_records ar
  cross join lateral jsonb_array_elements(coalesce(ar.payload->'expenses','[]'::jsonb)) e(value)
  where ar.user_id=v_owner and ar.record_type='settings' and ar.record_key='main'
    and (e.value->>'date') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    and (e.value->>'date')::date between v_start and v_end;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id',a.id,'employee_name',a.employee_name,'amount',a.amount,
    'advance_date',a.advance_date,'reason',a.reason,'status',a.status
  ) order by a.advance_date,a.created_at),'[]'::jsonb)
  into v_current_advances
  from public.employee_advances a where a.advance_date between v_start and v_end;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id',m.id,'movement_type',m.movement_type,'amount',m.amount,
    'movement_date',m.movement_date,'description',m.description,'source_type',m.source_type
  ) order by m.movement_date,m.created_at),'[]'::jsonb)
  into v_current_movements
  from public.expense_custody_movements m
  where m.owner_id=v_owner and m.movement_date between v_start and v_end;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id',s.id,'description',s.description,'amount',s.amount,'expense_date',s.expense_date,
    'expense_type',s.expense_type,'submitted_by',s.submitted_by,'created_at',s.created_at
  ) order by s.expense_date,s.created_at),'[]'::jsonb)
  into v_current_pending
  from public.expense_submissions s where s.status='pending' and s.expense_date between v_start and v_end;

  if v_opening<>v_row.opening_balance or v_funding<>v_row.funding_total or v_expenses<>v_row.expenses_total
     or v_advances<>v_row.advances_total or v_returns<>v_row.returns_total or v_book<>v_row.book_balance
     or v_current_expenses is distinct from v_row.snapshot->'expenses'
     or v_current_advances is distinct from v_row.snapshot->'advances'
     or v_current_movements is distinct from v_row.snapshot->'movements'
     or v_current_pending is distinct from v_row.snapshot->'pending_requests' then
    raise exception 'تغيرت بيانات الشهر بعد تجهيز التقفيل. اطلب من عبده إعادة تجهيز الشهر قبل الاعتماد.' using errcode='40001';
  end if;

  update public.expense_custody_monthly_closures
  set status='closed',approved_by=auth.uid(),approved_at=now(),updated_at=now()
  where id=v_row.id;
  insert into public.audit_logs(user_id,event_type,entity_type,entity_id,description,before_data,after_data,created_by)
  values(v_owner,'close','expense_custody_month_close',v_row.id::text,
    'اعتماد وإغلاق تقفيل عهدة شهر '||to_char(v_start,'YYYY-MM'),
    to_jsonb(v_row),v_row.snapshot||jsonb_build_object('status','closed','approved_by',auth.uid(),'approved_at',now()),auth.uid());
  return jsonb_build_object('ok',true,'month_start',v_start,'status','closed','actual_balance',v_row.actual_balance,'difference',v_row.difference);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_list_expense_custody_monthly_closures()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_owner uuid; v_rows jsonb;
begin
  if not exists(select 1 from private.user_roles r where r.user_id=auth.uid() and r.role='admin') then
    raise exception 'Admin access required' using errcode='42501';
  end if;
  select r.user_id into v_owner from private.user_roles r where r.role='admin' order by r.user_id limit 1;
  select coalesce(jsonb_agg(to_jsonb(c) order by c.month_start desc),'[]'::jsonb)
  into v_rows
  from public.expense_custody_monthly_closures c where c.owner_id=v_owner;
  return v_rows;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_reopen_expense_custody_month(p_month date, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_owner uuid;
  v_start date;
  v_row public.expense_custody_monthly_closures%rowtype;
begin
  if not exists(select 1 from private.user_roles r where r.user_id=auth.uid() and r.role='admin') then
    raise exception 'Admin access required' using errcode='42501';
  end if;
  if p_month is null or char_length(trim(coalesce(p_reason,'')))<8 or char_length(coalesce(p_reason,''))>2000 then
    raise exception 'اكتب مبررًا واضحًا لإعادة فتح الشهر (8 أحرف على الأقل).' using errcode='22023';
  end if;
  v_start:=date_trunc('month',p_month)::date;
  select r.user_id into v_owner from private.user_roles r where r.role='admin' order by r.user_id limit 1;
  select * into v_row from public.expense_custody_monthly_closures c
  where c.owner_id=v_owner and c.month_start=v_start for update;
  if not found or v_row.status<>'closed' then raise exception 'الشهر غير مقفل أو سبق إعادة فتحه.' using errcode='55000'; end if;

  update public.expense_custody_monthly_closures
  set status='reopened',reopened_by=auth.uid(),reopened_at=now(),reopen_reason=trim(p_reason),updated_at=now()
  where id=v_row.id;
  insert into public.audit_logs(user_id,event_type,entity_type,entity_id,description,before_data,after_data,created_by)
  values(v_owner,'reopen','expense_custody_month_close',v_row.id::text,
    'إعادة فتح عهدة شهر '||to_char(v_start,'YYYY-MM')||' بسبب: '||trim(p_reason),
    to_jsonb(v_row),to_jsonb(v_row)||jsonb_build_object('status','reopened','reopened_by',auth.uid(),'reopened_at',now(),'reopen_reason',trim(p_reason)),auth.uid());
  return jsonb_build_object('ok',true,'month_start',v_start,'status','reopened','reason',trim(p_reason));
end;
$function$;

CREATE OR REPLACE FUNCTION public.expense_reviewer_get_monthly_custody_closing(p_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_owner uuid;
  v_start date;
  v_end date;
  v_today date := (now() at time zone 'Africa/Cairo')::date;
  v_opening numeric(14,2);
  v_previous_actual numeric(14,2);
  v_funding numeric(14,2);
  v_expenses numeric(14,2);
  v_advances numeric(14,2);
  v_returns numeric(14,2);
  v_book numeric(14,2);
  v_pending jsonb;
  v_expense_rows jsonb;
  v_advance_rows jsonb;
  v_movement_rows jsonb;
  v_closure jsonb;
begin
  if not coalesce(private.is_is_motors_expense_reviewer(),false) then
    raise exception 'AN expense reviewer access required' using errcode='42501';
  end if;
  if p_month is null then raise exception 'اختر الشهر المطلوب.' using errcode='22023'; end if;
  v_start := date_trunc('month',p_month)::date;
  v_end := (v_start + interval '1 month - 1 day')::date;
  if v_start >= date_trunc('month',v_today)::date then
    raise exception 'لا يمكن تقفيل الشهر الحالي أو شهر مستقبلي.' using errcode='22023';
  end if;
  select r.user_id into v_owner from private.user_roles r where r.role='admin' order by r.user_id limit 1;
  if v_owner is null then raise exception 'system owner account not found' using errcode='P0002'; end if;

  select c.actual_balance into v_previous_actual
  from public.expense_custody_monthly_closures c
  where c.owner_id=v_owner and c.month_start=(v_start-interval '1 month')::date and c.status='closed';
  if found then
    v_opening:=v_previous_actual;
  else
    select coalesce(sum(case when m.movement_type in ('funding','return') then m.amount else -m.amount end),0)::numeric(14,2)
      into v_opening
    from public.expense_custody_movements m where m.owner_id=v_owner and m.movement_date<v_start;
  end if;

  select
    coalesce(sum(m.amount) filter (where m.movement_type='funding'),0),
    coalesce(sum(m.amount) filter (where m.movement_type='expense' and m.source_type<>'employee_advance'),0),
    coalesce(sum(m.amount) filter (where m.movement_type='expense' and m.source_type='employee_advance'),0),
    coalesce(sum(m.amount) filter (where m.movement_type='return'),0)
  into v_funding,v_expenses,v_advances,v_returns
  from public.expense_custody_movements m
  where m.owner_id=v_owner and m.movement_date between v_start and v_end;

  v_book := (v_opening+v_funding-v_expenses-v_advances+v_returns)::numeric(14,2);

  select coalesce(jsonb_agg(jsonb_build_object(
    'id',s.id,'description',s.description,'amount',s.amount,'expense_date',s.expense_date,
    'expense_type',s.expense_type,'submitted_by',s.submitted_by,'created_at',s.created_at
  ) order by s.expense_date,s.created_at),'[]'::jsonb)
  into v_pending
  from public.expense_submissions s
  where s.status='pending' and s.expense_date between v_start and v_end;

  select coalesce(jsonb_agg(e.value order by (e.value->>'date'),(e.value->>'id')),'[]'::jsonb)
  into v_expense_rows
  from public.app_records ar
  cross join lateral jsonb_array_elements(coalesce(ar.payload->'expenses','[]'::jsonb)) e(value)
  where ar.user_id=v_owner and ar.record_type='settings' and ar.record_key='main'
    and (e.value->>'date') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    and (e.value->>'date')::date between v_start and v_end;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id',a.id,'employee_name',a.employee_name,'amount',a.amount,
    'advance_date',a.advance_date,'reason',a.reason,'status',a.status
  ) order by a.advance_date,a.created_at),'[]'::jsonb)
  into v_advance_rows
  from public.employee_advances a
  where a.advance_date between v_start and v_end;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id',m.id,'movement_type',m.movement_type,'amount',m.amount,
    'movement_date',m.movement_date,'description',m.description,'source_type',m.source_type
  ) order by m.movement_date,m.created_at),'[]'::jsonb)
  into v_movement_rows
  from public.expense_custody_movements m
  where m.owner_id=v_owner and m.movement_date between v_start and v_end;

  select to_jsonb(c) into v_closure
  from public.expense_custody_monthly_closures c
  where c.owner_id=v_owner and c.month_start=v_start;

  return jsonb_build_object(
    'month_start',v_start,'month_end',v_end,'opening_balance',v_opening,
    'funding_total',v_funding,'expenses_total',v_expenses,'advances_total',v_advances,
    'returns_total',v_returns,'book_balance',v_book,
    'pending_requests',v_pending,'pending_count',jsonb_array_length(v_pending),
    'expenses',v_expense_rows,'advances',v_advance_rows,'movements',v_movement_rows,
    'closure',coalesce(v_closure,'null'::jsonb)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.expense_reviewer_prepare_monthly_custody_close(p_month date, p_actual_balance numeric, p_notes text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_owner uuid;
  v_summary jsonb;
  v_start date;
  v_pending_count integer;
  v_id uuid;
  v_old_status text;
  v_snapshot jsonb;
begin
  if not coalesce(private.is_is_motors_expense_reviewer(),false) then
    raise exception 'AN expense reviewer access required' using errcode='42501';
  end if;
  if p_month is null or p_actual_balance is null or p_actual_balance<0 or p_actual_balance>1000000000
     or char_length(coalesce(p_notes,''))>2000 then
    raise exception 'بيانات التقفيل غير صحيحة.' using errcode='22023';
  end if;
  v_start := date_trunc('month',p_month)::date;
  select r.user_id into v_owner from private.user_roles r where r.role='admin' order by r.user_id limit 1;
  if v_owner is null then raise exception 'system owner account not found' using errcode='P0002'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_owner::text));

  v_summary := public.expense_reviewer_get_monthly_custody_closing(v_start);
  v_pending_count := coalesce((v_summary->>'pending_count')::integer,0);
  if v_pending_count>0 then
    raise exception 'لا يمكن تجهيز التقفيل: يوجد % طلب مصروف معلق في الشهر. راجع الطلبات أولاً أو سجّل استثناءً معتمدًا.',v_pending_count using errcode='22023';
  end if;

  select c.status into v_old_status from public.expense_custody_monthly_closures c
  where c.owner_id=v_owner and c.month_start=v_start for update;
  if v_old_status='closed' then raise exception 'هذا الشهر مقفل بالفعل.' using errcode='55000'; end if;

  v_snapshot := v_summary || jsonb_build_object(
    'actual_balance',round(p_actual_balance,2),
    'difference',round(p_actual_balance-coalesce((v_summary->>'book_balance')::numeric,0),2),
    'notes',trim(coalesce(p_notes,'')),
    'prepared_at',now(),
    'prepared_by',auth.uid()
  );

  insert into public.expense_custody_monthly_closures(
    owner_id,month_start,status,opening_balance,funding_total,expenses_total,advances_total,
    returns_total,book_balance,actual_balance,difference,notes,snapshot,prepared_by,prepared_at,
    approved_by,approved_at,reopened_by,reopened_at,reopen_reason,updated_at
  ) values (
    v_owner,v_start,'prepared',
    coalesce((v_summary->>'opening_balance')::numeric,0),
    coalesce((v_summary->>'funding_total')::numeric,0),
    coalesce((v_summary->>'expenses_total')::numeric,0),
    coalesce((v_summary->>'advances_total')::numeric,0),
    coalesce((v_summary->>'returns_total')::numeric,0),
    coalesce((v_summary->>'book_balance')::numeric,0),
    round(p_actual_balance,2),
    round(p_actual_balance-coalesce((v_summary->>'book_balance')::numeric,0),2),
    trim(coalesce(p_notes,'')),v_snapshot,auth.uid(),now(),null,null,null,null,null,now()
  )
  on conflict(owner_id,month_start) do update set
    status='prepared',
    opening_balance=excluded.opening_balance,
    funding_total=excluded.funding_total,
    expenses_total=excluded.expenses_total,
    advances_total=excluded.advances_total,
    returns_total=excluded.returns_total,
    book_balance=excluded.book_balance,
    actual_balance=excluded.actual_balance,
    difference=excluded.difference,
    notes=excluded.notes,
    snapshot=excluded.snapshot,
    prepared_by=excluded.prepared_by,
    prepared_at=excluded.prepared_at,
    approved_by=null,
    approved_at=null,
    reopened_by=null,
    reopened_at=null,
    reopen_reason=null,
    updated_at=now()
  returning id into v_id;

  insert into public.audit_logs(user_id,event_type,entity_type,entity_id,description,after_data,created_by)
  values(v_owner,'create','expense_custody_month_close',v_id::text,
    'تجهيز تقفيل عهدة شهر '||to_char(v_start,'YYYY-MM'),
    v_snapshot,auth.uid());

  return jsonb_build_object('ok',true,'id',v_id,'status','prepared','snapshot',v_snapshot);
end;
$function$;

drop trigger if exists trg_lock_closed_custody_counts on public.expense_custody_counts;
CREATE TRIGGER trg_lock_closed_custody_counts BEFORE INSERT OR DELETE OR UPDATE ON public.expense_custody_counts FOR EACH ROW EXECUTE FUNCTION private.prevent_closed_expense_custody_period_mutation();

drop trigger if exists trg_lock_closed_custody_expenses on public.app_records;
CREATE TRIGGER trg_lock_closed_custody_expenses BEFORE INSERT OR DELETE OR UPDATE ON public.app_records FOR EACH ROW EXECUTE FUNCTION private.prevent_closed_expense_custody_period_mutation();

drop trigger if exists trg_lock_closed_custody_movements on public.expense_custody_movements;
CREATE TRIGGER trg_lock_closed_custody_movements BEFORE INSERT OR DELETE OR UPDATE ON public.expense_custody_movements FOR EACH ROW EXECUTE FUNCTION private.prevent_closed_expense_custody_period_mutation();

drop trigger if exists trg_lock_closed_employee_advance_repayments on public.employee_advance_repayments;
CREATE TRIGGER trg_lock_closed_employee_advance_repayments BEFORE INSERT OR DELETE OR UPDATE ON public.employee_advance_repayments FOR EACH ROW EXECUTE FUNCTION private.prevent_closed_expense_custody_period_mutation();

drop trigger if exists trg_lock_closed_employee_advances on public.employee_advances;
CREATE TRIGGER trg_lock_closed_employee_advances BEFORE INSERT OR DELETE OR UPDATE ON public.employee_advances FOR EACH ROW EXECUTE FUNCTION private.prevent_closed_expense_custody_period_mutation();

drop trigger if exists trg_lock_closed_expense_submissions on public.expense_submissions;
CREATE TRIGGER trg_lock_closed_expense_submissions BEFORE INSERT OR DELETE OR UPDATE ON public.expense_submissions FOR EACH ROW EXECUTE FUNCTION private.prevent_closed_expense_custody_period_mutation();


revoke all on function private.expense_custody_month_is_closed(uuid,date) from public,anon,authenticated;
revoke all on function private.prevent_closed_expense_custody_period_mutation() from public,anon,authenticated;
revoke all on function public.expense_reviewer_get_monthly_custody_closing(date) from public,anon;
revoke all on function public.expense_reviewer_prepare_monthly_custody_close(date,numeric,text) from public,anon;
revoke all on function public.admin_list_expense_custody_monthly_closures() from public,anon,authenticated;
revoke all on function public.admin_approve_expense_custody_month_close(date) from public,anon;
revoke all on function public.admin_reopen_expense_custody_month(date,text) from public,anon;
grant execute on function public.expense_reviewer_get_monthly_custody_closing(date) to authenticated;
grant execute on function public.expense_reviewer_prepare_monthly_custody_close(date,numeric,text) to authenticated;
grant execute on function public.admin_list_expense_custody_monthly_closures() to authenticated;
grant execute on function public.admin_approve_expense_custody_month_close(date) to authenticated;
grant execute on function public.admin_reopen_expense_custody_month(date,text) to authenticated;
