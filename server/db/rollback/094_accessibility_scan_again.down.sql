-- Undo 094: scans forget their login user and the scan they repeat.
alter table accessibility_scans drop column if exists repeat_of;
alter table accessibility_scans drop column if exists login_as;
