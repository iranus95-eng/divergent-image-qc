// r2-sync: copies QC photos from the Supabase bucket insx-images to Cloudflare R2
// (same object path), checks each copy's size in R2, and, only when
// photo_storage_settings.cleanup_enabled is on, removes Supabase copies older
// than supabase_keep_days. Called by pg_cron (header x-cron-key, checked
// against the vault) — never by browsers.
//
// Actions (POST JSON body):
//   cron-sync                      nightly copy; no-op unless r2_sync_enabled
//   cron-cleanup                   nightly cleanup; no-op unless cleanup_enabled
//   status                         counts of pending / copied / missing
//   sync    {batchId?, limit?}     copy now (a test batch works with sync switched off)
//   verify  {batchId}              HEAD every copied photo of a batch in R2, report mismatches
//   cleanup {dryRun?, limit?}      same as cron-cleanup; dryRun lists what would go
import { createClient } from "npm:@supabase/supabase-js@2";
import { contentTypeFor, r2ConfigFromEnv, r2Head, r2Put, type R2Config } from "../_shared/r2.ts";
import { PHOTO_BUCKET, loadPhotoSettings } from "../_shared/photo-store.ts";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8" } });

const TIME_BUDGET_MS = 110_000;
const CONCURRENCY = 8;

async function pool<T>(items: T[], size: number, work: (item: T) => Promise<void>, deadline: number) {
  let next = 0;
  const runners = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length && Date.now() < deadline) {
      const item = items[next++];
      await work(item);
    }
  });
  await Promise.all(runners);
}

async function copyPhotos(r2: R2Config, limit: number, batchId: string | null, deadline: number) {
  const { data: claimed, error } = await db.rpc("r2_claim", { p_limit: limit, p_batch_id: batchId });
  if (error) throw error;
  const paths: string[] = (claimed || []).map((r: any) => String(r.object_path));
  const done: string[] = [];
  const sizes: number[] = [];
  const failed: { path: string; reason: string }[] = [];

  await pool(paths, CONCURRENCY, async (path) => {
    try {
      const { data: blob, error: dlError } = await db.storage.from(PHOTO_BUCKET).download(path);
      if (dlError || !blob) throw new Error("DOWNLOAD_" + (dlError?.message || "EMPTY"));
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (!bytes.length) throw new Error("EMPTY_FILE");
      const put = await r2Put(r2, path, bytes, blob.type || contentTypeFor(path));
      if (!put.ok) throw new Error("R2_PUT_" + put.status);
      const head = await r2Head(r2, path);
      if (!head.exists || head.size !== bytes.length) throw new Error(`R2_SIZE_${head.size}_${bytes.length}`);
      done.push(path);
      sizes.push(bytes.length);
    } catch (e) {
      failed.push({ path, reason: String((e as Error)?.message || e).slice(0, 200) });
    }
  }, deadline);

  let marked = 0;
  for (let i = 0; i < done.length; i += 500) {
    const { data, error: markError } = await db.rpc("r2_mark_copied", {
      p_paths: done.slice(i, i + 500),
      p_sizes: sizes.slice(i, i + 500),
    });
    if (markError) throw markError;
    marked += Number(data || 0);
  }
  // Claimed rows not reached before the deadline are retried after 30 min.
  return { claimed: paths.length, copied: marked, failed: failed.length, failures: failed.slice(0, 20) };
}

async function verifyBatch(r2: R2Config, batchId: string, deadline: number) {
  const { data, error } = await db.from("image_search_index")
    .select("object_path,file_size,r2_state")
    .eq("batch_id", batchId)
    .limit(5000);
  if (error) throw error;
  const rows = data || [];
  const copied = rows.filter((r: any) => r.r2_state === "copied");
  const problems: { path: string; expected: number | null; found: number | null }[] = [];
  let checked = 0;
  await pool(copied, CONCURRENCY, async (r: any) => {
    const head = await r2Head(r2, r.object_path).catch(() => ({ exists: false, size: null }));
    checked++;
    if (!head.exists || head.size !== Number(r.file_size)) {
      problems.push({ path: r.object_path, expected: r.file_size ?? null, found: head.size });
    }
  }, deadline);
  return {
    batch_id: batchId,
    index_rows: rows.length,
    copied: copied.length,
    pending: rows.filter((r: any) => r.r2_state == null).length,
    missing: rows.filter((r: any) => r.r2_state === "missing").length,
    checked_in_r2: checked,
    problems: problems.length,
    problem_samples: problems.slice(0, 20),
  };
}

async function cleanup(r2: R2Config, limit: number, dryRun: boolean, deadline: number) {
  const { data, error } = await db.rpc("r2_cleanup_candidates", { p_limit: limit });
  if (error) throw error;
  const rows: { object_path: string; file_size: number }[] = data || [];
  if (dryRun) return { dry_run: true, would_delete: rows.length, samples: rows.slice(0, 10).map((r) => r.object_path) };

  // Re-check every photo in R2 right before removing the Supabase copy.
  const safe: string[] = [];
  const skipped: string[] = [];
  await pool(rows, CONCURRENCY, async (r) => {
    const head = await r2Head(r2, r.object_path).catch(() => ({ exists: false, size: null }));
    if (head.exists && head.size === Number(r.file_size)) safe.push(r.object_path);
    else skipped.push(r.object_path);
  }, deadline);

  let deleted = 0;
  for (let i = 0; i < safe.length; i += 100) {
    const part = safe.slice(i, i + 100);
    const { error: rmError } = await db.storage.from(PHOTO_BUCKET).remove(part);
    if (rmError) throw rmError;
    const { data: n, error: markError } = await db.rpc("r2_mark_supabase_deleted", { p_paths: part });
    if (markError) throw markError;
    deleted += Number(n || 0);
  }
  return { deleted, skipped_not_in_r2: skipped.length, skipped_samples: skipped.slice(0, 10) };
}

function batchIdOf(v: unknown): string | null {
  if (v == null || v === "") return null;
  const s = String(v);
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(s)) throw new Error("INVALID_BATCH_ID");
  return s;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "METHOD_NOT_ALLOWED" }, 405);
  try {
    const key = req.headers.get("x-cron-key") || "";
    const { data: ok, error: keyError } = await db.rpc("r2_sync_key_ok", { k: key });
    if (keyError) throw keyError;
    if (ok !== true) return json({ error: "CRON_KEY_INVALID" }, 403);

    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || "status");
    const deadline = Date.now() + TIME_BUDGET_MS;

    if (action === "status") {
      const { data, error } = await db.rpc("r2_sync_status");
      if (error) throw error;
      return json({ ...data, r2_configured: !!r2ConfigFromEnv((k) => Deno.env.get(k)) });
    }

    const r2 = r2ConfigFromEnv((k) => Deno.env.get(k));
    if (!r2) return json({ error: "R2_NOT_CONFIGURED" }, 503);
    const settings = await loadPhotoSettings(db, 0);
    const limit = Math.max(1, Math.min(2000, Number(body?.limit) || settings.sync_batch_size));

    if (action === "cron-sync") {
      if (!settings.r2_sync_enabled) return json({ skipped: "r2_sync_enabled is off" });
      return json(await copyPhotos(r2, limit, null, deadline));
    }
    if (action === "sync") return json(await copyPhotos(r2, limit, batchIdOf(body?.batchId), deadline));
    if (action === "verify") {
      const batchId = batchIdOf(body?.batchId);
      if (!batchId) throw new Error("INVALID_BATCH_ID");
      return json(await verifyBatch(r2, batchId, deadline));
    }
    if (action === "cron-cleanup" || action === "cleanup") {
      const dryRun = action === "cleanup" && body?.dryRun !== false;
      if (!settings.cleanup_enabled && !dryRun) return json({ skipped: "cleanup_enabled is off" });
      return json(await cleanup(r2, Math.min(limit, 1000), dryRun, deadline));
    }
    return json({ error: "UNKNOWN_ACTION" }, 400);
  } catch (e) {
    const message = String((e as Error)?.message || e);
    console.error("r2-sync", message);
    return json({ error: message.startsWith("INVALID_") ? message : "SERVER_ERROR", detail: message.slice(0, 300) },
      message.startsWith("INVALID_") ? 400 : 500);
  }
});
