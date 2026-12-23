-- Undo 101: stories no longer remember their API and endpoints.
alter table project_stories drop column if exists api_operation_keys;
alter table project_stories drop column if exists api_target_id;
