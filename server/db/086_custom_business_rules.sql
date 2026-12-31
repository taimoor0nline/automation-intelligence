-- Custom business rules (requirement 3.9 + 4, 2 Dec 2026): a team member writes their own rule as steps with an expected result
-- ("must be refused", "must work", "must show field=value", "must not change"), logged in as a role, optionally switching
-- to a second role ("as Manager: ..."). Saved for THIS project (project_id set) or for ALL projects (project_id null,
-- created_by set, so other projects can reuse it). Rules are stored as library scenarios with base_check 'RULE'.
alter table security_scenarios add column if not exists rule_role text;
