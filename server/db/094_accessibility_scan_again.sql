-- Accessibility tab → Scans → "Scan again": a scan remembers its login user so it can be repeated with the same setup,
-- and a repeat points to the scan it repeats ("Scan #5 · again of Scan #2").
alter table accessibility_scans add column if not exists login_as text;
alter table accessibility_scans add column if not exists repeat_of uuid references accessibility_scans(id) on delete set null;
