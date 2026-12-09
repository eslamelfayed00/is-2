revoke all on function public.expense_reviewer_update_approved_expense(text,text,numeric,date,text,text,text,text) from public, anon;
revoke all on function public.expense_reviewer_delete_approved_expense(text) from public, anon;
grant execute on function public.expense_reviewer_update_approved_expense(text,text,numeric,date,text,text,text,text) to authenticated;
grant execute on function public.expense_reviewer_delete_approved_expense(text) to authenticated;