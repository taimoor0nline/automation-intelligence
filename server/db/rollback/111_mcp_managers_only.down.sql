-- Undo 111: the "who can connect" choice of 110 comes back (All users by default).
alter table mcp_settings add column if not exists user_scope text not null default 'ALL' check (user_scope in ('ALL','SELECTED'));
create table if not exists mcp_users (
  user_id uuid primary key references users(id) on delete cascade,
  added_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);
