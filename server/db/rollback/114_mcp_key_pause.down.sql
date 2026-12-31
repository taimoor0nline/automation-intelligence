-- Undo 114: keys can no longer be paused (a paused key works again).
alter table user_mcp_tokens drop column if exists paused_by;
alter table user_mcp_tokens drop column if exists paused_at;
