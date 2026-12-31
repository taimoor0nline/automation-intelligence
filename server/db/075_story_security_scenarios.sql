-- Security story type (requirement 3.1 / 7 "security category selection, security scenario selection"): a story can be a
-- Security story that lists the library scenarios to run and the pages / APIs to check. Start testing on that story
-- creates those security test cases (like a Code Intelligence story lists its checks).
alter table project_stories drop constraint if exists project_stories_story_types_check;
alter table project_stories add constraint project_stories_story_types_check
  check (cardinality(story_types) >= 1 and story_types <@ array['FUNCTIONAL','SECURITY','CODE_SAST','CODE_SECRETS','CODE_SCA','CODE_AI_REVIEW','CODE_QUALITY']::text[]);
alter table project_stories add column if not exists security_scenarios text[] not null default array[]::text[];
alter table project_stories add column if not exists security_targets text[] not null default array[]::text[];
