-- Accessibility in code scans (requirement: "Accessibility in code scan as well"): WCAG A / AA problems found in front-end
-- code have their own type ACCESSIBILITY, shown apart from security and code quality findings.
alter table ci_findings drop constraint if exists ci_findings_category_check;
alter table ci_findings add constraint ci_findings_category_check check (category in ('SAST','SCA','SECRETS','CONTAINER','IAC','QUALITY','AI_REVIEW','ACCESSIBILITY'));
