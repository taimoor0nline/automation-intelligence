-- Undo 091: accessibility settings, decisions and the task origin are removed.
drop table if exists accessibility_finding_decisions;
update work_items set origin = 'MANUAL' where origin = 'ACCESSIBILITY_FINDING';
alter table work_items drop constraint if exists work_items_origin_check;
alter table work_items add constraint work_items_origin_check check (origin in ('MANUAL', 'FAILED_TEST', 'CODE_FINDING', 'SECURITY_FINDING'));
alter table project_environments drop constraint if exists project_environments_a11y_mode_check;
alter table project_environments drop constraint if exists project_environments_a11y_level_check;
alter table project_environments drop column if exists a11y_skip;
alter table project_environments drop column if exists a11y_level;
alter table project_environments drop column if exists a11y_mode;
