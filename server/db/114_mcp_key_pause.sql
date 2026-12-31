-- MCP keys can be paused and resumed (MCP connections and Administration → MCP access): a paused key is refused
-- until it is resumed; Revoke stays permanent.
alter table user_mcp_tokens add column if not exists paused_at timestamptz;
alter table user_mcp_tokens add column if not exists paused_by uuid references users(id) on delete set null;
