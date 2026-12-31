-- Source code (requirement 2.5 "Configurable Git repositories"): besides GitHub and GitLab, a repository can be on any other
-- Git server reachable over HTTPS (company Git, Gitea, Bitbucket Server, Azure DevOps …): provider 'git'.
-- Its clone address is repository_url; repo_full_name is that address without https:// and .git (host/path).
alter table source_repositories drop constraint if exists source_repositories_provider_check;
alter table source_repositories add constraint source_repositories_provider_check check (provider in ('github','gitlab','git'));
