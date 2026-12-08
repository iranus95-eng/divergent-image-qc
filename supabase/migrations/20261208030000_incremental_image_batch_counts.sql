-- Fix disk IO budget (EBS IO balance) exhaustion on Location Finder, 2026-12-08.
--
-- Every photo upload inserts into storage.objects -> trg_sync_insx_image_search_index
-- -> image_search_index -> trg_sync_image_batch_from_index. That trigger recounted
-- the WHOLE batch on every insert:
--     select count(*), count(distinct ca_number) from image_search_index where batch_id = new.batch_id
-- A batch holds up to ~700 photos, so one upload read ~220 heap pages from disk
-- (measured: ~190 blocks read per storage.objects INSERT, 230 ms each), and a
-- batch of n photos cost O(n^2) page reads. With ~15,000 uploads/day this drained
-- the disk IO burst balance.
--
-- New behaviour, same numbers (checked: all 211 batches of the last 3 days have
-- image_count/ca_count equal to the real counts, and nothing else writes them):
--   * INSERT (statement trigger with a transition table): per batch,
--     image_count += rows inserted, ca_count += CAs that the batch did not have
--     yet (one lookup per CA on idx_image_search_ca_number). A batch that has no
--     image_batches row yet is created from a full count, as before.
--   * UPDATE that moves a row to another batch / CA (rare): full recount of the
--     new batch, as before.
--   * UPDATE that keeps batch and CA (re-upload of the same file): marks the
--     batch UPLOADED and touches updated_at, as before, without recounting.
--   * The old trigger never lowered a count (greatest(stored, real)), so after a
--     DELETE or a row moving out, stored > real and the next inserts must not just
--     add on top. Such batches are listed in image_batch_recount_needed; inserts
--     into a listed batch take the old full-count path until stored = real again.
-- Existing batches are UPDATEd, not upserted, so the BEFORE INSERT owner/name
-- triggers on image_batches no longer run on every photo.

-- Batches whose stored counts may be above the real counts.
CREATE TABLE IF NOT EXISTS public.image_batch_recount_needed (
  batch_id text PRIMARY KEY,
  marked_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.image_batch_recount_needed ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.image_batch_recount_needed FROM anon, authenticated;

-- Shared slow path: create/refresh one batch row from a full count (old logic).
CREATE OR REPLACE FUNCTION public.image_batch_full_recount(p_batch_id text, p_site_code text, p_raw_date text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_site_code text := p_site_code;
  v_raw_date text := p_raw_date;
  v_site_name text;
  v_owner text;
begin
  if p_batch_id like 'IR-%' then
    if coalesce(split_part(p_batch_id,'-',2),'') <> '' then
      v_site_code := split_part(p_batch_id,'-',2);
    end if;
    if split_part(p_batch_id,'-',3) ~ '^[0-9]{8}$' then
      v_raw_date := split_part(p_batch_id,'-',3);
    end if;
  end if;

  select s.site_name into v_site_name
  from public.sites s
  where s.site_code = v_site_code and s.is_active = true
  limit 1;
  v_site_name := coalesce(v_site_name, v_site_code);

  if p_batch_id like '%-AUTO-%' then
    v_owner := lower(split_part(split_part(p_batch_id,'-AUTO-',2),'_',1));
  end if;

  insert into public.image_batches(
    batch_id,site_code,site_name,raw_date,image_count,ca_count,status,
    uploaded_by_username,created_at,updated_at
  )
  select p_batch_id,v_site_code,v_site_name,v_raw_date,
         count(*)::int,count(distinct ca_number)::int,'UPLOADED',v_owner,now(),now()
  from public.image_search_index
  where batch_id = p_batch_id
  on conflict(batch_id) do update set
    image_count = greatest(public.image_batches.image_count, excluded.image_count),
    ca_count = greatest(public.image_batches.ca_count, excluded.ca_count),
    status = 'UPLOADED',
    updated_at = now();

  -- Counts are exact again once the real count has caught up.
  delete from public.image_batch_recount_needed d
   using public.image_batches b
   where d.batch_id = p_batch_id and b.batch_id = p_batch_id
     and b.image_count = (select count(*) from public.image_search_index where batch_id = p_batch_id)
     and b.ca_count = (select count(distinct ca_number) from public.image_search_index where batch_id = p_batch_id);
end;
$function$;

-- INSERT path: incremental, once per statement.
CREATE OR REPLACE FUNCTION public.sync_image_batch_from_index_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r record;
  v_new_ca int;
begin
  for r in
    select batch_id, min(site_code) site_code, min(raw_date) raw_date, count(*)::int n
    from new_rows group by batch_id
  loop
    -- Lock the batch row first, so the CA check below (a fresh snapshot in
    -- READ COMMITTED) sees photos committed by concurrent uploads of this batch.
    update public.image_batches b
       set image_count = b.image_count + r.n,
           status = 'UPLOADED',
           updated_at = now()
     where b.batch_id = r.batch_id
       and not exists (select 1 from public.image_batch_recount_needed d where d.batch_id = r.batch_id);

    if found then
      select count(*)::int into v_new_ca
      from (select distinct ca_number from new_rows where batch_id = r.batch_id) c
      where not exists (
        select 1 from public.image_search_index i
         where i.ca_number = c.ca_number
           and i.batch_id = r.batch_id
           and not exists (select 1 from new_rows n where n.object_path = i.object_path)
      );
      if v_new_ca > 0 then
        update public.image_batches b
           set ca_count = b.ca_count + v_new_ca
         where b.batch_id = r.batch_id;
      end if;
    else
      perform public.image_batch_full_recount(r.batch_id, r.site_code, r.raw_date);
    end if;
  end loop;
  return null;
end;
$function$;

-- UPDATE path: recount only when a row moved batch or CA.
CREATE OR REPLACE FUNCTION public.sync_image_batch_from_index()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if old.batch_id is not distinct from new.batch_id
     and old.ca_number is not distinct from new.ca_number then
    update public.image_batches b
       set status = 'UPLOADED', updated_at = now()
     where b.batch_id = new.batch_id;
    if found then return new; end if;
  else
    -- A photo left old.batch_id (or its CA changed): that batch's stored counts
    -- may now be above the real counts.
    insert into public.image_batch_recount_needed(batch_id) values (old.batch_id)
    on conflict (batch_id) do nothing;
  end if;
  perform public.image_batch_full_recount(new.batch_id, new.site_code, new.raw_date);
  return new;
end;
$function$;

-- DELETE path: counts are kept (payroll falls back to image_batches.ca_count once
-- photos are purged), only flagged so later inserts recount.
CREATE OR REPLACE FUNCTION public.mark_image_batch_recount_needed()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  insert into public.image_batch_recount_needed(batch_id)
  select distinct batch_id from old_rows
  on conflict (batch_id) do nothing;
  return null;
end;
$function$;

DROP TRIGGER IF EXISTS trg_sync_image_batch_from_index ON public.image_search_index;
CREATE TRIGGER trg_sync_image_batch_from_index
  AFTER UPDATE OF batch_id, ca_number, site_code, raw_date ON public.image_search_index
  FOR EACH ROW EXECUTE FUNCTION public.sync_image_batch_from_index();
CREATE TRIGGER trg_sync_image_batch_from_index_insert
  AFTER INSERT ON public.image_search_index
  REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.sync_image_batch_from_index_insert();

CREATE TRIGGER trg_mark_image_batch_recount_needed
  AFTER DELETE ON public.image_search_index
  REFERENCING OLD TABLE AS old_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.mark_image_batch_recount_needed();

-- One-time: flag every batch whose stored counts differ from the real counts today.
INSERT INTO public.image_batch_recount_needed(batch_id)
SELECT b.batch_id
FROM public.image_batches b
LEFT JOIN (
  SELECT batch_id, count(*) n, count(distinct ca_number) ca
  FROM public.image_search_index GROUP BY batch_id
) c ON c.batch_id = b.batch_id
WHERE b.image_count IS DISTINCT FROM coalesce(c.n, 0)
   OR b.ca_count IS DISTINCT FROM coalesce(c.ca, 0)
ON CONFLICT (batch_id) DO NOTHING;

REVOKE EXECUTE ON FUNCTION public.image_batch_full_recount(text, text, text) FROM PUBLIC;
