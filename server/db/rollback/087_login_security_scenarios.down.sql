-- Undo 087: the login security library scenarios are removed.
delete from security_scenarios where project_id is null and id in ('AUTH-003','AUTH-004','AUTH-005','AUTH-006');
