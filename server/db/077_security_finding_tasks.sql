-- Accept on a security finding creates a developer task (same as Accept on a code scan problem). The task is a normal
-- task (same table, team assignment and statuses), marked as coming from a security finding.
alter table work_items drop constraint if exists work_items_origin_check;
alter table work_items add constraint work_items_origin_check check (origin in ('MANUAL', 'FAILED_TEST', 'CODE_FINDING', 'SECURITY_FINDING'));
