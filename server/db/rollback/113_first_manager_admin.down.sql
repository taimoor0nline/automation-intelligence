-- Undo 113: Admins go back to Manager, and test runs by an Admin are recorded as Manager.
update users set role='MANAGER', updated_at=now() where role='ADMIN';
update project_members set role='MANAGER' where role='ADMIN';
update test_runs set executed_by_role='MANAGER' where executed_by_role='ADMIN';
alter table test_runs drop constraint if exists chk_test_runs_executed_role;
alter table test_runs add constraint chk_test_runs_executed_role
  check (executed_by_role is null or executed_by_role in ('DEV','QA','MANAGER'));
