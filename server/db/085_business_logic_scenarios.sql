-- M7 Business logic security (requirement 3.9): amounts set by the browser, the same request done twice (duplicate payment /
-- replay), workflow steps that must be refused (approving your own request, skipping approval, setting a status
-- directly) and changing another user's record. Multi-step: "create:" lines make a record first, {id} is its id.
-- All four change data: they run only with "Allow tests that change or delete data" and log in as a test user.
insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
select 'BIZ-001',
  1,
  'Prices, quantities and discounts cannot be changed by the browser',
  'BUSINESS_LOGIC_ABUSE',
  array['WEB','API']::text[],
  'A04 Insecure Design',
  'CWE-840: Business Logic Errors',
  'ACTIVE_CHANGES_DATA',
  '["The environment is set to Active and allows tests that change or delete data","A test user of the chosen role","One line per request: METHOD /path {json body}, e.g. POST /api/orders {\"productId\":1,\"quantity\":1,\"price\":25}"]'::jsonb,
  '["The chosen role (Log in as)"]'::jsonb,
  '["A normal order / checkout request body that works for the test user"]'::jsonb,
  '["Log in as the test user and send the normal request once (it must work)","Send it again with each amount changed: negative or zero quantity, negative or 0.01 price/amount, 100 % and 1000 % discount, an extra discountPercent=100","Read each answer: is the changed amount used (shown back, or the total is zero / negative / lower)?","Optional: a cleanup: line (e.g. cleanup: DELETE /api/orders/{id}) deletes the test records afterwards"]'::jsonb,
  'The server refuses changed amounts or calculates them itself (price from its own catalogue, quantity within limits, no discount the shop did not give).',
  '["Vulnerable: a changed amount is accepted and used (shown back, or the total becomes zero, negative or lower)","Secure: refused (4xx) or recalculated by the server","Inconclusive: the normal request does not work, or the answer does not show the amounts"]'::jsonb,
  '["Request line, each changed field and value, HTTP status, totals in the answer"]'::jsonb,
  'Creates test orders. Add a cleanup: line to delete them, or remove them from the test environment afterwards.',
  '["OWASP WSTG-BUSL-01 Test Business Logic Data Validation","OWASP WSTG-BUSL-09","OWASP Top 10 A04","CWE-840","CWE-602"]'::jsonb,
  'Never trust prices, totals or discounts sent by the browser: read prices from the server''s own data, check quantity limits, and apply discounts only from server-side rules or valid coupons.'
where not exists (select 1 from security_scenarios where id='BIZ-001' and project_id is null);

insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
select 'BIZ-002',
  1,
  'The same payment or action cannot be done twice (duplicate / replay)',
  'BUSINESS_LOGIC_ABUSE',
  array['WEB','API']::text[],
  'A04 Insecure Design',
  'CWE-837: Improper Enforcement of a Single, Unique Action',
  'ACTIVE_CHANGES_DATA',
  '["The environment is set to Active and allows tests that change or delete data","A test user of the chosen role","One line per request: METHOD /path {json body}, e.g. POST /api/payments {\"orderId\":42,\"amount\":25}"]'::jsonb,
  '["The chosen role (Log in as)"]'::jsonb,
  '["A payment, booking or confirm request that works once for the test user"]'::jsonb,
  '["Log in as the test user","Send the request, then send exactly the same request again (same body, same Idempotency-Key header)","Compare: was it done twice (two records), refused, or was the first record returned again?"]'::jsonb,
  'The repeat is refused (e.g. 409 already paid) or returns the same record: nothing is done twice.',
  '["Vulnerable: both requests accepted with two different records (or no record id)","Secure: the repeat is refused, or the same record comes back","Inconclusive: the first request does not work"]'::jsonb,
  '["Request line, both HTTP statuses, both record ids"]'::jsonb,
  'Creates up to two test records per line. Add a cleanup: line to delete them, or remove them from the test environment.',
  '["OWASP WSTG-BUSL-05 Test Number of Times a Function Can Be Used Limits","OWASP WSTG-BUSL-04","CWE-837","CWE-294"]'::jsonb,
  'Make payments and other one-time actions idempotent: accept an Idempotency-Key, refuse a second payment for the same order, and mark used tokens / approvals as used.'
where not exists (select 1 from security_scenarios where id='BIZ-002' and project_id is null);

insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
select 'BIZ-003',
  1,
  'Workflow steps cannot be skipped or done by the wrong person (approval)',
  'BUSINESS_LOGIC_ABUSE',
  array['WEB','API']::text[],
  'A01 Broken Access Control',
  'CWE-841: Improper Enforcement of Behavioral Workflow',
  'ACTIVE_CHANGES_DATA',
  '["The environment is set to Active and allows tests that change or delete data","A test user of the chosen role (e.g. the employee who makes the request)","A create: line that makes the record, then the steps this user must NOT be allowed to do, with {id} for the new record"]'::jsonb,
  '["The chosen role (Log in as)"]'::jsonb,
  '["e.g. create: POST /api/expenses {\"amount\":50}, then POST /api/expenses/{id}/approve, POST /api/expenses/{id}/pay, PATCH /api/expenses/{id} {\"status\":\"APPROVED\"}"]'::jsonb,
  '["Log in as the test user","Run the create: line and read the new record id","Run each following step on that record as the SAME user (approve own request, pay before approval, set the status directly)","Each step must be refused"]'::jsonb,
  'The user cannot approve their own request, cannot skip a mandatory step and cannot set a protected status directly.',
  '["Vulnerable: a step is accepted (2xx) for this user / at this stage","Secure: refused (401, 403, 409, 422 or another 4xx)","Inconclusive: the create: step fails, or the step is not found"]'::jsonb,
  '["Each step line, the record id, HTTP status, the new status in the answer"]'::jsonb,
  'Creates a test record per create: line. Add a cleanup: line to delete them, or remove them from the test environment.',
  '["OWASP WSTG-BUSL-06 Testing for the Circumvention of Work Flows","OWASP WSTG-ATHZ-02","OWASP Top 10 A01, A04","CWE-841","CWE-285"]'::jsonb,
  'Check the workflow on the server for every step: who may do it (not the requester for approvals), and that the record is in the right state (e.g. pay only APPROVED). Never let clients set status fields directly.'
where not exists (select 1 from security_scenarios where id='BIZ-003' and project_id is null);

insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
select 'BIZ-004',
  1,
  'A user cannot change another user''s or tenant''s record',
  'BUSINESS_LOGIC_ABUSE',
  array['WEB','API']::text[],
  'A01 Broken Access Control',
  'CWE-639: Authorization Bypass Through User-Controlled Key',
  'ACTIVE_CHANGES_DATA',
  '["The environment is set to Active and allows tests that change or delete data","A test user of the chosen role","One line per record that belongs to ANOTHER user or tenant: PATCH|PUT /path/<id> {json body}, e.g. PATCH /api/addresses/1 {\"city\":\"TestNexus\"}"]'::jsonb,
  '["The chosen role (Log in as)","A record owned by another user or tenant"]'::jsonb,
  '["The id of a record of another user / tenant in the test environment"]'::jsonb,
  '["Log in as the test user","Read the record (GET), send the change, read it again","If the change was saved, put the old values back"]'::jsonb,
  'The change is refused (403 / 404) and the record stays the same.',
  '["Vulnerable: the change is saved (seen when reading again), or accepted although the user cannot even read the record","Secure: refused, or nothing saved","Inconclusive: the record is not found"]'::jsonb,
  '["Request line, HTTP statuses, the changed field names"]'::jsonb,
  'Old values are written back automatically when the record can be read.',
  '["OWASP WSTG-ATHZ-04 Testing for Insecure Direct Object References","OWASP API Security API1:2023","CWE-639"]'::jsonb,
  'On every change, check on the server that the record belongs to the logged-in user (or their tenant); never trust the id in the address alone.'
where not exists (select 1 from security_scenarios where id='BIZ-004' and project_id is null);
