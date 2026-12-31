-- เมนูสรุปงานรายวัน (2026-12-31): one report per site per work day, filled/edited by staff on the web.
-- Read/written only by edge function daily-report-api (service role); RLS on with no policies.
create table if not exists public.daily_site_reports (
  id bigint generated always as identity primary key,
  report_date date not null,
  site_code text not null,
  total_jobs integer not null default 0 check (total_jobs >= 0),
  done_jobs integer not null default 0 check (done_jobs >= 0),
  yellow_jobs integer not null default 0 check (yellow_jobs >= 0),
  red_jobs integer not null default 0 check (red_jobs >= 0),
  workers integer not null default 0 check (workers >= 0),
  sick integer not null default 0 check (sick >= 0),
  leave integer not null default 0 check (leave >= 0),
  note text not null default '',
  created_by text,
  updated_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (report_date, site_code)
);
-- every save (first save and each edit), newest last
create table if not exists public.daily_site_report_log (
  id bigint generated always as identity primary key,
  report_id bigint not null references public.daily_site_reports(id) on delete cascade,
  report_date date not null,
  site_code text not null,
  action text not null check (action in ('create','edit')),
  saved_by text,
  saved_at timestamptz not null default now(),
  data jsonb not null
);
create index if not exists daily_site_report_log_day_idx on public.daily_site_report_log (report_date, site_code, saved_at);
alter table public.daily_site_reports enable row level security;
alter table public.daily_site_report_log enable row level security;
revoke all on public.daily_site_reports, public.daily_site_report_log from anon, authenticated;
