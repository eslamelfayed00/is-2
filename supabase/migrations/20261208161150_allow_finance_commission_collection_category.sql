alter table public.financial_transactions
  drop constraint if exists financial_transactions_category_check;

alter table public.financial_transactions
  add constraint financial_transactions_category_check
  check (
    category = any (
      array[
        'car_collection'::text,
        'car_purchase'::text,
        'car_prep'::text,
        'expense'::text,
        'capital_deposit'::text,
        'capital_withdrawal'::text,
        'manual'::text,
        'reversal'::text,
        'commission_income'::text,
        'commission_expense'::text,
        'finance_commission_collection'::text
      ]
    )
  );
