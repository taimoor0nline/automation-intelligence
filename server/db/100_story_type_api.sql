-- API testing story type: a story can be an API testing story. Start Testing on it opens the REST API testing page
-- with the story filled in, and the REST test sessions it generates are linked to the story (like website tests).
alter table project_stories drop constraint if exists project_stories_story_types_check;
alter table project_stories add constraint project_stories_story_types_check
  check (cardinality(story_types) >= 1 and story_types <@ array['FUNCTIONAL','SECURITY','API','CODE_SAST','CODE_SECRETS','CODE_SCA','CODE_AI_REVIEW','CODE_QUALITY']::text[]);
