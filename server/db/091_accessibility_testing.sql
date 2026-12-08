-- Accessibility testing (WCAG 2.2): while the normal website tests run, axe-core checks each page that a test ends on.
-- Per environment: on / off, the level checked (A or AA) and rules that do not apply to this application.
alter table project_environments add column if not exists a11y_mode text not null default 'ON';
alter table project_environments add column if not exists a11y_level text not null default 'AA';
alter table project_environments add column if not exists a11y_skip text[] not null default '{}';
alter table project_environments drop constraint if exists project_environments_a11y_mode_check;
alter table project_environments add constraint project_environments_a11y_mode_check check (a11y_mode in ('ON', 'OFF'));
alter table project_environments drop constraint if exists project_environments_a11y_level_check;
alter table project_environments add constraint project_environments_a11y_level_check check (a11y_level in ('A', 'AA'));

-- Accept on an accessibility finding creates a developer task (one task per rule), like Security and Code scans.
alter table work_items drop constraint if exists work_items_origin_check;
alter table work_items add constraint work_items_origin_check check (origin in ('MANUAL', 'FAILED_TEST', 'CODE_FINDING', 'SECURITY_FINDING', 'ACCESSIBILITY_FINDING'));

-- Accept / Reject on an accessibility finding (reject needs a reason). Findings are worked out from test results,
-- so the decision is kept by the finding's key, like security_finding_decisions.
create table if not exists accessibility_finding_decisions (
  project_id uuid not null references projects(id) on delete cascade,
  finding_key text not null,
  decision text not null check (decision in ('ACCEPTED', 'REJECTED')),
  reason text,
  decided_by uuid references users(id) on delete set null,
  decided_at timestamptz not null default now(),
  primary key (project_id, finding_key)
);
