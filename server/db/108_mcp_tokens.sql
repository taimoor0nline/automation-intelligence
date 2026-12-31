-- Profile → MCP access: personal tokens for AI tools (Claude, ChatGPT, GitHub Copilot, Cursor) that connect to
-- TestNexus through MCP. A token works as its user, with that user's projects and role rights, and only while the
-- user is active. Only a hash is kept (the token is shown once). allow_actions = it may also start scans;
-- without it the token can only read.
create table if not exists user_mcp_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  name text not null,
  token_prefix text not null,
  token_hash text not null unique,
  allow_actions boolean not null default false,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
create index if not exists user_mcp_tokens_user_idx on user_mcp_tokens(user_id);
