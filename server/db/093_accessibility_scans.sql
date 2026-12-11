-- Accessibility tab → "+ New scan": checks the website page by page (one page, or the whole website by following its
-- links) without a story. The checked pages are saved here and count like test runs for the Accessibility findings.
create table if not exists accessibility_scans (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  scan_number integer not null,
  environment_id uuid references project_environments(id) on delete set null,
  environment text not null,
  mode text not null check (mode in ('WHOLE', 'PAGE')),
  start_path text not null default '/',
  level text not null default 'AA',
  status text not null default 'RUNNING' check (status in ('RUNNING', 'DONE', 'FAILED')),
  pages jsonb not null default '[]'::jsonb,
  error text,
  started_by uuid references users(id) on delete set null,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (project_id, scan_number)
);
create index if not exists accessibility_scans_project_idx on accessibility_scans(project_id, started_at desc);
