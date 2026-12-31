-- Scan on every push (requirement: "as soon as a branch is committed start the scan; use git or GitHub webhooks").
-- Rollback: server/db/rollback/066_scan_on_push.down.sql
--
-- A schedule with frequency ON_PUSH scans its branch whenever a new commit arrives on it:
--   * GitHub / GitLab call the webhook address of the schedule on each push (checked with webhook_secret), and
--   * as a backup the server checks the branch's latest commit every few minutes (next_run_at = next check),
--     so a missed webhook, or a server GitHub cannot reach (localhost), still gets its scan.
-- last_commit = the latest commit already scanned (or seen when the schedule was made), so one commit is scanned once.
alter table ci_scan_schedules drop constraint if exists ci_scan_schedules_frequency_check;
alter table ci_scan_schedules add constraint ci_scan_schedules_frequency_check check (frequency in ('DAILY','WEEKLY','ON_PUSH'));
alter table ci_scan_schedules alter column hour drop not null;
alter table ci_scan_schedules add column if not exists webhook_secret text;
alter table ci_scan_schedules add column if not exists last_commit text;
alter table ci_scan_schedules add column if not exists last_push_at timestamptz;
