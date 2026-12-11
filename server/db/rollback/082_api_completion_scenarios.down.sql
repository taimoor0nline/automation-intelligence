-- Undo 082: the expired-token, request validation, paging, parameter tampering and schema library scenarios are removed.
-- (API tokens saved on test users stay in project_environments.test_users as tokenEncrypted; older code ignores them.)
delete from security_scenarios where project_id is null and id in ('TOKEN-001','VALID-001','PAGE-001','PARAM-001','SCHEMA-001');
