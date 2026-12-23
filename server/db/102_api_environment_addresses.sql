-- API address per environment: the same API (its endpoints, stories and test cases) can run on QA, Staging or Live,
-- each with its own address. An environment without a row uses the API's own base URL.
create table if not exists api_target_environments (
  api_target_id uuid not null references api_targets(id) on delete cascade,
  environment_id uuid not null references project_environments(id) on delete cascade,
  base_url text not null,
  updated_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (api_target_id, environment_id)
);
create index if not exists idx_api_target_environments_env on api_target_environments(environment_id);
