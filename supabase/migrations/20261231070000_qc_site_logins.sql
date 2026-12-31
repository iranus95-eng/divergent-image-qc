-- Logins QC uses to enter each site's system to check photos (2570 contracts).
-- The rows are real credentials: they are inserted straight into the database,
-- never committed to this repository. Only the service role can read the table;
-- the browser gets them through qc-api action "site-logins" (QC users only).
create table if not exists public.qc_site_logins (
  id bigint generated always as identity primary key,
  site_code text not null,
  office_name text,            -- set when one site covers another office (e.g. ปะคำ under NANGRONG)
  owner_name text,             -- person responsible for the site
  login_username text not null,
  login_password text not null,
  sort_order int not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (site_code, login_username)
);

alter table public.qc_site_logins enable row level security;
revoke all on table public.qc_site_logins from anon, authenticated;

comment on table public.qc_site_logins is 'Site logins for QC photo checks; service role only, served by qc-api site-logins';
