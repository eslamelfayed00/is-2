with ranked as (
  select
    t.id,
    t.user_id,
    t.created_by,
    t.created_at,
    t.reversal_of,
    row_number() over (
      partition by t.user_id, t.reversal_of
      order by t.created_at asc, t.id asc
    ) as rn,
    first_value(t.id) over (
      partition by t.user_id, t.reversal_of
      order by t.created_at asc, t.id asc
    ) as keeper_id
  from public.financial_transactions t
  where t.reversal_of is not null
),
extras as (
  select r.id, r.user_id, r.created_by, r.reversal_of, r.keeper_id
  from ranked r
  where r.rn > 1
),
logged as (
  insert into public.audit_logs (
    user_id, event_type, entity_type, entity_id, description,
    before_data, after_data, created_by
  )
  select
    t.user_id,
    'delete',
    'financial_transactions',
    t.id::text,
    'إزالة قيد عكسي مكرر مع الإبقاء على أول قيد عكسي لنفس الحركة الأصلية',
    to_jsonb(t),
    jsonb_build_object('kept_reversal_id', e.keeper_id, 'reversal_of', e.reversal_of),
    t.created_by
  from extras e
  join public.financial_transactions t on t.id = e.id
  returning entity_id
)
delete from public.financial_transactions t
using extras e
where t.id = e.id
  and exists (select 1 from logged l where l.entity_id = e.id::text);

create unique index if not exists financial_transactions_one_reversal_per_original
  on public.financial_transactions (user_id, reversal_of)
  where reversal_of is not null;
