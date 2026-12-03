-- Undo 079: the cross-tenant and API security library scenarios are removed.
delete from security_scenarios where project_id is null and id in ('AUTHZ-003','API-001','API-002');
