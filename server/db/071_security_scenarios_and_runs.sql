-- Security scenario library (requirement section 4) and active security test runs (requirement section 3), first part.
-- A scenario is a versioned, reusable security test "recipe" with every field section 4 of the requirements lists. project_id null =
-- TestNexus library (shared); a project id = that organisation's own scenario. A run executes one scenario against one
-- environment (only through the security execution controls of section 6); each checked target gets one result.
create table if not exists security_scenarios (
  id text not null,
  version integer not null default 1,
  project_id uuid references projects(id) on delete cascade,
  title text not null,
  category text not null,
  application_types text[] not null default array['WEB']::text[],
  owasp text,
  cwe text,
  safety text not null check (safety in ('PASSIVE','ACTIVE_READ_ONLY','ACTIVE_CHANGES_DATA','DESTRUCTIVE')),
  preconditions jsonb not null default '[]'::jsonb,
  identities jsonb not null default '[]'::jsonb,
  test_data jsonb not null default '[]'::jsonb,
  steps jsonb not null default '[]'::jsonb,
  expected text not null,
  assertions jsonb not null default '[]'::jsonb,
  evidence jsonb not null default '[]'::jsonb,
  cleanup text,
  refs jsonb not null default '[]'::jsonb,
  remediation text,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (id, version)
);

create table if not exists security_runs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  environment_id uuid references project_environments(id) on delete set null,
  environment_name text,
  run_number integer not null,
  scenario_id text not null,
  scenario_version integer not null,
  status text not null default 'RUNNING' check (status in ('RUNNING','COMPLETED','FAILED','BLOCKED')),
  targets jsonb not null default '[]'::jsonb,
  requests_used integer not null default 0,
  error text,
  started_by uuid references users(id) on delete set null,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (project_id, run_number)
);
create index if not exists security_runs_project_idx on security_runs(project_id, started_at desc);

create table if not exists security_results (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references security_runs(id) on delete cascade,
  target text not null,
  verdict text not null check (verdict in ('VULNERABLE','SECURE','INCONCLUSIVE','ERROR')),
  severity text check (severity in ('CRITICAL','HIGH','MEDIUM','LOW','INFO')),
  cwe text,
  owasp text,
  message text,
  evidence jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists security_results_run_idx on security_results(run_id);

-- First library scenario (requirement 3.2 "Protected resource access without authentication").
insert into security_scenarios(id,version,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation)
values ('AUTH-001',1,'Protected pages are refused without login','AUTHENTICATION',array['WEB','API'],
  'A01 Broken Access Control','CWE-306: Missing Authentication for Critical Function','ACTIVE_READ_ONLY',
  '["The environment is set to Active with recorded permission","The list of pages or API addresses that need a login"]'::jsonb,
  '["None: the test deliberately uses no login"]'::jsonb,
  '["Addresses of pages that need a login, e.g. /account, /feedback, /api/orders"]'::jsonb,
  '["Open each address without any login, cookie or token (read-only GET, redirects not followed)","Record the status, the redirect target, the page title, the size and whether a login form is shown"]'::jsonb,
  'Every listed address refuses access without login: 401 / 403, a redirect to the login page, or a login form instead of the content.',
  '["Secure: status 401 or 403","Secure: redirect (3xx) to another address","Secure: the answer is a login form (password field)","Vulnerable: status 200 with the real content (no login form) for an address that needs a login","Inconclusive: not found (404) or another status"]'::jsonb,
  '["Address, HTTP status, redirect target, content type, size, page title, login form present or not"]'::jsonb,
  'None: read-only requests, nothing is changed.',
  '["OWASP WSTG-ATHN-04 Testing for Bypassing Authentication Schema","OWASP Top 10 A01 Broken Access Control","OWASP ASVS V4 Access Control","CWE-306"]'::jsonb,
  'Check the login on the server for every protected page and API (e.g. an authentication middleware), and send users without a valid session to the login page (or answer 401 for APIs). Hiding links in the menu is not protection.')
on conflict (id, version) do nothing;
