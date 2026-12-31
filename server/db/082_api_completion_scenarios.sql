-- Completes M5 API security (requirement 3.8): expired tokens, request body validation, paging abuse, parameter tampering and
-- response schema validation. Test users may also hold an encrypted API token (Environments → test users), which every
-- browser-based security test sends as Authorization: Bearer (requirement 3.8 "authentication configurations").
insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
select 'TOKEN-001',1,'APIs refuse an expired login token','API_SECURITY',array['API'],
  'A07 Identification and Authentication Failures','CWE-613: Insufficient Session Expiration','ACTIVE_READ_ONLY',
  '["The environment is set to Active with recorded permission","A test user whose saved API token is EXPIRED (Environments → test users → API token)","API addresses that need a login"]'::jsonb,
  '["One test user holding an expired API token"]'::jsonb,
  '["API addresses that need a login, e.g. /api/orders"]'::jsonb,
  '["Read the saved token''s expiry date (for a JWT) and stop if it is not expired yet","Call each API address once with the expired token (read-only GET)"]'::jsonb,
  'Every API refuses the expired token with 401 or 403 and returns no data.',
  '["Secure: 401 / 403 or a redirect","Vulnerable: data is returned for the expired token","Inconclusive: 404, an empty answer, or the saved token is not expired"]'::jsonb,
  '["Address, status, size; the token itself is never shown"]'::jsonb,
  'None: read-only requests.',
  '["OWASP WSTG-SESS-07 Testing Session Timeout","OWASP API Security Top 10 API2 Broken Authentication","CWE-613"]'::jsonb,
  'Check the token''s expiry (exp) on the SERVER for every request and refuse expired tokens with 401.'
where not exists (select 1 from security_scenarios where id='TOKEN-001' and project_id is null);

insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
select 'VALID-001',1,'Invalid request bodies are refused cleanly (request validation)','INPUT_VALIDATION',array['API'],
  'A04 Insecure Design','CWE-20: Improper Input Validation','ACTIVE_CHANGES_DATA',
  '["The environment is set to Active with recorded permission AND \"Allow tests that change or delete data\" is on","API addresses that create or update data, written as POST /api/orders (PUT / PATCH also allowed)","Optional: the role to log in as"]'::jsonb,
  '["Optional: one test user of the chosen role"]'::jsonb,
  '["Lines like POST /api/orders or PUT /api/profile"]'::jsonb,
  '["Send four invalid bodies once each: broken JSON, an empty record, wrongly typed fields, a 100 000-character text","Record the status of each"]'::jsonb,
  'Every invalid body gets a clear 4xx answer (400 / 413 / 422); nothing crashes and nothing is saved.',
  '["Secure: all four get 4xx","Vulnerable: a 5xx crash, or broken / empty input is accepted (2xx)","Inconclusive: wrongly typed or long input is accepted (may be allowed by the app)"]'::jsonb,
  '["Address, method, status per invalid body"]'::jsonb,
  'If the site is vulnerable, an empty test record may be created: remove it afterwards.',
  '["OWASP API Security Top 10 API8 Security Misconfiguration","OWASP Input Validation Cheat Sheet","CWE-20"]'::jsonb,
  'Validate every request body on the SERVER against a schema (required fields, types, lengths) and answer 400 / 422 with a clear message; never let invalid input reach the database or crash the handler.'
where not exists (select 1 from security_scenarios where id='VALID-001' and project_id is null);

insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
select 'PAGE-001',1,'Lists cannot be pulled out all at once (paging abuse)','API_SECURITY',array['API'],
  'A04 Insecure Design','CWE-770: Allocation of Resources Without Limits or Throttling','ACTIVE_READ_ONLY',
  '["The environment is set to Active with recorded permission","List API addresses with their page-size parameter, e.g. /api/customers?limit=10","Optional: the role to log in as"]'::jsonb,
  '["Optional: one test user of the chosen role"]'::jsonb,
  '["List addresses, e.g. /api/customers?limit=10"]'::jsonb,
  '["Ask once for page size 10000 and once for -1 (read-only GET)","Count the records in the answer"]'::jsonb,
  'The page size is capped (or refused) and invalid values get a 4xx; nothing crashes.',
  '["Secure: the answer is capped or refused","Vulnerable: more than 1000 records in one answer, or a 5xx crash","Inconclusive: the answer is not a JSON list"]'::jsonb,
  '["Address, page-size parameter, status, number of records"]'::jsonb,
  'None: read-only requests.',
  '["OWASP API Security Top 10 API4 Unrestricted Resource Consumption","CWE-770"]'::jsonb,
  'Cap the page size on the SERVER (e.g. at most 100), validate paging values and answer 400 for invalid ones.'
where not exists (select 1 from security_scenarios where id='PAGE-001' and project_id is null);

insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
select 'PARAM-001',1,'Hidden parameters cannot unlock more data (parameter tampering)','INPUT_VALIDATION',array['WEB','API'],
  'A01 Broken Access Control','CWE-472: External Control of Assumed-Immutable Web Parameter','ACTIVE_READ_ONLY',
  '["The environment is set to Active with recorded permission","API addresses that return JSON","Optional: the role to log in as"]'::jsonb,
  '["Optional: one test user of the chosen role"]'::jsonb,
  '["JSON API addresses, e.g. /api/catalog"]'::jsonb,
  '["Read the normal answer","Add one hidden switch at a time: debug=true, admin=true, isAdmin=true, role=admin, internal=true, test=true (read-only GET)","Compare the fields and size of each answer"]'::jsonb,
  'No hidden switch changes the answer.',
  '["Secure: the answers stay the same","Vulnerable: a switch adds new fields or much more data","Inconclusive: the address itself does not answer 200"]'::jsonb,
  '["Address, the switch, the new field NAMES"]'::jsonb,
  'None: read-only requests.',
  '["OWASP WSTG-INPV-04 Testing for HTTP Parameter Pollution","CWE-472"]'::jsonb,
  'Never let request parameters switch on debug output or higher rights; decide those on the SERVER from the logged-in user and the server configuration.'
where not exists (select 1 from security_scenarios where id='PARAM-001' and project_id is null);

insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
select 'SCHEMA-001',1,'API answers match the published API description (OpenAPI)','API_SECURITY',array['API'],
  'A04 Insecure Design','CWE-1173: Improper Use of Validation Framework','ACTIVE_READ_ONLY',
  '["The environment is set to Active with recorded permission","The client''s OpenAPI (JSON) file, added as a line schema:/openapi.json","API addresses described in it","Optional: the role to log in as"]'::jsonb,
  '["Optional: one test user of the chosen role"]'::jsonb,
  '["schema:/openapi.json and the API addresses to check"]'::jsonb,
  '["Read the OpenAPI file","Call each API address once (read-only GET)","Check the answer against the response schema: types, required fields, allowed values, extra fields"]'::jsonb,
  'Every answer matches its schema; no undocumented (extra) fields.',
  '["Secure: the answer matches the schema","Vulnerable: wrong types, missing required fields or extra fields not in the schema","Inconclusive: the address or its JSON schema is not in the OpenAPI file"]'::jsonb,
  '["Address, status, the first schema differences (field paths only)"]'::jsonb,
  'None: read-only requests.',
  '["OWASP API Security Top 10 API3 / API9","OpenAPI Specification 3"]'::jsonb,
  'Validate responses against the OpenAPI schema in automated tests and return only documented fields (map records to response objects).'
where not exists (select 1 from security_scenarios where id='SCHEMA-001' and project_id is null);

-- Same words as the environment form's switch ("Allow tests that change or delete data") in the scenarios of 081.
update security_scenarios set preconditions=replace(preconditions::text,'"Allow tests that change data"','"Allow tests that change or delete data"')::jsonb
where project_id is null and id in ('METHOD-001','MASS-001','UPLOAD-001','RATE-001');
