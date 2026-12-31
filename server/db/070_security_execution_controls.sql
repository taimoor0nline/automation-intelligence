-- Security execution controls (requirement section 6). Per environment:
--   security_mode: OFF (no security checks) · PASSIVE (only watching normal test traffic; default) ·
--                  ACTIVE (attack-style security tests allowed; needs an approval: who, when, note).
--   security_allowed_hosts: the only hosts active tests may send requests to (empty = the environment's own host).
--   security_limits: request / speed / concurrency / time limits for active tests.
--   security_allow_destructive: high-risk or data-changing scenarios (off by default).
-- Per project: an emergency stop that blocks all security testing until it is lifted.
alter table project_environments add column if not exists security_mode text not null default 'PASSIVE';
do $$ begin
  alter table project_environments add constraint project_environments_security_mode_check check (security_mode in ('OFF','PASSIVE','ACTIVE'));
exception when duplicate_object then null; end $$;
alter table project_environments add column if not exists security_allowed_hosts text[] not null default array[]::text[];
alter table project_environments add column if not exists security_limits jsonb not null default '{"maxRequests":500,"requestsPerSecond":5,"maxConcurrency":2,"timeoutMinutes":30}'::jsonb;
alter table project_environments add column if not exists security_allow_destructive boolean not null default false;
alter table project_environments add column if not exists security_approved_by uuid references users(id) on delete set null;
alter table project_environments add column if not exists security_approved_at timestamptz;
alter table project_environments add column if not exists security_approval_note text;
alter table projects add column if not exists security_stopped_at timestamptz;
alter table projects add column if not exists security_stopped_by uuid references users(id) on delete set null;
