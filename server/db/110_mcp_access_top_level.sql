-- MCP access moves to one place: Administration → MCP access (Manager). No setting inside each project.
--   mcp_settings.enabled: Off by default for a new TestNexus; the Manager turns it on.
--   mcp_settings.user_scope: ALL = every user can connect their AI tool; SELECTED = only the users in mcp_users.
--   mcp_blocked_projects: projects no AI tool can see (for example a confidential client project).
-- Each user still sees only the projects they are a member of, with their own role rights.
alter table mcp_settings alter column enabled set default false;
alter table mcp_settings add column if not exists user_scope text not null default 'ALL' check (user_scope in ('ALL','SELECTED'));
-- Off until a Manager decides (only when nobody has changed the setting yet).
update mcp_settings set enabled = false where updated_by is null;

create table if not exists mcp_users (
  user_id uuid primary key references users(id) on delete cascade,
  added_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists mcp_blocked_projects (
  project_id uuid primary key references projects(id) on delete cascade,
  blocked_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);

-- The per-project setting of 109 is no longer used.
drop table if exists project_mcp_members;
drop table if exists project_mcp_access;
