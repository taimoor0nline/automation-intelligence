-- MCP access is for Managers only: only a Manager can connect an AI tool through MCP (Administration → MCP access
-- keeps On / Off, AI code scans, connections and blocked projects). The "who can connect" choice of 110 is removed.
drop table if exists mcp_users;
alter table mcp_settings drop column if exists user_scope;
