-- Injection, XSS, CSRF library scenarios (requirement 3.4 / 3.7, milestone M6). All read-only: harmless test values in normal
-- GET requests (or only reading forms), and a finding only with real proof — never a plain 200, a generic error or
-- reflected text alone (requirement 3.4: "use stronger confirmation evidence before marking a finding as verified").
insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
select 'XSS-001',1,'Text in the address cannot run as a script (reflected XSS)','XSS',array['WEB'],
  'A03 Injection','CWE-79: Improper Neutralization of Input During Web Page Generation','ACTIVE_READ_ONLY',
  '["The environment is set to Active with recorded permission","Page addresses with a ?parameter that is shown on the page, e.g. /search?q=test","Optional: the role to log in as"]'::jsonb,
  '["Optional: one test user of the chosen role"]'::jsonb,
  '["Page addresses with ?parameters, e.g. /search?q=test"]'::jsonb,
  '["For each ?parameter, open the page in a real browser with a harmless test script as the value","Check whether the test script really ran (it only sets a flag in the page)"]'::jsonb,
  'The test script never runs: the page shows the text escaped (or not at all).',
  '["Vulnerable: the test script really ran in the browser (strong proof)","Secure: the text is shown escaped, or not shown, and no script ran","Inconclusive: the address has no ?parameter"]'::jsonb,
  '["Address, parameter name, whether the script ran"]'::jsonb,
  'None: only pages are opened; the test script only sets a flag in that browser tab.',
  '["OWASP WSTG-INPV-01 Testing for Reflected Cross Site Scripting","OWASP Top 10 A03 Injection","CWE-79"]'::jsonb,
  'Escape every value before putting it into HTML (use the template engine''s automatic escaping) and add a Content-Security-Policy that blocks inline scripts.'
where not exists (select 1 from security_scenarios where id='XSS-001' and project_id is null);

insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
select 'SQLI-001',1,'Text in the address is not run as SQL (SQL injection)','SQL_COMMAND_INJECTION',array['WEB','API'],
  'A03 Injection','CWE-89: Improper Neutralization of Special Elements used in an SQL Command','ACTIVE_READ_ONLY',
  '["The environment is set to Active with recorded permission","Addresses with a ?parameter used to search or filter data, e.g. /api/products?category=books"]'::jsonb,
  '["None"]'::jsonb,
  '["Addresses with a ?parameter and a normal value that returns data"]'::jsonb,
  '["Call the address twice with the normal value (the answer must be stable)","Add a TRUE condition and a FALSE condition to the value (read-only GET)","Repeat both once more to confirm"]'::jsonb,
  'The TRUE and FALSE conditions are treated as plain text, not as SQL.',
  '["Vulnerable: TRUE keeps the normal answer and FALSE changes it, twice in a row (boolean proof)","Secure: the conditions do not behave like SQL","Inconclusive: no ?parameter, an unstable answer, or only a SQL error message (reported, but not proof)"]'::jsonb,
  '["Address, parameter name, status and size of the normal / TRUE / FALSE answers"]'::jsonb,
  'None: read-only GET requests; the conditions only compare constants and change nothing.',
  '["OWASP WSTG-INPV-05 Testing for SQL Injection","OWASP Top 10 A03 Injection","CWE-89"]'::jsonb,
  'Use parameterised queries (prepared statements) or the ORM for every query; never build SQL by pasting text in. Hide database error messages from users.'
where not exists (select 1 from security_scenarios where id='SQLI-001' and project_id is null);

insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
select 'REDIR-001',1,'The site does not send visitors to any outside address (open redirect)','INPUT_VALIDATION',array['WEB'],
  'A01 Broken Access Control','CWE-601: URL Redirection to Untrusted Site','ACTIVE_READ_ONLY',
  '["The environment is set to Active with recorded permission","Addresses with a redirect ?parameter, e.g. /go?to=/home, /login?next=/account"]'::jsonb,
  '["None"]'::jsonb,
  '["Redirect addresses with their ?parameter"]'::jsonb,
  '["Set each ?parameter to an outside test address that cannot exist (testnexus-redirect-check.invalid)","Call it once (read-only GET, redirects not followed) and read where the site sends the visitor"]'::jsonb,
  'The site only redirects inside itself; the outside test address is never used.',
  '["Vulnerable: a redirect (3xx) to the outside test address","Secure: no redirect to the outside address","Inconclusive: the address has no ?parameter"]'::jsonb,
  '["Address, parameter name, status, redirect target"]'::jsonb,
  'None: read-only requests to a test address that cannot exist.',
  '["OWASP WSTG-CLNT-04 Testing for Client-side URL Redirect","CWE-601"]'::jsonb,
  'Allow only relative paths inside the site (or an allow-list of addresses) for redirect parameters.'
where not exists (select 1 from security_scenarios where id='REDIR-001' and project_id is null);

insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
select 'PATH-001',1,'A file name cannot reach other files on the server (path traversal)','INPUT_VALIDATION',array['WEB','API'],
  'A01 Broken Access Control','CWE-22: Improper Limitation of a Pathname to a Restricted Directory','ACTIVE_READ_ONLY',
  '["The environment is set to Active with recorded permission","Addresses with a file ?parameter, e.g. /download?file=terms.txt"]'::jsonb,
  '["None"]'::jsonb,
  '["Download / file addresses with their ?parameter"]'::jsonb,
  '["Set each ?parameter to ../ paths of a harmless, world-readable system file (/etc/passwd or win.ini)","Call it once (read-only GET) and look for the known first lines of that file"]'::jsonb,
  'The "../" path is refused; no system file is returned.',
  '["Vulnerable: the answer contains the known lines of the system file","Secure: no system file content","Inconclusive: the address has no ?parameter"]'::jsonb,
  '["Address, parameter name, status, which system file was seen (never its content)"]'::jsonb,
  'None: read-only requests; nothing is written.',
  '["OWASP WSTG-ATHZ-01 Testing Directory Traversal File Include","CWE-22"]'::jsonb,
  'Never build file paths from user text: map ids to files on the server, or allow only plain file names and check the final path stays inside the allowed folder.'
where not exists (select 1 from security_scenarios where id='PATH-001' and project_id is null);

insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
select 'CSRF-001',1,'Forms that change data are protected against CSRF','CSRF',array['WEB'],
  'A01 Broken Access Control','CWE-352: Cross-Site Request Forgery','ACTIVE_READ_ONLY',
  '["The environment is set to Active with recorded permission","Pages with forms that change data (method POST)","Optional: the role to log in as (most such forms need a login)"]'::jsonb,
  '["Optional: one test user of the chosen role"]'::jsonb,
  '["Pages with forms that change data, e.g. /account"]'::jsonb,
  '["Log in if a role is chosen, open each page and read its POST forms (nothing is submitted)","Check each form for a CSRF token","Read the login cookies'' SameSite setting"]'::jsonb,
  'Every form that changes data has a CSRF token, or the login cookies are SameSite=Lax/Strict so other sites cannot use them.',
  '["Secure: every POST form has a CSRF token","Secure: no token, but every cookie is SameSite=Lax or Strict","Vulnerable: a POST form without a token AND a cookie without SameSite protection","Inconclusive: no POST form, or no cookies used (CSRF needs a cookie login)"]'::jsonb,
  '["Page, form actions without a token, cookie names without SameSite"]'::jsonb,
  'None: forms are only read, never submitted.',
  '["OWASP WSTG-SESS-05 Testing for Cross Site Request Forgery","CWE-352"]'::jsonb,
  'Add a CSRF token to every form that changes data (most frameworks have one built in) and set login cookies to SameSite=Lax or Strict.'
where not exists (select 1 from security_scenarios where id='CSRF-001' and project_id is null);
