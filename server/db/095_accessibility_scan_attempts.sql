-- "Scan again" is an attempt of the same scan (like Code scans and test runs): Scan #1 · attempt 2.
-- A new setup is a new scan number; repeats keep the number and count the attempt.
alter table accessibility_scans add column if not exists attempt integer not null default 1;
alter table accessibility_scans drop constraint if exists accessibility_scans_project_id_scan_number_key;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'accessibility_scans_number_attempt_key') then
    alter table accessibility_scans add constraint accessibility_scans_number_attempt_key unique (project_id, scan_number, attempt);
  end if;
end $$;
