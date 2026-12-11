-- Undo 096: remove the Jira connection and links (stories and tasks themselves stay).
drop table if exists jira_task_links;
drop table if exists jira_story_links;
drop table if exists jira_connections;
