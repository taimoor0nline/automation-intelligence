-- MCP access control (who may use AI tools through MCP):
--   mcp_settings: one row for all of TestNexus, set by a Manager in Administration → MCP access.
--     enabled = AI tools can connect at all; allow_actions = AI tools may start code scans.
--   project_mcp_access: per project, set by its Project Manager in Project → MCP access.
--     OFF (default) = no AI tool sees the project; MANAGERS = Project Managers only;
--     SELECTED = Project Managers + the members chosen in project_mcp_members; ALL = every member.
create table if not exists mcp_settings (
  id smallint primary key default 1 check (id = 1),
  enabled boolean not null default true,
  allow_actions boolean not null default true,
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now()
);
insert into mcp_settings(id) values (1) on conflict (id) do nothing;

create table if not exists project_mcp_access (
  project_id uuid primary key references projects(id) on delete cascade,
  mode text not null default 'OFF' check (mode in ('OFF','MANAGERS','SELECTED','ALL')),
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now()
);

create table if not exists project_mcp_members (
  project_id uuid not null references projects(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  added_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (project_id, user_id)
);

-- Who revoked a connection: the user themselves or a Manager (Administration → MCP access).
alter table user_mcp_tokens add column if not exists revoked_by uuid references users(id) on delete set null;
