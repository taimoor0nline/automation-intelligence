-- Undo 085: the M7 business logic library scenarios are removed.
delete from security_scenarios where project_id is null and id in ('BIZ-001','BIZ-002','BIZ-003','BIZ-004');
