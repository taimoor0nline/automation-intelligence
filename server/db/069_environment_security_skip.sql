-- Security header / cookie checks (requirement 3.5 "configurable security policies and application-specific exceptions"):
-- per environment, the checks to skip for this application (e.g. a page that is meant to be framed by a partner site).
alter table project_environments add column if not exists security_skip text[] not null default array[]::text[];
