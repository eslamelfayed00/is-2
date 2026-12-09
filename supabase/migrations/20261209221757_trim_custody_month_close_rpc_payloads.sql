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
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',c.id,'month_start',c.month_start,'status',c.status,
    'opening_balance',c.opening_balance,'funding_total',c.funding_total,
    'expenses_total',c.expenses_total,'advances_total',c.advances_total,
    'returns_total',c.returns_total,'book_balance',c.book_balance,
    'actual_balance',c.actual_balance,'difference',c.difference,
    'notes',c.notes,'prepared_at',c.prepared_at,'approved_at',c.approved_at,
    'reopened_at',c.reopened_at,'reopen_reason',c.reopen_reason
  ) order by c.month_start desc),'[]'::jsonb)
  into v_rows
  from public.expense_custody_monthly_closures c where c.owner_id=v_owner;
  return v_rows;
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

  select jsonb_build_object('id',c.id,'status',c.status,'actual_balance',c.actual_balance,
    'difference',c.difference,'notes',c.notes,'prepared_at',c.prepared_at,
    'approved_at',c.approved_at,'reopen_reason',c.reopen_reason) into v_closure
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
revoke all on function public.expense_reviewer_get_monthly_custody_closing(date) from public,anon;
revoke all on function public.admin_list_expense_custody_monthly_closures() from public,anon,authenticated;
grant execute on function public.expense_reviewer_get_monthly_custody_closing(date) to authenticated;
grant execute on function public.admin_list_expense_custody_monthly_closures() to authenticated;
