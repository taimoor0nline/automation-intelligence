-- Two more read-only library scenarios (requirement sections 3.5 / 3.8 / 4): one request per address, nothing is changed.
insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
values ('AUTH-002',1,'APIs refuse an invalid login token','API_SECURITY',array['API'],
  'A07 Identification and Authentication Failures','CWE-287: Improper Authentication','ACTIVE_READ_ONLY',
  '["The environment is set to Active with recorded permission","The list of API addresses that need a login (read-only GET addresses)"]'::jsonb,
  '["None: the test sends a made-up token that belongs to nobody"]'::jsonb,
  '["API addresses that need a login, e.g. /api/orders, /api/profile"]'::jsonb,
  '["Call each address once with Authorization: Bearer <made-up token> (read-only GET)","Record the status, content type and size of the answer"]'::jsonb,
  'Every listed API refuses the invalid token with 401 or 403 and returns no data.',
  '["Secure: status 401 or 403","Secure: redirect (3xx) to a login","Vulnerable: status 200 with data for the invalid token","Inconclusive: not found (404) or another status"]'::jsonb,
  '["Address, HTTP status, content type, size"]'::jsonb,
  'None: read-only requests, nothing is changed.',
  '["OWASP API Security Top 10 API2 Broken Authentication","OWASP WSTG-ATHN","OWASP ASVS V3 Session Management","CWE-287"]'::jsonb,
  'Validate every token on the server (signature, expiry, issuer) for each API call, and answer 401 when it is missing, wrong or expired.')
on conflict (id, version) do nothing;

insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
values ('TLS-001',1,'Plain HTTP is redirected to HTTPS','TLS_TRANSPORT',array['WEB'],
  'A02 Cryptographic Failures','CWE-319: Cleartext Transmission of Sensitive Information','ACTIVE_READ_ONLY',
  '["The environment is set to Active with recorded permission","The environment address uses https://"]'::jsonb,
  '["None"]'::jsonb,
  '["None: the environment address is used"]'::jsonb,
  '["Open the http:// version of the environment address once (redirects not followed)","Record the status and the redirect target"]'::jsonb,
  'The plain http:// address redirects (301 / 302 / 307 / 308) to the https:// address, so nothing is sent unencrypted.',
  '["Secure: redirect to an https:// address","Vulnerable: the page is served over plain http:// (200)","Inconclusive: the site has no https:// address or does not answer on http://"]'::jsonb,
  '["Address, HTTP status, redirect target"]'::jsonb,
  'None: one read-only request.',
  '["OWASP WSTG-CRYP-03 Testing for Sensitive Information Sent via Unencrypted Channels","OWASP ASVS V9 Communication","CWE-319"]'::jsonb,
  'Redirect every plain http:// request to https:// (301 or 308) and send Strict-Transport-Security so browsers keep using HTTPS.')
on conflict (id, version) do nothing;
