-- GitHub Actions key settings: the branches whose pushes start a TestNexus scan (e.g. uat) and whether pull
-- requests are scanned too. The workflow file TestNexus gives is made from these. Empty branches = the repository's
-- default branch.
alter table project_ci_keys add column if not exists push_branches text[];
alter table project_ci_keys add column if not exists scan_pull_requests boolean not null default true;
