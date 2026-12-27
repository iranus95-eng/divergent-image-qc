// Where a QC photo lives (Supabase bucket insx-images or Cloudflare R2) and
// how the QC functions list and open it. See
// supabase/migrations/20261227100000_photo_storage_r2.sql for the columns.
import { presignR2, type R2Config } from "./r2.ts";

export const PHOTO_BUCKET = "insx-images";
export const SIGNED_URL_SECONDS = 900;

type Db = any;

export type PhotoSettings = {
  r2_read_enabled: boolean;
  r2_sync_enabled: boolean;
  cleanup_enabled: boolean;
  supabase_keep_days: number;
  r2_retention_days: number;
  sync_batch_size: number;
};

const DEFAULT_SETTINGS: PhotoSettings = {
  r2_read_enabled: false,
  r2_sync_enabled: false,
  cleanup_enabled: false,
  supabase_keep_days: 60,
  r2_retention_days: 365,
  sync_batch_size: 500,
};

let cachedSettings: { at: number; value: PhotoSettings } | null = null;

export async function loadPhotoSettings(db: Db, maxAgeMs = 60_000): Promise<PhotoSettings> {
  if (cachedSettings && Date.now() - cachedSettings.at < maxAgeMs) return cachedSettings.value;
  const { data, error } = await db.from("photo_storage_settings").select("*").eq("id", 1).maybeSingle();
  if (error) {
    // Settings table not migrated yet: behave exactly like before (Supabase only).
    console.error("photo_storage_settings", error.message || error);
    return DEFAULT_SETTINGS;
  }
  const value = { ...DEFAULT_SETTINGS, ...(data || {}) } as PhotoSettings;
  cachedSettings = { at: Date.now(), value };
  return value;
}

/**
 * Lists the photos of one batch from image_search_index (fast, and still
 * correct once a file has left the Supabase bucket). Returns null when the
 * index has nothing for this batch, so callers can fall back to storage.list.
 */
export async function listBatchPhotos(
  db: Db,
  siteCode: string,
  rawDate: string,
  batchId: string,
): Promise<{ name: string; objectPath: string }[] | null> {
  const { data, error } = await db.rpc("qc_batch_photos", {
    p_site_code: siteCode,
    p_raw_date: rawDate,
    p_batch_id: batchId,
  });
  if (error) {
    console.error("qc_batch_photos", error.message || error);
    return null;
  }
  if (!data || !data.length) return null;
  return data.map((r: any) => ({ name: String(r.file_name), objectPath: String(r.object_path) }));
}

async function photoState(db: Db, objectPath: string): Promise<string | null> {
  const { data, error } = await db.from("image_search_index").select("r2_state").eq("object_path", objectPath).maybeSingle();
  if (error) {
    console.error("image_search_index r2_state", error.message || error);
    return null;
  }
  return data?.r2_state ?? null;
}

/**
 * A 15-minute link to the photo. R2 is used when the photo was copied there and
 * reading from R2 is switched on, or when the Supabase copy is gone.
 */
export async function signedPhotoUrl(
  db: Db,
  r2: R2Config | null,
  objectPath: string,
): Promise<{ signedUrl: string; expiresIn: number; source: "r2" | "supabase" }> {
  const settings = r2 ? await loadPhotoSettings(db) : DEFAULT_SETTINGS;
  const state = r2 ? await photoState(db, objectPath) : null;
  const inR2 = !!r2 && state === "copied";
  if (inR2 && settings.r2_read_enabled) {
    return { signedUrl: await presignR2(r2!, "GET", objectPath, SIGNED_URL_SECONDS), expiresIn: SIGNED_URL_SECONDS, source: "r2" };
  }
  const { data, error } = await db.storage.from(PHOTO_BUCKET).createSignedUrl(objectPath, SIGNED_URL_SECONDS);
  if (!error && data?.signedUrl) return { signedUrl: data.signedUrl, expiresIn: SIGNED_URL_SECONDS, source: "supabase" };
  if (inR2) {
    return { signedUrl: await presignR2(r2!, "GET", objectPath, SIGNED_URL_SECONDS), expiresIn: SIGNED_URL_SECONDS, source: "r2" };
  }
  if (error) throw error;
  throw new Error("SIGNED_URL_NOT_CREATED");
}
