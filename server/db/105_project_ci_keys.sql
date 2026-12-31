-- Project → Source code → GitHub Actions: access keys for the client's GitHub.
-- GitHub sends a key to start a code scan of a pull request or commit and to read pass / fail.
-- Only a hash of the key is kept (the key is shown once). A key works for its own project only.
create table if not exists project_ci_keys (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  name text not null,
  key_prefix text not null,
  key_hash text not null unique,
  fail_on text not null default 'HIGH' check (fail_on in ('CRITICAL','HIGH','MEDIUM','NEVER')),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid references users(id) on delete set null
);
create index if not exists project_ci_keys_project_idx on project_ci_keys(project_id);
