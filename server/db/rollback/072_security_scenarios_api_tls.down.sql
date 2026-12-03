-- Undo 072 (their runs keep their results; the scenarios are removed from the library).
delete from security_scenarios where id in ('AUTH-002','TLS-001');
