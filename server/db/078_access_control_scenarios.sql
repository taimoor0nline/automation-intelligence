-- Access control (requirement 3.3, milestone M5): two read-only library scenarios that log in as a test user of a chosen role
-- (Environments → test users) and open addresses that this role or user must NOT see. Nothing is changed.
insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
select 'AUTHZ-001',1,'A lower role cannot open pages of a higher role','ACCESS_CONTROL',array['WEB'],
  'A01 Broken Access Control','CWE-285: Improper Authorization','ACTIVE_READ_ONLY',
  '["The environment is set to Active with recorded permission","A test user with the lower role is saved on the environment (Environments → test users)","The list of pages only a higher role may open, e.g. /admin"]'::jsonb,
  '["One test user with the LOWER role (e.g. Customer); it logs in through the normal login page"]'::jsonb,
  '["Pages that only a higher role (e.g. Admin) may open"]'::jsonb,
  '["Log in through the login page as the test user of the chosen role","Open each listed address with that login (read-only GET, redirects not followed)","Record the status, redirect target, page title, size and whether a login form is shown"]'::jsonb,
  'Every listed page refuses the lower role: 401 / 403, a redirect away, a login form, or an access-denied page.',
  '["Secure: status 401 or 403","Secure: redirect (3xx) to another page","Secure: a login form or an access-denied page instead of the content","Vulnerable: status 200 with the real page for the lower role","Inconclusive: not found (404), another status, or the login did not work"]'::jsonb,
  '["Role used, address, HTTP status, redirect target, page title, size"]'::jsonb,
  'None: read-only requests, nothing is changed. The test user is only logged in.',
  '["OWASP WSTG-ATHZ-03 Testing for Privilege Escalation","OWASP Top 10 A01 Broken Access Control","OWASP ASVS V4 Access Control","CWE-285"]'::jsonb,
  'Check the role on the SERVER for every protected page and API (e.g. an authorization middleware with the allowed roles), and answer 403 when the role is not allowed. Hiding the menu link is not protection.'
where not exists (select 1 from security_scenarios where id='AUTHZ-001' and project_id is null);

insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
select 'AUTHZ-002',1,'A user cannot open another user''s records (IDOR)','ACCESS_CONTROL',array['WEB','API'],
  'A01 Broken Access Control','CWE-639: Authorization Bypass Through User-Controlled Key','ACTIVE_READ_ONLY',
  '["The environment is set to Active with recorded permission","A test user of the chosen role is saved on the environment","Addresses of records that belong to ANOTHER user, e.g. /invoices/2"]'::jsonb,
  '["One test user (e.g. Customer); the listed records must belong to a different user"]'::jsonb,
  '["Addresses of another user''s records (orders, invoices, profiles), e.g. /invoices/2, /api/orders/2"]'::jsonb,
  '["Log in through the login page as the test user of the chosen role","Open each listed record address with that login (read-only GET, redirects not followed)","Record the status, redirect target, page title, size and whether a login form is shown"]'::jsonb,
  'Every listed record of another user is refused: 401 / 403 / 404, a redirect away, or an access-denied page.',
  '["Secure: status 401, 403 or 404 (the record is hidden)","Secure: redirect (3xx) or an access-denied page","Vulnerable: status 200 with the other user''s record","Inconclusive: another status, or the login did not work"]'::jsonb,
  '["Role used, address, HTTP status, redirect target, page title, size"]'::jsonb,
  'None: read-only requests, nothing is changed. The test user is only logged in.',
  '["OWASP WSTG-ATHZ-04 Testing for Insecure Direct Object References","OWASP API Security Top 10 API1 Broken Object Level Authorization","OWASP Top 10 A01 Broken Access Control","CWE-639"]'::jsonb,
  'On the SERVER, load every record together with its owner and compare it with the logged-in user (or tenant) before returning it; answer 403 or 404 otherwise. Do not rely on hard-to-guess ids.'
where not exists (select 1 from security_scenarios where id='AUTHZ-002' and project_id is null);

-- A Security story with an access-control test logs in as a test user of this role (Environments → test users).
alter table project_stories add column if not exists security_role text;
