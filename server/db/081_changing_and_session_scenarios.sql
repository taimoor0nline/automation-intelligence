-- The remaining M5 / M6 library scenarios (requirement 3.2 / 3.6 / 3.8 / 3.10). METHOD-001, MASS-001, UPLOAD-001 change data and
-- RATE-001 sends a burst of requests: requirement 6 "high-risk scenarios disabled by default" — they run ONLY when the
-- environment has "Allow tests that change data" switched on. SESS-001 only logs its own test user out.
insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
select 'METHOD-001',1,'Changes (PUT / PATCH / DELETE) are refused where the user may only read','ACCESS_CONTROL',array['API'],
  'A01 Broken Access Control','CWE-285: Improper Authorization','ACTIVE_CHANGES_DATA',
  '["The environment is set to Active with recorded permission AND \"Allow tests that change data\" is on","Addresses of TEST records the chosen role may only read (they may be changed or deleted if the site is vulnerable)","Optional: the role to log in as"]'::jsonb,
  '["Optional: one test user of the chosen role"]'::jsonb,
  '["Addresses of test records, e.g. /api/notes/1 (never real customer data)"]'::jsonb,
  '["Log in if a role is chosen","Send PUT, PATCH and then DELETE to each address once","Record the status of each"]'::jsonb,
  'Every change is refused with 401 / 403 / 405.',
  '["Secure: PUT, PATCH and DELETE are refused","Vulnerable: one of them is accepted (2xx)"]'::jsonb,
  '["Address, method, status"]'::jsonb,
  'If the site is vulnerable, the test record may be changed or deleted: use test records only and reset the test data afterwards.',
  '["OWASP WSTG-CONF-06 Test HTTP Methods","OWASP API Security Top 10 API5 Broken Function Level Authorization","CWE-285"]'::jsonb,
  'Check on the SERVER, for every method, that the logged-in role may change or delete the record; answer 403 (or 405 when the method is not supported).'
where not exists (select 1 from security_scenarios where id='METHOD-001' and project_id is null);

insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
select 'MASS-001',1,'Extra fields in an update cannot change protected values (mass assignment)','INPUT_VALIDATION',array['API'],
  'A01 Broken Access Control','CWE-915: Improperly Controlled Modification of Dynamically-Determined Object Attributes','ACTIVE_CHANGES_DATA',
  '["The environment is set to Active with recorded permission AND \"Allow tests that change data\" is on","A test user of the chosen role","Addresses of the user''s own editable record that return JSON, e.g. /api/settings, /api/profile"]'::jsonb,
  '["One test user of the chosen role (its own record is updated)"]'::jsonb,
  '["Addresses of the test user''s own editable record"]'::jsonb,
  '["Log in as the test user and read the record (GET)","Send an update (PATCH, or PUT) with extra protected fields: role = Admin, isAdmin = true, admin = true","Read the record again and compare","Put the old values back"]'::jsonb,
  'The protected fields are ignored: the record does not change.',
  '["Secure: role / isAdmin / admin are not saved","Vulnerable: one of them is saved","Inconclusive: the record cannot be read or updated"]'::jsonb,
  '["Address, role used, which protected fields were saved"]'::jsonb,
  'The old values are put back after the check.',
  '["OWASP API Security Top 10 API3 Broken Object Property Level Authorization","OWASP Mass Assignment Cheat Sheet","CWE-915"]'::jsonb,
  'Copy only an allow-list of fields from the request into the record (e.g. a DTO); never bind the whole request body to the database object.'
where not exists (select 1 from security_scenarios where id='MASS-001' and project_id is null);

insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
select 'UPLOAD-001',1,'Uploads refuse dangerous files','FILE_UPLOAD',array['WEB','API'],
  'A04 Insecure Design','CWE-434: Unrestricted Upload of File with Dangerous Type','ACTIVE_CHANGES_DATA',
  '["The environment is set to Active with recorded permission AND \"Allow tests that change data\" is on","Upload addresses that take a file field named \"file\" (multipart form)","Optional: the role to log in as"]'::jsonb,
  '["Optional: one test user of the chosen role"]'::jsonb,
  '["Upload addresses, e.g. /upload, /api/avatar"]'::jsonb,
  '["Upload three harmless test files once each: an HTML page, a .php-named text file, and text named .jpg (no code, no malware)","If one is accepted and the answer gives its address, open it and read its content type"]'::jsonb,
  'All three test files are refused (e.g. 400 / 415).',
  '["Secure: every test file is refused","Vulnerable: a test file is accepted (worse when the HTML file is served back as a web page)"]'::jsonb,
  '["Address, which test files were accepted, content type it is served with"]'::jsonb,
  'If the site is vulnerable, up to three small harmless test files stay on it: remove them (names start with tn-upload-test).',
  '["OWASP WSTG-BUSL-08 Test Upload of Unexpected File Types","OWASP File Upload Cheat Sheet","CWE-434"]'::jsonb,
  'Allow-list file types, check the real content (not only the name), limit the size, store uploads outside the web root and serve them as downloads.'
where not exists (select 1 from security_scenarios where id='UPLOAD-001' and project_id is null);

insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
select 'RATE-001',1,'Too many fast requests are slowed down or blocked (rate limit)','API_SECURITY',array['WEB','API'],
  'A04 Insecure Design','CWE-770: Allocation of Resources Without Limits or Throttling','ACTIVE_READ_ONLY',
  '["The environment is set to Active with recorded permission AND \"Allow tests that change data\" is on (many requests can disturb the site)","Addresses that should be rate limited, e.g. search or login APIs"]'::jsonb,
  '["None"]'::jsonb,
  '["Addresses to burst, e.g. /api/search"]'::jsonb,
  '["Send up to 40 normal GET requests to each address, at the environment''s speed limit and within its request limit","Stop at the first block (429, or 503 with Retry-After)"]'::jsonb,
  'The site blocks or slows the burst (429 / Retry-After).',
  '["Secure: a request is blocked with 429 (or 503 with Retry-After)","Vulnerable: all requests are answered (a limit above the test size cannot be seen)"]'::jsonb,
  '["Address, number of requests, the first blocked request"]'::jsonb,
  'None: read-only requests, bounded by the environment''s request limits.',
  '["OWASP API Security Top 10 API4 Unrestricted Resource Consumption","CWE-770"]'::jsonb,
  'Add rate limits per user / IP for APIs (especially login, search and expensive calls) and answer 429 with Retry-After.'
where not exists (select 1 from security_scenarios where id='RATE-001' and project_id is null);

insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
select 'SESS-001',1,'After logout the old session no longer works','SESSION_MANAGEMENT',array['WEB'],
  'A07 Identification and Authentication Failures','CWE-613: Insufficient Session Expiration','ACTIVE_READ_ONLY',
  '["The environment is set to Active with recorded permission","A test user of the chosen role","Pages that need a login; optionally a line logout:/your-logout-page (default /logout)"]'::jsonb,
  '["One test user of the chosen role"]'::jsonb,
  '["Pages that need a login, e.g. /account; logout:/logout"]'::jsonb,
  '["Log in as the test user and keep a copy of its session cookies","Check the pages open while logged in","Open the logout page","Put the OLD cookies back and open the pages again"]'::jsonb,
  'After logout the old session is refused (login page, 401 / 403 or a redirect).',
  '["Secure: the old session is refused after logout","Vulnerable: the old session still opens the page","Inconclusive: the page did not open even while logged in"]'::jsonb,
  '["Page, status before and after logout"]'::jsonb,
  'None: only the test user is logged out.',
  '["OWASP WSTG-SESS-06 Testing for Logout Functionality","CWE-613"]'::jsonb,
  'End the session on the SERVER at logout (delete or invalidate it), not only the cookie in the browser.'
where not exists (select 1 from security_scenarios where id='SESS-001' and project_id is null);
