-- Undo 068: AI code review findings are removed first.
delete from ci_findings where category = 'AI_REVIEW';
alter table ci_findings drop constraint if exists ci_findings_category_check;
alter table ci_findings add constraint ci_findings_category_check check (category in ('SAST','SCA','SECRETS','CONTAINER','IAC','QUALITY'));
