-- AI code review check (requirement 2.1 "Qwen: contextual code review"): its findings have their own type AI_REVIEW, so AI
-- suggestions are always shown apart from scanner results.
alter table ci_findings drop constraint if exists ci_findings_category_check;
alter table ci_findings add constraint ci_findings_category_check check (category in ('SAST','SCA','SECRETS','CONTAINER','IAC','QUALITY','AI_REVIEW'));
