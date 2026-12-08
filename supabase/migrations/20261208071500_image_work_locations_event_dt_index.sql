-- CA coordinate search (image_work_locations: ca_number ilike '%...%', coords not null,
-- order by event_datetime desc limit 100) took 8-11 s and ~12,000 disk page reads, and hit
-- the statement timeout. This index lets Postgres walk newest-first and stop at 100 rows
-- (measured after: 1-54 ms). Rare CA patterns still use idx_image_work_locations_ca_trgm.
-- Applied to production (Location Finder) on 2026-12-08.
create index concurrently if not exists idx_iwl_event_dt_with_coords
  on public.image_work_locations (event_datetime desc)
  where actual_latitude is not null and actual_longitude is not null;
