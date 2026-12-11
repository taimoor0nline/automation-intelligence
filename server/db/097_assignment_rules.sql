-- Who gets failed tasks: per project, the project manager chooses which role (and optionally which team)
-- gets each kind of failed task. No row = the built-in rule (App defect -> Developer, Test problem -> QA, ...).
create table if not exists project_assignment_rules (
  project_id uuid not null references projects(id) on delete cascade,
  reason text not null check (reason in ('UNANALYSED','APPLICATION_DEFECT','AUTOMATION_DEFECT','TEST_DATA_PROBLEM','ENVIRONMENT_PROBLEM','REQUIREMENT_AMBIGUITY','UNKNOWN')),
  team_id uuid references teams(id) on delete set null,
  role text not null check (role in ('DEVELOPER','QA','PROJECT_MANAGER')),
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (project_id, reason)
);
