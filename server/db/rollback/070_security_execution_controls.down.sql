-- Undo 070.
alter table projects drop column if exists security_stopped_by;
alter table projects drop column if exists security_stopped_at;
alter table project_environments drop column if exists security_approval_note;
alter table project_environments drop column if exists security_approved_at;
alter table project_environments drop column if exists security_approved_by;
alter table project_environments drop column if exists security_allow_destructive;
alter table project_environments drop column if exists security_limits;
alter table project_environments drop column if exists security_allowed_hosts;
alter table project_environments drop constraint if exists project_environments_security_mode_check;
alter table project_environments drop column if exists security_mode;
