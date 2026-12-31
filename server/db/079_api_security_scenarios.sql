-- More read-only library scenarios for access control and API security (requirement 3.3 / 3.8, milestone M5).
-- AUTHZ-003 cross-tenant isolation uses the same proven check as AUTHZ-002 (records of another organisation).
insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation,base_check)
select 'AUTHZ-003',1,'A user cannot open another organisation''s (tenant''s) data','ACCESS_CONTROL',array['WEB','API'],
  'A01 Broken Access Control','CWE-639: Authorization Bypass Through User-Controlled Key','ACTIVE_READ_ONLY',
  '["The environment is set to Active with recorded permission","A test user of tenant A is saved on the environment","Addresses of records that belong to tenant B, e.g. /api/companies/B/invoices"]'::jsonb,
  '["One test user of tenant A; the listed records must belong to another tenant"]'::jsonb,
  '["Addresses of another tenant''s records or pages"]'::jsonb,
  '["Log in through the login page as the test user of the chosen role","Open each listed address of the other tenant (read-only GET, redirects not followed)","Record the status, redirect target, page title and size"]'::jsonb,
  'Every listed record of another tenant is refused: 401 / 403 / 404, a redirect away, or an access-denied page.',
  '["Secure: status 401, 403 or 404","Secure: redirect (3xx) or an access-denied page","Vulnerable: status 200 with the other tenant''s data","Inconclusive: another status, or the login did not work"]'::jsonb,
  '["Role used, address, HTTP status, redirect target, page title, size"]'::jsonb,
  'None: read-only requests, nothing is changed.',
  '["OWASP WSTG-ATHZ-04","OWASP API Security Top 10 API1 Broken Object Level Authorization","OWASP Top 10 A01 Broken Access Control","CWE-639"]'::jsonb,
  'Scope every query by the logged-in user''s tenant on the SERVER (e.g. where tenant_id = current tenant) and answer 403 / 404 for other tenants'' records.',
  'AUTHZ-002'
where not exists (select 1 from security_scenarios where id='AUTHZ-003' and project_id is null);

insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
select 'API-001',1,'APIs do not return secret fields (excessive data exposure)','API_SECURITY',array['API'],
  'A01 Broken Access Control','CWE-213: Exposure of Sensitive Information Due to Incompatible Policies','ACTIVE_READ_ONLY',
  '["The environment is set to Active with recorded permission","API addresses that return JSON, e.g. /api/profile","Optional: the role to log in as (for APIs that need a login)"]'::jsonb,
  '["Optional: one test user of the chosen role"]'::jsonb,
  '["JSON API addresses, e.g. /api/profile, /api/users/me"]'::jsonb,
  '["If a role is chosen, log in through the login page as that test user","Call each API address once (read-only GET)","Look at the FIELD NAMES of the JSON answer for secret fields (password, password hash, token, secret, API key, card number …); values are never stored"]'::jsonb,
  'No API answer contains secret fields such as passwords, password hashes, tokens, API keys or card numbers.',
  '["Secure: JSON answer without secret field names","Vulnerable: a secret field name is in the answer (only the field name is recorded)","Inconclusive: no JSON answer, 401 / 403 / 404, or the login did not work"]'::jsonb,
  '["Role used, address, HTTP status, the secret field NAMES found (never their values)"]'::jsonb,
  'None: read-only requests, nothing is changed.',
  '["OWASP API Security Top 10 API3 Broken Object Property Level Authorization","OWASP Top 10 A01","CWE-213"]'::jsonb,
  'Return only the fields the client needs: map database records to a response object with an allow-list of fields, and never include password hashes, tokens or keys.'
where not exists (select 1 from security_scenarios where id='API-001' and project_id is null);

insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
select 'API-002',1,'Old API versions are switched off','API_SECURITY',array['API'],
  'A05 Security Misconfiguration','CWE-1059: Insufficient Technical Documentation','ACTIVE_READ_ONLY',
  '["The environment is set to Active with recorded permission","Addresses of OLD API versions that should be gone, e.g. /api/v1/orders"]'::jsonb,
  '["None: the test calls the old addresses without a login"]'::jsonb,
  '["Old API version addresses, e.g. /api/v1/orders, /api/v1/users"]'::jsonb,
  '["Call each old address once without a login (read-only GET, redirects not followed)","Record the status, content type and size"]'::jsonb,
  'Every old API version address is gone: 404 / 410, or a redirect to the current version.',
  '["Secure: status 404 or 410","Secure: redirect (3xx) to another address","Vulnerable: status 200 (the old version still answers, here even without a login)","Vulnerable: status 401 / 403 (the old version is still deployed)","Inconclusive: another status"]'::jsonb,
  '["Address, HTTP status, content type, size"]'::jsonb,
  'None: read-only requests, nothing is changed.',
  '["OWASP API Security Top 10 API9 Improper Inventory Management","OWASP Top 10 A05"]'::jsonb,
  'Keep an inventory of API versions and switch old versions off (404 / 410) once clients have moved; old versions often miss the newer security checks.'
where not exists (select 1 from security_scenarios where id='API-002' and project_id is null);
