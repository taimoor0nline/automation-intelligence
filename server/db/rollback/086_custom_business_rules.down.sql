-- Undo 086: custom business rules are removed and the role column dropped.
delete from security_scenarios where base_check = 'RULE';
alter table security_scenarios drop column if exists rule_role;
