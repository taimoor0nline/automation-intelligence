-- Undo 104: Import from Swagger again puts the Swagger description back on every endpoint.
alter table api_operations drop column if exists summary_edited;
