-- M6 completion (requirement 3.4 / 3.6 / 3.7 / 3.10): command / template / NoSQL injection, SSRF, XXE, CORS, DOM and stored XSS,
-- CSRF token checked by the server, session fixation and session lifetime. Read-only unless marked ACTIVE_CHANGES_DATA
-- (those run only with "Allow tests that change or delete data"). LDAP injection is not covered (requirement: "where applicable").
insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
select 'CMDI-001',
  1,
  'Text in the address is not run as a system command (command injection)',
  'SQL_COMMAND_INJECTION',
  array['WEB','API']::text[],
  'A03 Injection',
  'CWE-78: Improper Neutralization of Special Elements used in an OS Command',
  'ACTIVE_READ_ONLY',
  '["The environment is set to Active with recorded permission","Addresses with a ?parameter, e.g. /ping?host=example.com"]'::jsonb,
  '["None"]'::jsonb,
  '["Addresses with a ?parameter"]'::jsonb,
  '["Add a harmless shell sum after a command separator (; | && $( ) to each ?parameter (read-only GET)","Look for the RESULT of the sum in the answer (the text only contains the sum, never the result)"]'::jsonb,
  'The added command is never run: its result never appears.',
  '["Vulnerable: the computed result comes back (strong proof)","Secure: no result","Inconclusive: no ?parameter"]'::jsonb,
  '["Address, parameter, the marker found"]'::jsonb,
  'None: the only command is an arithmetic echo; nothing is changed.',
  '["OWASP WSTG-INPV-12 Testing for Command Injection","OWASP Top 10 A03","CWE-78"]'::jsonb,
  'Never pass user text to a shell: use library calls with fixed arguments (no shell), and allow-list values such as host names.'
where not exists (select 1 from security_scenarios where id='CMDI-001' and project_id is null);

insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
select 'SSTI-001',
  1,
  'Text in the address is not run as template code (template injection)',
  'INPUT_VALIDATION',
  array['WEB']::text[],
  'A03 Injection',
  'CWE-1336: Improper Neutralization of Special Elements Used in a Template Engine',
  'ACTIVE_READ_ONLY',
  '["The environment is set to Active with recorded permission","Addresses with a ?parameter that is shown on the page"]'::jsonb,
  '["None"]'::jsonb,
  '["Addresses with a ?parameter"]'::jsonb,
  '["Put harmless template sums ({{a*b}}, ${a*b}, <%= a*b %>, #{a*b}) in each ?parameter (read-only GET)","Look for the RESULT of the sum in the answer"]'::jsonb,
  'Template code is shown as text, never run.',
  '["Vulnerable: the computed result comes back","Secure: the text is shown as is","Inconclusive: no ?parameter"]'::jsonb,
  '["Address, parameter"]'::jsonb,
  'None: read-only requests.',
  '["OWASP WSTG-INPV-18 Testing for Server-side Template Injection","CWE-1336"]'::jsonb,
  'Never build templates from user text: pass values into a fixed template as data, with automatic escaping.'
where not exists (select 1 from security_scenarios where id='SSTI-001' and project_id is null);

insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
select 'NOSQL-001',
  1,
  'Query operators in the address cannot change a NoSQL query (NoSQL injection)',
  'SQL_COMMAND_INJECTION',
  array['API']::text[],
  'A03 Injection',
  'CWE-943: Improper Neutralization of Special Elements in Data Query Logic',
  'ACTIVE_READ_ONLY',
  '["The environment is set to Active with recorded permission","API addresses with a ?parameter used to look up data, e.g. /api/users?username=ali"]'::jsonb,
  '["None"]'::jsonb,
  '["Lookup addresses with a ?parameter"]'::jsonb,
  '["Send name[$ne]=<made-up value> and name[$eq]=<made-up value> (read-only GET), twice","Compare the answers"]'::jsonb,
  'Operators are treated as plain text: both answers are the same (empty).',
  '["Vulnerable: $ne returns more data than $eq, twice in a row","Secure: no difference","Inconclusive: no ?parameter"]'::jsonb,
  '["Address, parameter, sizes of both answers"]'::jsonb,
  'None: read-only requests.',
  '["OWASP WSTG-INPV-05.6 Testing for NoSQL Injection","CWE-943"]'::jsonb,
  'Force lookup values to plain strings / numbers before building the query and reject objects in query parameters.'
where not exists (select 1 from security_scenarios where id='NOSQL-001' and project_id is null);

insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
select 'SSRF-001',
  1,
  'The server cannot be made to call internal addresses (SSRF)',
  'INPUT_VALIDATION',
  array['WEB','API']::text[],
  'A10 Server-Side Request Forgery',
  'CWE-918: Server-Side Request Forgery',
  'ACTIVE_READ_ONLY',
  '["The environment is set to Active with recorded permission","Addresses with a ?parameter holding a web address, e.g. /fetch?url=https://example.com/"]'::jsonb,
  '["None"]'::jsonb,
  '["Addresses with an address ?parameter"]'::jsonb,
  '["Set the parameter to internal-only addresses (cloud metadata 169.254.169.254, localhost) once each (read-only GET)","Look for internal-only content in the answer"]'::jsonb,
  'Internal addresses are refused; nothing internal comes back.',
  '["Vulnerable: internal-only content (e.g. cloud metadata) comes back","Secure: no internal content","Inconclusive: no ?parameter"]'::jsonb,
  '["Address, parameter, which internal address answered"]'::jsonb,
  'None: read-only requests. A blind SSRF (no visible answer) needs an outside callback server and is not covered.',
  '["OWASP Top 10 A10","OWASP WSTG-INPV-19 Testing for SSRF","CWE-918"]'::jsonb,
  'Allow-list the addresses the server may fetch; block internal ranges (127.0.0.0/8, 10/8, 169.254/16, 192.168/16) after resolving the name.'
where not exists (select 1 from security_scenarios where id='SSRF-001' and project_id is null);

insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
select 'XXE-001',
  1,
  'XML uploads cannot read server files (XXE)',
  'INPUT_VALIDATION',
  array['API']::text[],
  'A05 Security Misconfiguration',
  'CWE-611: Improper Restriction of XML External Entity Reference',
  'ACTIVE_CHANGES_DATA',
  '["The environment is set to Active with recorded permission AND \"Allow tests that change or delete data\" is on","API addresses that accept XML (POST)"]'::jsonb,
  '["None"]'::jsonb,
  '["XML API addresses, e.g. /api/import"]'::jsonb,
  '["POST a small XML record with an external entity pointing to /etc/passwd (and win.ini) once each","Look for the known first lines of that file in the answer"]'::jsonb,
  'External entities are not expanded; no file content comes back.',
  '["Vulnerable: the system file content comes back","Secure: no file content"]'::jsonb,
  '["Address, which file was seen (never its content)"]'::jsonb,
  'If the site is vulnerable, one small test record may be imported: remove it.',
  '["OWASP WSTG-INPV-07 Testing for XML Injection","CWE-611"]'::jsonb,
  'Disable DTDs and external entities in the XML parser (or use JSON).'
where not exists (select 1 from security_scenarios where id='XXE-001' and project_id is null);

insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
select 'CORS-001',
  1,
  'Other websites cannot read data with the user''s login (CORS)',
  'API_SECURITY',
  array['WEB','API']::text[],
  'A05 Security Misconfiguration',
  'CWE-942: Permissive Cross-domain Policy with Untrusted Domains',
  'ACTIVE_READ_ONLY',
  '["The environment is set to Active with recorded permission","API addresses that return user data"]'::jsonb,
  '["None"]'::jsonb,
  '["API addresses"]'::jsonb,
  '["Call each address with an outside Origin (testnexus-cors-check.invalid): a normal GET and a preflight (OPTIONS)","Read the Access-Control-Allow-Origin and -Credentials answers"]'::jsonb,
  'The outside origin is not allowed (or only without credentials for public data).',
  '["Vulnerable: the outside origin is echoed back WITH credentials allowed","Inconclusive: allowed without credentials (fine for public data)","Secure: not allowed"]'::jsonb,
  '["Address, CORS answer headers"]'::jsonb,
  'None: read-only requests.',
  '["OWASP WSTG-CLNT-07 Testing Cross Origin Resource Sharing","CWE-942"]'::jsonb,
  'Allow only a fixed list of trusted origins; never echo the request Origin when credentials are allowed.'
where not exists (select 1 from security_scenarios where id='CORS-001' and project_id is null);

insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
select 'XSS-002',
  1,
  'Text after # in the address cannot run as a script (DOM XSS)',
  'XSS',
  array['WEB']::text[],
  'A03 Injection',
  'CWE-79: Improper Neutralization of Input During Web Page Generation',
  'ACTIVE_READ_ONLY',
  '["The environment is set to Active with recorded permission","Pages whose JavaScript reads the address (e.g. after #)","Optional: the role to log in as"]'::jsonb,
  '["Optional: one test user"]'::jsonb,
  '["Page addresses"]'::jsonb,
  '["Open each page in a real browser with a harmless test script after #","Check whether the script really ran"]'::jsonb,
  'The script never runs.',
  '["Vulnerable: the test script ran","Secure: it did not run"]'::jsonb,
  '["Address, whether the script ran"]'::jsonb,
  'None: pages are only opened.',
  '["OWASP WSTG-CLNT-01 Testing for DOM-Based XSS","CWE-79"]'::jsonb,
  'In page scripts, put text into the page with textContent (not innerHTML) and never pass address parts to eval or document.write.'
where not exists (select 1 from security_scenarios where id='XSS-002' and project_id is null);

insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
select 'XSS-003',
  1,
  'Saved text cannot run as a script for other visitors (stored XSS)',
  'XSS',
  array['WEB']::text[],
  'A03 Injection',
  'CWE-79: Improper Neutralization of Input During Web Page Generation',
  'ACTIVE_CHANGES_DATA',
  '["The environment is set to Active with recorded permission AND \"Allow tests that change or delete data\" is on","Pages with a form that saves text and shows it again (comments, messages, profile)","Optional: the role to log in as"]'::jsonb,
  '["Optional: one test user"]'::jsonb,
  '["Form pages, e.g. /guestbook"]'::jsonb,
  '["Fill the form on the page with a harmless test script and send it","Open the page again in a real browser and check whether the script runs"]'::jsonb,
  'The saved text is shown escaped; the script never runs.',
  '["Vulnerable: the saved script ran","Secure: shown escaped","Inconclusive: no form, or the text is shown elsewhere"]'::jsonb,
  '["Page, whether the script ran"]'::jsonb,
  'One test message (starting with <img … tnx…) is saved: remove it afterwards.',
  '["OWASP WSTG-INPV-02 Testing for Stored Cross Site Scripting","CWE-79"]'::jsonb,
  'Escape every saved value when showing it (template auto-escaping) and add a Content-Security-Policy.'
where not exists (select 1 from security_scenarios where id='XSS-003' and project_id is null);

insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
select 'CSRF-002',
  1,
  'The CSRF token is really checked by the server',
  'CSRF',
  array['WEB']::text[],
  'A01 Broken Access Control',
  'CWE-352: Cross-Site Request Forgery',
  'ACTIVE_CHANGES_DATA',
  '["The environment is set to Active with recorded permission AND \"Allow tests that change or delete data\" is on","Pages with a form that carries a CSRF token","Usually: the role to log in as"]'::jsonb,
  '["One test user (the form is usually behind a login)"]'::jsonb,
  '["Form pages, e.g. /account"]'::jsonb,
  '["Send the form on the page once with a WRONG token and once WITHOUT the token","Record the answers"]'::jsonb,
  'Both are refused (e.g. 403).',
  '["Vulnerable: accepted with a wrong or missing token","Secure: both refused","Inconclusive: the page has no form with a token"]'::jsonb,
  '["Page, form action, status for wrong / missing token"]'::jsonb,
  'If the site is vulnerable, the change made by the form (e.g. an email address set to tnx@example.com) may be saved: undo it.',
  '["OWASP WSTG-SESS-05","CWE-352"]'::jsonb,
  'Compare the submitted token with the one stored for the session on every change request and refuse when it is wrong or missing.'
where not exists (select 1 from security_scenarios where id='CSRF-002' and project_id is null);

insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
select 'SESS-002',
  1,
  'A new session is started at login (no session fixation)',
  'SESSION_MANAGEMENT',
  array['WEB']::text[],
  'A07 Identification and Authentication Failures',
  'CWE-384: Session Fixation',
  'ACTIVE_READ_ONLY',
  '["The environment is set to Active with recorded permission","A test user of the chosen role"]'::jsonb,
  '["One test user"]'::jsonb,
  '["None needed (the login page is used)"]'::jsonb,
  '["Open the login page and note its session cookie","Log in as the test user","Compare the session cookie before and after"]'::jsonb,
  'The session cookie changes at login.',
  '["Secure: a new session cookie after login","Vulnerable: the same cookie as before the login","Inconclusive: no session cookie before the login"]'::jsonb,
  '["Cookie names (never values)"]'::jsonb,
  'None: the test user only logs in.',
  '["OWASP WSTG-SESS-03 Testing for Session Fixation","CWE-384"]'::jsonb,
  'Create a new session id at every login (and logout) and drop the old one.'
where not exists (select 1 from security_scenarios where id='SESS-002' and project_id is null);

insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
select 'SESS-003',
  1,
  'Login cookies do not live for months',
  'SESSION_MANAGEMENT',
  array['WEB']::text[],
  'A07 Identification and Authentication Failures',
  'CWE-613: Insufficient Session Expiration',
  'ACTIVE_READ_ONLY',
  '["The environment is set to Active with recorded permission","A test user of the chosen role"]'::jsonb,
  '["One test user"]'::jsonb,
  '["None needed"]'::jsonb,
  '["Log in as the test user","Read the expiry date of the login cookies"]'::jsonb,
  'Login cookies end with the browser session or within 30 days.',
  '["Secure: no login cookie lives more than 30 days","Vulnerable: a login cookie lives longer","Inconclusive: no cookies (token apps)"]'::jsonb,
  '["Cookie names and lifetime in days"]'::jsonb,
  'None.',
  '["OWASP WSTG-SESS-07 Testing Session Timeout","CWE-613"]'::jsonb,
  'Keep login sessions short (with an idle timeout on the server) and use "remember me" only with a separate, revocable token.'
where not exists (select 1 from security_scenarios where id='SESS-003' and project_id is null);

-- UPLOAD-001 now also tries a ../ file name and an 11 MB file, and opens accepted files without a login.
update security_scenarios set steps='["Upload harmless test files once each: an HTML page, a .php-named text file, text named .jpg, a file name with ../ and an 11 MB file (no code, no malware)","If one is accepted and the answer gives its address, open it (with and without a login) and read its content type"]'::jsonb
where project_id is null and id='UPLOAD-001';
