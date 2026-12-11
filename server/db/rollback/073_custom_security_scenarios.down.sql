-- Undo 073: custom (project) scenarios are removed, then the original key and columns come back.
delete from security_scenarios where project_id is not null;
drop index if exists security_scenarios_scope_key;
alter table security_scenarios add primary key (id, version);
alter table security_scenarios drop column if exists created_by;
alter table security_scenarios drop column if exists notes;
alter table security_scenarios drop column if exists default_targets;
alter table security_scenarios drop column if exists base_check;
