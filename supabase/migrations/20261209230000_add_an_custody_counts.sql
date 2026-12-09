create table if not exists public.expense_custody_counts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  frequency text not null check (frequency in ('daily','weekly')),
  period_start date not null,
  period_end date not null,
  counted_on date not null,
  book_balance numeric(14,2) not null,
  actual_balance numeric(14,2) not null check (actual_balance >= 0),
  difference numeric(14,2) not null,
  notes text not null default '',
  created_by uuid not null,
  created_at timestamptz not null default now(),
  constraint expense_custody_counts_valid_period check (period_end >= period_start)
);

create index if not exists expense_custody_counts_owner_date_idx
  on public.expense_custody_counts(owner_id, counted_on desc, created_at desc);

alter table public.expense_custody_counts enable row level security;
revoke all on table public.expense_custody_counts from public, anon, authenticated;

create or replace function public.expense_reviewer_get_custody_counts()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_owner uuid;
  v_rows jsonb;
begin
  if not coalesce(private.is_is_motors_expense_reviewer(), false) then
    raise exception 'AN expense reviewer access required' using errcode='42501';
  end if;

  select r.user_id into v_owner
  from private.user_roles r
  where r.role='admin'
  order by r.user_id
  limit 1;

  if v_owner is null then
    raise exception 'system owner account not found' using errcode='P0002';
  end if;

  select coalesce(jsonb_agg(to_jsonb(x) order by x.counted_on desc, x.created_at desc), '[]'::jsonb)
    into v_rows
  from (
    select id, frequency, period_start, period_end, counted_on,
           book_balance, actual_balance, difference, notes, created_at
    from public.expense_custody_counts
    where owner_id=v_owner
    order by counted_on desc, created_at desc
    limit 100
  ) x;

  return v_rows;
end;
$function$;

create or replace function public.expense_reviewer_create_custody_count(
  p_frequency text,
  p_actual_balance numeric,
  p_notes text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_owner uuid;
  v_today date;
  v_start date;
  v_end date;
  v_book numeric(14,2);
  v_id uuid;
  v_difference numeric(14,2);
begin
  if not coalesce(private.is_is_motors_expense_reviewer(), false) then
    raise exception 'AN expense reviewer access required' using errcode='42501';
  end if;

  if p_frequency is null or p_frequency not in ('daily','weekly')
     or p_actual_balance is null
     or p_actual_balance < 0
     or p_actual_balance > 1000000000
     or char_length(coalesce(p_notes,'')) > 500 then
    raise exception 'invalid custody count details' using errcode='22023';
  end if;

  select r.user_id into v_owner
  from private.user_roles r
  where r.role='admin'
  order by r.user_id
  limit 1;

  if v_owner is null then
    raise exception 'system owner account not found' using errcode='P0002';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_owner::text));

  v_today := (pg_catalog.now() at time zone 'Africa/Cairo')::date;
  if p_frequency='weekly' then
    v_start := pg_catalog.date_trunc('week', v_today::timestamp)::date;
    v_end := v_start + 6;
  else
    v_start := v_today;
    v_end := v_today;
  end if;

  select coalesce(sum(case
    when movement_type in ('funding','return') then amount
    else -amount
  end),0)::numeric(14,2)
  into v_book
  from public.expense_custody_movements
  where owner_id=v_owner;

  v_difference := (p_actual_balance-v_book)::numeric(14,2);

  insert into public.expense_custody_counts(
    owner_id,frequency,period_start,period_end,counted_on,
    book_balance,actual_balance,difference,notes,created_by
  )
  values(
    v_owner,p_frequency,v_start,v_end,v_today,v_book,
    p_actual_balance,v_difference,trim(coalesce(p_notes,'')),(select auth.uid())
  )
  returning id into v_id;

  insert into public.audit_logs(
    user_id,event_type,entity_type,entity_id,description,after_data,created_by
  )
  values(
    v_owner,'create','expense_custody_count',v_id::text,
    case when p_frequency='weekly' then 'تسجيل جرد أسبوعي للعهدة' else 'تسجيل جرد يومي للعهدة' end,
    jsonb_build_object(
      'frequency',p_frequency,'period_start',v_start,'period_end',v_end,
      'book_balance',v_book,'actual_balance',p_actual_balance,
      'difference',v_difference,'notes',trim(coalesce(p_notes,''))
    ),
    (select auth.uid())
  );

  return jsonb_build_object(
    'id',v_id,'frequency',p_frequency,'period_start',v_start,
    'period_end',v_end,'counted_on',v_today,'book_balance',v_book,
    'actual_balance',p_actual_balance,'difference',v_difference,
    'notes',trim(coalesce(p_notes,''))
  );
end;
$function$;

revoke all on function public.expense_reviewer_get_custody_counts() from public, anon;
revoke all on function public.expense_reviewer_create_custody_count(text,numeric,text) from public, anon;
grant execute on function public.expense_reviewer_get_custody_counts() to authenticated;
grant execute on function public.expense_reviewer_create_custody_count(text,numeric,text) to authenticated;
