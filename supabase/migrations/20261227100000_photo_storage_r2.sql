-- QC photos: keep 1 year in Cloudflare R2 (new contract, 2026-12).
-- Phase 1 leaves the Android uploader alone: photos still land in the Supabase
-- bucket insx-images (and the storage.objects trigger still fills
-- image_search_index). Edge function r2-sync copies each photo to R2 under the
-- same path, checks the size there, and marks the index row 'copied'.
-- r2-cleanup later removes the Supabase copy of photos older than
-- supabase_keep_days, but only after cleanup_enabled is switched on by hand.
-- Nothing here deletes a photo.
--
-- Run at night: the one-time 'missing' update below touches ~190k index rows.

-- 1) Where each photo lives -------------------------------------------------
alter table public.image_search_index
  add column if not exists r2_state text,               -- null = not copied yet, 'copied', 'missing' (no file anywhere)
  add column if not exists r2_copied_at timestamptz,
  add column if not exists r2_claimed_at timestamptz,   -- r2-sync is working on it (retried after 30 min)
  add column if not exists file_size bigint,            -- bytes, checked against R2 after the copy
  add column if not exists supabase_deleted_at timestamptz;

-- Index rows whose file was purged before this change (months 07-11/2569) have
-- nothing to copy. Marking them first keeps the pending queue to real files.
update public.image_search_index i
   set r2_state = 'missing'
 where i.r2_state is null
   and not exists (select 1 from storage.objects o where o.bucket_id = 'insx-images' and o.name = i.object_path);

create index if not exists idx_image_search_r2_pending
  on public.image_search_index (indexed_at) where r2_state is null;
create index if not exists idx_image_search_r2_cleanup
  on public.image_search_index (storage_created_at) where r2_state = 'copied' and supabase_deleted_at is null;

-- 2) Switches (one row) -----------------------------------------------------
create table if not exists public.photo_storage_settings (
  id int primary key default 1 check (id = 1),
  r2_sync_enabled boolean not null default false,   -- nightly cron copies new photos
  r2_read_enabled boolean not null default false,   -- QC pages open copied photos from R2
  cleanup_enabled boolean not null default false,   -- r2-cleanup may delete the Supabase copy
  supabase_keep_days int not null default 60 check (supabase_keep_days >= 7),
  r2_retention_days int not null default 365 check (r2_retention_days >= 365),
  sync_batch_size int not null default 500 check (sync_batch_size between 1 and 2000),
  updated_at timestamptz not null default now()
);
insert into public.photo_storage_settings (id) values (1) on conflict (id) do nothing;
alter table public.photo_storage_settings enable row level security;
revoke all on table public.photo_storage_settings from anon, authenticated;

-- 3) Key for the cron calls (kept only in the vault) -------------------------
select vault.create_secret(gen_random_uuid()::text || gen_random_uuid()::text, 'r2_sync_cron_key', 'r2-sync / r2-cleanup cron')
where not exists (select 1 from vault.secrets where name = 'r2_sync_cron_key');

create or replace function public.r2_sync_key_ok(k text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(length(k) >= 32, false)
     and exists (select 1 from vault.decrypted_secrets where name = 'r2_sync_cron_key' and decrypted_secret = k)
$$;

-- 4) Copy queue ---------------------------------------------------------------
-- Claims up to p_limit photos that still need copying (oldest first, or one
-- batch for a test run). Rows whose file is gone from the bucket are marked
-- 'missing' instead of being returned.
create or replace function public.r2_claim(p_limit int, p_batch_id text default null)
returns table (object_path text)
language plpgsql security definer set search_path = '' as $$
begin
  return query
  with c as (
    select i.object_path
      from public.image_search_index i
     where i.r2_state is null
       and (i.r2_claimed_at is null or i.r2_claimed_at < now() - interval '30 minutes')
       and (p_batch_id is null or i.batch_id = p_batch_id)
     order by i.indexed_at
     limit greatest(1, least(coalesce(p_limit, 500), 2000))
       for update skip locked
  ), e as (
    select c.object_path,
           exists (select 1 from storage.objects o where o.bucket_id = 'insx-images' and o.name = c.object_path) as present
      from c
  ), gone as (
    update public.image_search_index i set r2_state = 'missing'
      from e where i.object_path = e.object_path and not e.present
    returning i.object_path
  ), claimed as (
    update public.image_search_index i set r2_claimed_at = now()
      from e where i.object_path = e.object_path and e.present
    returning i.object_path
  )
  select claimed.object_path from claimed;
end $$;

create or replace function public.r2_mark_copied(p_paths text[], p_sizes bigint[])
returns int
language sql security definer set search_path = '' as $$
  with s as (select * from unnest(p_paths, p_sizes) as t(path, size)),
  u as (
    update public.image_search_index i
       set r2_state = 'copied', r2_copied_at = now(), r2_claimed_at = null, file_size = s.size
      from s where i.object_path = s.path
    returning 1
  )
  select count(*)::int from u
$$;

create or replace function public.r2_sync_status()
returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'pending',          count(*) filter (where r2_state is null),
    'copied',           count(*) filter (where r2_state = 'copied'),
    'missing',          count(*) filter (where r2_state = 'missing'),
    'copied_gb',        round(coalesce(sum(file_size) filter (where r2_state = 'copied'), 0) / 1e9, 2),
    'supabase_deleted', count(*) filter (where supabase_deleted_at is not null),
    'oldest_pending',   min(indexed_at) filter (where r2_state is null),
    'settings',         (select to_jsonb(s) from public.photo_storage_settings s where s.id = 1)
  )
  from public.image_search_index
$$;

-- 5) Listing a batch for the QC pages -------------------------------------
-- Same order as storage.list (by name). A photo is listed while either copy
-- can still be opened: in R2 within the retention window, or in the bucket.
create or replace function public.qc_batch_photos(p_site_code text, p_raw_date text, p_batch_id text)
returns table (file_name text, object_path text)
language sql stable security definer set search_path = '' as $$
  select i.file_name, i.object_path
    from public.image_search_index i
   where i.batch_id = p_batch_id
     and i.site_code = p_site_code
     and i.raw_date = p_raw_date
     and (
       (i.r2_state = 'copied'
        and i.r2_copied_at > now() - make_interval(days => coalesce((select s.r2_retention_days from public.photo_storage_settings s where s.id = 1), 365)))
       or exists (select 1 from storage.objects o where o.bucket_id = 'insx-images' and o.name = i.object_path)
     )
   order by i.file_name
   limit 5000
$$;

-- 6) Removing the Supabase copy (used only when cleanup_enabled = true) ------
create or replace function public.r2_cleanup_candidates(p_limit int)
returns table (object_path text, file_size bigint)
language sql stable security definer set search_path = '' as $$
  select i.object_path, i.file_size
    from public.image_search_index i, public.photo_storage_settings s
   where s.id = 1
     and i.r2_state = 'copied'
     and i.supabase_deleted_at is null
     and i.storage_created_at < now() - make_interval(days => s.supabase_keep_days)
   order by i.storage_created_at
   limit greatest(1, least(coalesce(p_limit, 500), 1000))
$$;

create or replace function public.r2_mark_supabase_deleted(p_paths text[])
returns int
language sql security definer set search_path = '' as $$
  with u as (
    update public.image_search_index i set supabase_deleted_at = now()
     where i.object_path = any (p_paths) and i.r2_state = 'copied'
    returning 1
  )
  select count(*)::int from u
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.r2_sync_key_ok(text)',
    'public.r2_claim(int, text)',
    'public.r2_mark_copied(text[], bigint[])',
    'public.r2_sync_status()',
    'public.qc_batch_photos(text, text, text)',
    'public.r2_cleanup_candidates(int)',
    'public.r2_mark_supabase_deleted(text[])'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

-- 7) Night schedule (01:00-06:55 Bangkok). Both calls do nothing until the
-- matching switch in photo_storage_settings is on.
select cron.unschedule('r2-sync-night') where exists (select 1 from cron.job where jobname = 'r2-sync-night');
select cron.schedule('r2-sync-night', '*/5 18-23 * * *', $$
  select net.http_post(
    url := 'https://neauzvqroaszvqffahkv.functions.supabase.co/r2-sync',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-key', (select decrypted_secret from vault.decrypted_secrets where name = 'r2_sync_cron_key')),
    body := '{"action":"cron-sync"}'::jsonb,
    timeout_milliseconds := 150000)
$$);
select cron.unschedule('r2-cleanup-night') where exists (select 1 from cron.job where jobname = 'r2-cleanup-night');
select cron.schedule('r2-cleanup-night', '2,32 22-23 * * *', $$
  select net.http_post(
    url := 'https://neauzvqroaszvqffahkv.functions.supabase.co/r2-sync',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-key', (select decrypted_secret from vault.decrypted_secrets where name = 'r2_sync_cron_key')),
    body := '{"action":"cron-cleanup"}'::jsonb,
    timeout_milliseconds := 150000)
$$);
