-- Undo 107: the workflow file goes back to the default branch and pull requests.
alter table project_ci_keys drop column if exists scan_pull_requests;
alter table project_ci_keys drop column if exists push_branches;
