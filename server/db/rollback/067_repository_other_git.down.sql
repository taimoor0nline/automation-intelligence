-- Undo 067: repositories on other Git servers are removed first (their scans and findings go with them).
delete from source_repositories where provider = 'git';
alter table source_repositories drop constraint if exists source_repositories_provider_check;
alter table source_repositories add constraint source_repositories_provider_check check (provider in ('github','gitlab'));
