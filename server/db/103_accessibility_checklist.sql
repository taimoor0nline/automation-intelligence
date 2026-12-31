-- WCAG 2.2 checklist (Accessibility tab → WCAG checklist): what a person decided for each success criterion of a
-- project (Pass, Fail, Not applicable), with a note. Criteria the automatic checks cover show their results without a
-- row here; a row is only written when a person checks a criterion. Deleting the row = not checked by a person.
create table if not exists accessibility_checklist (
  project_id uuid not null references projects(id) on delete cascade,
  criterion text not null check (criterion ~ '^[1-4]\.[0-9]\.[0-9]{1,2}$'),
  result text not null check (result in ('PASS','FAIL','NA')),
  note text,
  checked_by uuid references users(id) on delete set null,
  checked_at timestamptz not null default now(),
  primary key (project_id, criterion)
);
