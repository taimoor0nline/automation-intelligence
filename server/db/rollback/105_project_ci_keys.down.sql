-- Undo 105: GitHub Actions keys are removed; GitHub can no longer start scans.
drop table if exists project_ci_keys;
