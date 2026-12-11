-- Undo 098: spaces go back to sharing the connection's work types and last sync.
alter table jira_connections drop column if exists space_settings;
