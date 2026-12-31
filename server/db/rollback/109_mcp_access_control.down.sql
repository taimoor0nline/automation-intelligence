-- Undo 109: MCP access control is removed (AI tools then follow only the user's project rights).
drop table if exists project_mcp_members;
drop table if exists project_mcp_access;
drop table if exists mcp_settings;
alter table user_mcp_tokens drop column if exists revoked_by;
