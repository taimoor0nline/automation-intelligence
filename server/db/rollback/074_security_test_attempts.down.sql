-- Undo 074.
drop index if exists security_runs_group_idx;
drop index if exists security_runs_attempt_key;
alter table security_runs drop column if exists targets_key;
alter table security_runs drop column if exists attempt;
alter table security_runs drop column if exists test_number;
