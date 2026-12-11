-- Undo 080: the injection / XSS / CSRF library scenarios are removed.
delete from security_scenarios where project_id is null and id in ('XSS-001','SQLI-001','REDIR-001','PATH-001','CSRF-001');
