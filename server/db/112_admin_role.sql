-- New sign-in role ADMIN: runs the whole portal (users and roles, projects, Administration, MCP).
-- MANAGER now means a project manager: full rights only inside the projects they are a member of.
-- (A new enum value cannot be used in the same migration, so 113 moves the first Manager to Admin.)
alter type user_role add value if not exists 'ADMIN';
