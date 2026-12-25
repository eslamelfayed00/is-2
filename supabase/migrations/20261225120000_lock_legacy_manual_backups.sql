-- Security hardening: isolate the legacy manual-backup table.
-- The current application uses public.app_backups; no client code references
-- public.app_records_manual_backups. Preserve all existing rows untouched.
-- Keep owner/service_role access; deny browser roles and enable default-deny RLS.

begin;

revoke all privileges on table public.app_records_manual_backups
  from public, anon, authenticated;

alter table public.app_records_manual_backups
  enable row level security;

commit;
