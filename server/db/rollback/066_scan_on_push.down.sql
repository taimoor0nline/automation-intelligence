-- Undo 066 (push schedules are removed first: they have no hour).
delete from ci_scan_schedules where frequency = 'ON_PUSH';
alter table ci_scan_schedules drop column if exists last_push_at;
alter table ci_scan_schedules drop column if exists last_commit;
alter table ci_scan_schedules drop column if exists webhook_secret;
alter table ci_scan_schedules alter column hour set not null;
alter table ci_scan_schedules drop constraint if exists ci_scan_schedules_frequency_check;
alter table ci_scan_schedules add constraint ci_scan_schedules_frequency_check check (frequency in ('DAILY','WEEKLY'));
