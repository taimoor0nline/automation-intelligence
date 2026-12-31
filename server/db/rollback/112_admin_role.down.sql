-- Undo 112: PostgreSQL cannot remove a value from an enum type. Run the 113 rollback first; after it no row uses
-- ADMIN, and the unused value can stay. (To remove it fully the user_role type would have to be rebuilt.)
select 1;
