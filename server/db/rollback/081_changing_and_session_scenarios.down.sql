-- Undo 081: the data-changing, rate-limit and session library scenarios are removed.
delete from security_scenarios where project_id is null and id in ('METHOD-001','MASS-001','UPLOAD-001','RATE-001','SESS-001');
