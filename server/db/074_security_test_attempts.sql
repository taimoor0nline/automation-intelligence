-- Security tests grouped like Code scans: the same scenario on the same environment with the same addresses is one
-- "Security test #N"; running it again adds an attempt (Times run, History). run_number stays as the internal sequence.
alter table security_runs add column if not exists test_number integer;
alter table security_runs add column if not exists attempt integer;
alter table security_runs add column if not exists targets_key text;
update security_runs set test_number=run_number, attempt=1 where test_number is null;
update security_runs set targets_key=md5(coalesce((select string_agg(v,'|' order by v) from jsonb_array_elements_text(targets) v),'')) where targets_key is null;
alter table security_runs alter column test_number set not null;
alter table security_runs alter column attempt set not null;
create unique index if not exists security_runs_attempt_key on security_runs(project_id, test_number, attempt);
create index if not exists security_runs_group_idx on security_runs(project_id, scenario_id, environment_id, targets_key);
