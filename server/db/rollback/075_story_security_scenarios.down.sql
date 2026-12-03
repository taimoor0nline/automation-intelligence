-- Undo 075: Security stories become Functional stories again.
update project_stories set story_types=array_replace(story_types,'SECURITY','FUNCTIONAL') where 'SECURITY'=any(story_types);
update project_stories set story_types=array(select distinct x from unnest(story_types) x) ;
alter table project_stories drop column if exists security_targets;
alter table project_stories drop column if exists security_scenarios;
alter table project_stories drop constraint if exists project_stories_story_types_check;
alter table project_stories add constraint project_stories_story_types_check
  check (cardinality(story_types) >= 1 and story_types <@ array['FUNCTIONAL','CODE_SAST','CODE_SECRETS','CODE_SCA','CODE_AI_REVIEW','CODE_QUALITY']::text[]);
