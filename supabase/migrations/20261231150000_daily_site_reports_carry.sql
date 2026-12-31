-- สรุปงานรายวัน แบบยกยอด (2026-12-31): ยกมา + เข้าใหม่ − ทำได้ − จ่ายแล้ว = คงเหลือจริง.
-- Null on the reports saved before this change (they have total_jobs = งานของวันนี้ and done_jobs only).
-- total_jobs keeps carried_in + new_jobs for new reports.
alter table public.daily_site_reports
  add column if not exists new_jobs integer check (new_jobs >= 0),
  add column if not exists remaining integer check (remaining >= 0),
  add column if not exists carried_in integer check (carried_in >= 0),
  add column if not exists paid integer check (paid >= 0);
