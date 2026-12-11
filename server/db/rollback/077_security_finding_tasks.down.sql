-- Undo 077: tasks from security findings become manual tasks again; the origin value is removed.
update work_items set origin='MANUAL' where origin='SECURITY_FINDING';
alter table work_items drop constraint if exists work_items_origin_check;
alter table work_items add constraint work_items_origin_check check (origin in ('MANUAL', 'FAILED_TEST', 'CODE_FINDING'));
