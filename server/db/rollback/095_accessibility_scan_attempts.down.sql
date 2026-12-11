-- Undo 095: attempts become separate scan numbers again (only possible when no number has two attempts).
alter table accessibility_scans drop constraint if exists accessibility_scans_number_attempt_key;
alter table accessibility_scans drop column if exists attempt;
alter table accessibility_scans add constraint accessibility_scans_project_id_scan_number_key unique (project_id, scan_number);
