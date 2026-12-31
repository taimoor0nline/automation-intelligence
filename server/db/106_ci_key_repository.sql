-- GitHub Actions keys belong to one repository (Source code → repository row → GitHub Actions).
-- A key then starts scans only for its own repository. Keys made before this stay usable by repository name.
alter table project_ci_keys add column if not exists repository_id uuid references source_repositories(id) on delete cascade;
create index if not exists project_ci_keys_repository_idx on project_ci_keys(repository_id);
