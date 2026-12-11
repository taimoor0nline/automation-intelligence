-- Code Intelligence batch 2 (sir's requirements 2.4 and 2.5).
-- Rollback: server/db/rollback/065_scan_options_allowlist_schedules.down.sql

-- Scan options:
--   {"history": true, "historyDepth": 200}      also check the git history for secrets (last N commits)
--   {"scope": "CHANGED", "base": "main"}       only the files changed compared with a base branch / commit
--   {"scheduleId": "<uuid>"}                    started by a schedule
alter table ci_scan_runs add column if not exists options jsonb not null default '{}'::jsonb;

-- Secret allowlist of a project: known test values and false-positive places that Gitleaks must not report.
--   PATH  = a file or folder pattern (regular expression on the file path), e.g. ^test/fixtures/
--   VALUE = a regular expression for a known NON-secret test value, e.g. ^test-password-123$
-- Never put a real secret here: the value is stored as written.
create table if not exists ci_secret_allowlist (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  kind text not null check (kind in ('PATH','VALUE')),
  pattern text not null check (length(pattern) between 1 and 300),
  reason text not null check (length(reason) between 3 and 500),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (project_id, kind, pattern)
);

-- Scheduled scans: the same scan run again automatically (daily or weekly, at a set hour, server time).
create table if not exists ci_scan_schedules (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  repository_id uuid not null references source_repositories(id) on delete cascade,
  target_type text not null default 'BRANCH' check (target_type in ('BRANCH','COMMIT')),
  target text not null,
  checks text[] not null default array['CODE_SAST','CODE_SECRETS','CODE_SCA']::text[],
  options jsonb not null default '{}'::jsonb,
  frequency text not null check (frequency in ('DAILY','WEEKLY')),
  hour integer not null check (hour between 0 and 23),
  weekday integer check (weekday between 0 and 6),
  enabled boolean not null default true,
  next_run_at timestamptz not null,
  last_run_at timestamptz,
  last_scan_id uuid references ci_scan_runs(id) on delete set null,
  last_error text,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ci_scan_schedules_due_idx on ci_scan_schedules(next_run_at) where enabled;
