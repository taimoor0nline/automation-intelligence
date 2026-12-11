-- Undo 092: the project accessibility pause is removed.
alter table projects drop column if exists a11y_paused_by;
alter table projects drop column if exists a11y_paused_at;
