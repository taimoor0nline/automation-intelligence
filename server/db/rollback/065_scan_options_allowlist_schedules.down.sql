-- Undo 065.
drop table if exists ci_scan_schedules;
drop table if exists ci_secret_allowlist;
alter table ci_scan_runs drop column if exists options;
