-- Undo 100: API testing stories become Functional stories first.
update project_stories set story_types = array['FUNCTIONAL']::text[] where 'API' = any(story_types);
alter table project_stories drop constraint if exists project_stories_story_types_check;
alter table project_stories add constraint project_stories_story_types_check
  check (cardinality(story_types) >= 1 and story_types <@ array['FUNCTIONAL','SECURITY','CODE_SAST','CODE_SECRETS','CODE_SCA','CODE_AI_REVIEW','CODE_QUALITY']::text[]);
