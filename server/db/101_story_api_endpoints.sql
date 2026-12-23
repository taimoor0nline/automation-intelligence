-- API testing story: the project API and the endpoints it tests (chosen in the story form from Project → APIs).
-- Start Testing on the story opens the API testing page with this API and only these endpoints ticked.
-- Endpoints are kept by their key ("GET /api/orders"), so they stay linked when the API is imported again from Swagger.
-- Deleting the API clears the story's API (the story stays).
alter table project_stories
  add column if not exists api_target_id uuid references api_targets(id) on delete set null,
  add column if not exists api_operation_keys text[] not null default '{}'::text[];
