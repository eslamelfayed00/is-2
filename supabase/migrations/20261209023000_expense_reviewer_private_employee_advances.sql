create table if not exists public.employee_advances (
  id uuid primary key default gen_random_uuid(),
  employee_name text not null check (char_length(trim(employee_name)) between 2 and 120),
  amount numeric(14,2) not null check (amount > 0 and amount <= 1000000000),
  advance_date date not null default current_date,
  reason text not null default '' check (char_length(reason) <= 500),
  total_repaid numeric(14,2) not null default 0 check (total_repaid >= 0 and total_repaid <= amount),
  status text not null default 'open' check (status in ('open','paid')),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists employee_advances_date_idx on public.employee_advances(advance_date desc, created_at desc);

create table if not exists public.employee_advance_repayments (
  id uuid primary key default gen_random_uuid(),
  advance_id uuid not null references public.employee_advances(id) on delete cascade,
  amount numeric(14,2) not null check (amount > 0 and amount <= 1000000000),
  repayment_date date not null default current_date,
  notes text not null default '' check (char_length(notes) <= 500),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);
create index if not exists employee_advance_repayments_advance_idx on public.employee_advance_repayments(advance_id, repayment_date desc, created_at desc);

alter table public.employee_advances enable row level security;
alter table public.employee_advance_repayments enable row level security;
revoke all on public.employee_advances, public.employee_advance_repayments from public, anon, authenticated;

create or replace function public.expense_reviewer_list_employee_advances()
returns jsonb language plpgsql stable security definer set search_path = ''
as $function$
declare v_rows jsonb;
begin
  if not coalesce(private.is_is_motors_expense_reviewer(), false) then
    raise exception 'AN expense reviewer access required' using errcode='42501';
  end if;
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id',a.id,'employee_name',a.employee_name,'amount',a.amount,
      'advance_date',a.advance_date,'reason',a.reason,'total_repaid',a.total_repaid,
      'remaining_amount',a.amount-a.total_repaid,'status',a.status,'created_at',a.created_at,
      'repayments',coalesce((
        select jsonb_agg(jsonb_build_object(
          'id',p.id,'amount',p.amount,'repayment_date',p.repayment_date,
          'notes',p.notes,'created_at',p.created_at
        ) order by p.repayment_date desc,p.created_at desc)
        from public.employee_advance_repayments p where p.advance_id=a.id
      ),'[]'::jsonb)
    ) order by a.advance_date desc,a.created_at desc
  ),'[]'::jsonb) into v_rows
  from public.employee_advances a;
  return v_rows;
end;
$function$;

create or replace function public.expense_reviewer_add_employee_advance(
  p_employee_name text,p_amount numeric,p_date date default current_date,p_reason text default ''
)
returns uuid language plpgsql security definer set search_path = ''
as $function$
declare v_id uuid;
begin
  if not coalesce(private.is_is_motors_expense_reviewer(), false) then
    raise exception 'AN expense reviewer access required' using errcode='42501';
  end if;
  if char_length(trim(coalesce(p_employee_name,''))) not between 2 and 120
     or p_amount is null or p_amount<=0 or p_amount>1000000000
     or char_length(coalesce(p_reason,''))>500 then
    raise exception 'invalid employee advance details' using errcode='22023';
  end if;
  insert into public.employee_advances(employee_name,amount,advance_date,reason,created_by)
  values(trim(p_employee_name),p_amount,coalesce(p_date,current_date),trim(coalesce(p_reason,'')),(select auth.uid()))
  returning id into v_id;
  return v_id;
end;
$function$;

create or replace function public.expense_reviewer_add_employee_advance_repayment(
  p_advance_id uuid,p_amount numeric,p_date date default current_date,p_notes text default ''
)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare v_advance public.employee_advances%rowtype; v_remaining numeric(14,2);
begin
  if not coalesce(private.is_is_motors_expense_reviewer(), false) then
    raise exception 'AN expense reviewer access required' using errcode='42501';
  end if;
  if p_advance_id is null or p_amount is null or p_amount<=0 or p_amount>1000000000
     or char_length(coalesce(p_notes,''))>500 then
    raise exception 'invalid employee advance repayment details' using errcode='22023';
  end if;
  select * into v_advance from public.employee_advances where id=p_advance_id for update;
  if not found then raise exception 'employee advance not found' using errcode='P0002'; end if;
  v_remaining:=v_advance.amount-v_advance.total_repaid;
  if p_amount>v_remaining then
    raise exception 'repayment exceeds remaining employee advance balance' using errcode='22023';
  end if;
  insert into public.employee_advance_repayments(advance_id,amount,repayment_date,notes,created_by)
  values(p_advance_id,p_amount,coalesce(p_date,current_date),trim(coalesce(p_notes,'')),(select auth.uid()));
  update public.employee_advances
  set total_repaid=total_repaid+p_amount,
      status=case when total_repaid+p_amount>=amount then 'paid' else 'open' end,
      updated_at=pg_catalog.now()
  where id=p_advance_id;
  return jsonb_build_object('ok',true,'remaining_amount',v_remaining-p_amount);
end;
$function$;

revoke all on function public.expense_reviewer_list_employee_advances() from public,anon,authenticated;
revoke all on function public.expense_reviewer_add_employee_advance(text,numeric,date,text) from public,anon,authenticated;
revoke all on function public.expense_reviewer_add_employee_advance_repayment(uuid,numeric,date,text) from public,anon,authenticated;
grant execute on function public.expense_reviewer_list_employee_advances() to authenticated;
grant execute on function public.expense_reviewer_add_employee_advance(text,numeric,date,text) to authenticated;
grant execute on function public.expense_reviewer_add_employee_advance_repayment(uuid,numeric,date,text) to authenticated;

do $$
begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime') then
    if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='employee_advances') then
      alter publication supabase_realtime add table public.employee_advances;
    end if;
    if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='employee_advance_repayments') then
      alter publication supabase_realtime add table public.employee_advance_repayments;
    end if;
  end if;
end $$;
