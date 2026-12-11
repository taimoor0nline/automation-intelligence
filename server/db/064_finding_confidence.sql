-- Confidence of a code finding (sir's requirement 2.7): how sure the scanner is.
--   HIGH   = exact match (a known vulnerable library version, a definite misconfiguration, a high-confidence rule)
--   MEDIUM = a pattern that is usually a real problem
--   LOW    = a pattern that often needs a person to check
-- Secrets are always "suspected": TestNexus never tries to log in with a found secret to verify it.
-- Older findings get their confidence on their next scan.
alter table ci_findings add column if not exists confidence text check (confidence in ('HIGH','MEDIUM','LOW'));
