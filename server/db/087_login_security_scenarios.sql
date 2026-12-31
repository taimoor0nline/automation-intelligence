-- Login security (requirement 3.2): account lockout, password reset, password policy and MFA. Each logs in with the role's
-- saved test user ({user} / {password} in the request lines; never written in a test). Lockout, reset and policy can
-- change data (lock the test user, send reset mails, create accounts), so they need "Allow tests that change or
-- delete data". MFA only reads.
insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
select 'AUTH-003', 1, 'Password guessing is limited (account lockout)', 'AUTHENTICATION', array['WEB','API']::text[], 'A07 Identification and Authentication Failures', 'CWE-307: Improper Restriction of Excessive Authentication Attempts', 'ACTIVE_CHANGES_DATA',
  '["The environment is set to Active and allows tests that change or delete data","A test user of the chosen role","The login request, e.g. POST /api/login {\"username\":\"{user}\",\"password\":\"{password}\"}"]'::jsonb,
  '["The chosen role (Log in as)"]'::jsonb, '["The test user only (never a real user)"]'::jsonb,
  '["Send the login request with 6 wrong passwords for the TEST user (stops at the first lock)","Then send the right password","Locked, refused or clearly slowed down = secure"]'::jsonb,
  'After a few wrong passwords the account is locked or the attempts are slowed down.',
  '["Vulnerable: 6 wrong passwords answered normally and the right password still logs in at once","Secure: locked (423 / 429 / lock message) or answers become slower","Inconclusive: the right password does not work"]'::jsonb,
  '["HTTP status of each attempt, the lock message, answer times"]'::jsonb,
  'The test user may stay locked for a while: unlock it or wait before the next run.',
  '["OWASP WSTG-ATHN-03 Testing for Weak Lock Out Mechanism","OWASP Top 10 A07","CWE-307"]'::jsonb,
  'Lock or slow down an account after a few failed logins (for a limited time), and log the attempts.'
where not exists (select 1 from security_scenarios where id='AUTH-003' and project_id is null);

insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
select 'AUTH-004', 1, 'Password reset does not reveal accounts and old links stop working', 'AUTHENTICATION', array['WEB','API']::text[], 'A07 Identification and Authentication Failures', 'CWE-640: Weak Password Recovery Mechanism for Forgotten Password', 'ACTIVE_CHANGES_DATA',
  '["The environment is set to Active and allows tests that change or delete data (a reset mail may be sent to the test user)","The reset request, e.g. POST /api/forgot-password {\"username\":\"{user}\"}","Optional: token: GET /reset-password?token=<an old or used link>"]'::jsonb,
  '["The chosen role (Log in as)"]'::jsonb, '["The test user; optionally an old reset link"]'::jsonb,
  '["Ask for a reset for the test user and for an unknown name","Compare the two answers","Open the old reset link (token: line)"]'::jsonb,
  'The same answer for real and unknown accounts; used or expired reset links are refused.',
  '["Vulnerable: the answers differ (account discovery) or the old link still opens","Secure: same answer; old link refused"]'::jsonb,
  '["Both answers (status and message, names hidden), the old link status"]'::jsonb,
  'A reset mail may be sent to the test user.',
  '["OWASP WSTG-ATHN-09 Testing for Weak Password Change or Reset Functionalities","OWASP WSTG-IDNT-04","CWE-640","CWE-204"]'::jsonb,
  'Give the same answer whether the account exists or not; make reset links single-use and short-lived (e.g. 30 minutes).'
where not exists (select 1 from security_scenarios where id='AUTH-004' and project_id is null);

insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
select 'AUTH-005', 1, 'Weak passwords are refused (password policy)', 'AUTHENTICATION', array['WEB','API']::text[], 'A07 Identification and Authentication Failures', 'CWE-521: Weak Password Requirements', 'ACTIVE_CHANGES_DATA',
  '["The environment is set to Active and allows tests that change or delete data","A sign-up or change-password request with {password} where the new password goes, e.g. POST /api/register {\"username\":\"tnx-{rand}\",\"password\":\"{password}\"}"]'::jsonb,
  '["The chosen role (Log in as)"]'::jsonb, '["Test accounts named tnx-… (sign-up) or the test user (change password)"]'::jsonb,
  '["Send the request with weak passwords: 123456, password, aaaaaaaa, abc12 and the user name","A change-password line ({current}) is put back to the real password after each accepted try"]'::jsonb,
  'Every weak password is refused.',
  '["Vulnerable: a weak password is accepted","Secure: every weak password gets a 4xx answer","Inconclusive: unclear answers"]'::jsonb,
  '["Each weak password (as a label) and its HTTP status"]'::jsonb,
  'Sign-up creates tnx-… test accounts: remove them from the test environment.',
  '["OWASP WSTG-ATHN-07 Testing for Weak Password Policy","OWASP ASVS V2.1","CWE-521"]'::jsonb,
  'Require at least 10-12 characters, refuse common and breached passwords and passwords that contain the user name.'
where not exists (select 1 from security_scenarios where id='AUTH-005' and project_id is null);

insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
select 'AUTH-006', 1, 'Pages need the verification code too (MFA cannot be skipped)', 'AUTHENTICATION', array['WEB','API']::text[], 'A07 Identification and Authentication Failures', 'CWE-308: Use of Single-factor Authentication', 'ACTIVE_READ_ONLY',
  '["The environment is set to Active","A test user with MFA switched on","login: the password step, e.g. login: POST /api/login-mfa {\"username\":\"{user}\",\"password\":\"{password}\"}","Then the protected pages, one per line"]'::jsonb,
  '["The chosen role (Log in as)"]'::jsonb, '["None"]'::jsonb,
  '["Do only the password step (no code)","Open each protected page"]'::jsonb,
  'Protected pages refuse access until the verification code is entered.',
  '["Vulnerable: a protected page opens after the password alone","Secure: refused or sent to the code page","Inconclusive: no code step after the password (no MFA)"]'::jsonb,
  '["The password-step answer, each page status"]'::jsonb,
  'None: read-only.',
  '["OWASP WSTG-ATHN-11 Testing Multi-Factor Authentication","OWASP ASVS V2.7","CWE-308"]'::jsonb,
  'Mark the session as fully logged in only after the code step, and check that mark on every protected page and API.'
where not exists (select 1 from security_scenarios where id='AUTH-006' and project_id is null);
