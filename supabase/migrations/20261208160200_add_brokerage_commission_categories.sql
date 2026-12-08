-- Add independent brokerage commission categories to the cashbook ledger.
-- Incoming commission is income; outgoing commission paid to an intermediary is an expense.
alter table public.financial_transactions
  drop constraint if exists financial_transactions_category_check;

alter table public.financial_transactions
  add constraint financial_transactions_category_check
  check (category in (
    'car_collection',
    'car_purchase',
    'car_prep',
    'expense',
    'capital_deposit',
    'capital_withdrawal',
    'manual',
    'reversal',
    'commission_income',
    'commission_expense'
  ));
