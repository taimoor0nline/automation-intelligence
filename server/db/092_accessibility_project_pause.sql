-- Project switch "Accessibility testing: On / Paused" on the Environments tab (like the security emergency stop).
-- While paused, no accessibility checks run for any environment of the project.
alter table projects add column if not exists a11y_paused_at timestamptz;
alter table projects add column if not exists a11y_paused_by uuid references users(id) on delete set null;
