-- Jira (Phase 1 + 3): a project can connect its Jira Cloud site, import stories from it, and link tasks to Jira issues.
-- The API token is stored encrypted (credentialVault) and is never sent back to the browser.
create table if not exists jira_connections (
  project_id uuid primary key references projects(id) on delete cascade,
  site_url text not null,
  email text not null,
  api_token_encrypted text not null,
  project_key text not null,
  issue_type text not null default 'Story',
  last_sync_at timestamptz,
  last_sync_error text,
  created_by uuid references users(id) on delete set null,
  updated_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- A TestNexus story imported from a Jira issue. Text changes in Jira are copied on Sync.
create table if not exists jira_story_links (
  story_id uuid primary key references project_stories(id) on delete cascade,
  project_id uuid not null references projects(id) on delete cascade,
  issue_key text not null,
  issue_id text,
  jira_status text,
  jira_updated_at timestamptz,
  synced_at timestamptz not null default now(),
  changed_at timestamptz,
  unique (project_id, issue_key)
);

-- A TestNexus task linked to a Jira issue (the key is pasted on the task).
-- Sync: Done in Jira → task Ready for retest; the retest result is written back to Jira as a comment.
create table if not exists jira_task_links (
  work_item_id uuid primary key references work_items(id) on delete cascade,
  project_id uuid not null references projects(id) on delete cascade,
  issue_key text not null,
  jira_status text,
  jira_done boolean not null default false,
  reported_history_at timestamptz,
  linked_by uuid references users(id) on delete set null,
  linked_at timestamptz not null default now(),
  checked_at timestamptz
);
create index if not exists idx_jira_task_links_project on jira_task_links(project_id);
