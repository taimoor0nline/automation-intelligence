-- Undo 110: back to the per-project MCP access of 109 (every project starts Off again).
drop table if exists mcp_blocked_projects;
drop table if exists mcp_users;
alter table mcp_settings drop column if exists user_scope;
alter table mcp_settings alter column enabled set default true;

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
