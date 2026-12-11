-- Jira: settings per connected space (one row per space on the Jira tab).
-- { "TNT": { "types": "Story", "syncedAt": "...", "error": null } }. A space without an entry uses the connection's issue_type.
alter table jira_connections add column if not exists space_settings jsonb not null default '{}'::jsonb;
