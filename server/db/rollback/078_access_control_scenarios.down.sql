-- Undo 078: the access-control library scenarios and the story's test-user role are removed.
delete from security_scenarios where project_id is null and id in ('AUTHZ-001','AUTHZ-002');
alter table project_stories drop column if exists security_role;
