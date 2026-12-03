-- Undo 084: the M6 completion library scenarios are removed.
delete from security_scenarios where project_id is null and id in ('CMDI-001','SSTI-001','NOSQL-001','SSRF-001','XXE-001','CORS-001','XSS-002','XSS-003','CSRF-002','SESS-002','SESS-003');
