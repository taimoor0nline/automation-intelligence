-- Custom organisational security scenarios (requirement section 4 "support custom organizational rules and scenarios").
-- A custom scenario belongs to one project and is always based on a built-in TestNexus check (base_check), so it runs
-- for real and gives a reliable verdict; it adds its own name, notes and default addresses. Editing creates a new version.
alter table security_scenarios add column if not exists base_check text;
alter table security_scenarios add column if not exists default_targets text[] not null default array[]::text[];
alter table security_scenarios add column if not exists notes text;
alter table security_scenarios add column if not exists created_by uuid references users(id) on delete set null;
update security_scenarios set base_check=id where base_check is null and project_id is null;
-- Ids are unique per library: TestNexus scenarios (no project) and each project's own scenarios.
alter table security_scenarios drop constraint if exists security_scenarios_pkey;
create unique index if not exists security_scenarios_scope_key on security_scenarios(id, version, coalesce(project_id, '00000000-0000-0000-0000-000000000000'::uuid));
