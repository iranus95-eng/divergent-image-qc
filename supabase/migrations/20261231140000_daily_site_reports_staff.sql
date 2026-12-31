-- สรุปงานรายวัน (2026-12-31): staff asked for two more people counts.
-- resigned = พนักงานลาออก, short_staff = พนักงานขาด (คนไม่ครบตามที่ต้องมี, not absent from work)
alter table public.daily_site_reports
  add column if not exists resigned integer not null default 0 check (resigned >= 0),
  add column if not exists short_staff integer not null default 0 check (short_staff >= 0);
