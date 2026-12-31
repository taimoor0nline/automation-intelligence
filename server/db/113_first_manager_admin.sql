-- The first active Manager (the account that set up this TestNexus) becomes Admin, so the portal always has an Admin.
-- Other Managers stay Managers (project managers); an Admin can change any role in Administration → Users.
update users set role='ADMIN', updated_at=now()
where id = (select id from users where role='MANAGER' and is_active=true order by created_at, id limit 1)
  and not exists (select 1 from users where role='ADMIN');

-- Test runs record the role of the person who ran them: ADMIN is now allowed too.
alter table test_runs drop constraint if exists chk_test_runs_executed_role;
alter table test_runs add constraint chk_test_runs_executed_role
  check (executed_by_role is null or executed_by_role in ('DEV','QA','MANAGER','ADMIN'));
