-- Undo 106: GitHub Actions keys are no longer tied to one repository.
drop index if exists project_ci_keys_repository_idx;
alter table project_ci_keys drop column if exists repository_id;
