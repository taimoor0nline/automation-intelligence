-- Project → APIs → API page: a description typed by hand on a Swagger endpoint (Edit endpoint).
-- Import from Swagger again keeps that description instead of putting the Swagger text back.
alter table api_operations add column if not exists summary_edited boolean not null default false;
