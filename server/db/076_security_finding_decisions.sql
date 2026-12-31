-- Accept / Reject on a security finding (requirement section 8, same as Code scans): a reviewer accepts a finding as a real
-- problem, or rejects it as not a real problem with a reason. Findings are worked out from test results, so the decision
-- is kept by the finding's key. A rejected finding stays visible (struck through) but no longer counts as open.
create table if not exists security_finding_decisions (
  project_id uuid not null references projects(id) on delete cascade,
  finding_key text not null,
  decision text not null check (decision in ('ACCEPTED','REJECTED')),
  reason text,
  decided_by uuid references users(id) on delete set null,
  decided_at timestamptz not null default now(),
  primary key (project_id, finding_key)
);
