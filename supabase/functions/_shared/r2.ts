// Cloudflare R2 (S3-compatible) helpers with no dependencies, so they run in
// Supabase Edge Functions (Deno) and in node tests alike.
// Requests use SigV4 query signing (presigned URLs) with UNSIGNED-PAYLOAD.

export type R2Config = {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
};

export function r2ConfigFromEnv(get: (name: string) => string | undefined): R2Config | null {
  const accountId = (get("R2_ACCOUNT_ID") || "").trim();
  const accessKeyId = (get("R2_ACCESS_KEY_ID") || "").trim();
  const secretAccessKey = (get("R2_SECRET_ACCESS_KEY") || "").trim();
  const bucket = (get("R2_BUCKET") || "").trim();
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) return null;
  return { accountId, accessKeyId, secretAccessKey, bucket };
}

const encoder = new TextEncoder();

function rfc3986(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
}

/** Encodes an object key for a URL path, keeping "/" between segments. */
export function encodeKey(key: string): string {
  return key.split("/").map(rfc3986).join("/");
}

function hex(buffer: ArrayBuffer): string {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(text: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", encoder.encode(text)));
}

async function hmac(key: ArrayBuffer | Uint8Array, text: string): Promise<ArrayBuffer> {
  const cryptoKey = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(text));
}

function amzDate(now: Date): { stamp: string; day: string } {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  return { stamp, day: stamp.slice(0, 8) };
}

export type PresignInput = {
  method: string;
  host: string;
  /** Already-encoded absolute path, e.g. "/bucket/a%20b.jpg". */
  path: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  expires: number;
  now?: Date;
};

/** SigV4 presigned URL (AWS "query string authentication"). */
export async function presignS3Url(input: PresignInput): Promise<string> {
  const { stamp, day } = amzDate(input.now ?? new Date());
  const scope = `${day}/${input.region}/s3/aws4_request`;
  const params: [string, string][] = [
    ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
    ["X-Amz-Credential", `${input.accessKeyId}/${scope}`],
    ["X-Amz-Date", stamp],
    ["X-Amz-Expires", String(Math.max(1, Math.min(604800, Math.floor(input.expires))))],
    ["X-Amz-SignedHeaders", "host"],
  ];
  const query = params
    .map(([k, v]) => [rfc3986(k), rfc3986(v)])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
  const canonicalRequest = [
    input.method.toUpperCase(),
    input.path,
    query,
    `host:${input.host}`,
    "",
    "host",
    "UNSIGNED-PAYLOAD",
  ].join("\n");
  const stringToSign = ["AWS4-HMAC-SHA256", stamp, scope, await sha256Hex(canonicalRequest)].join("\n");
  let key: ArrayBuffer = await hmac(encoder.encode("AWS4" + input.secretAccessKey), day);
  key = await hmac(key, input.region);
  key = await hmac(key, "s3");
  key = await hmac(key, "aws4_request");
  const signature = hex(await hmac(key, stringToSign));
  return `https://${input.host}${input.path}?${query}&X-Amz-Signature=${signature}`;
}

export function r2Host(cfg: R2Config): string {
  return `${cfg.accountId}.r2.cloudflarestorage.com`;
}

export function presignR2(cfg: R2Config, method: string, key: string, expires = 900, now?: Date): Promise<string> {
  return presignS3Url({
    method,
    host: r2Host(cfg),
    path: `/${rfc3986(cfg.bucket)}/${encodeKey(key)}`,
    region: "auto",
    accessKeyId: cfg.accessKeyId,
    secretAccessKey: cfg.secretAccessKey,
    expires,
    now,
  });
}

export async function r2Put(
  cfg: R2Config,
  key: string,
  body: Blob | Uint8Array | ArrayBuffer,
  contentType: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; status: number }> {
  const url = await presignR2(cfg, "PUT", key, 300);
  const res = await fetchImpl(url, { method: "PUT", headers: { "Content-Type": contentType }, body });
  await res.body?.cancel().catch(() => {});
  return { ok: res.ok, status: res.status };
}

export async function r2Head(
  cfg: R2Config,
  key: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ exists: boolean; size: number | null; status: number }> {
  const url = await presignR2(cfg, "HEAD", key, 300);
  const res = await fetchImpl(url, { method: "HEAD" });
  await res.body?.cancel().catch(() => {});
  if (res.status === 404) return { exists: false, size: null, status: 404 };
  if (!res.ok) throw new Error(`R2_HEAD_${res.status}`);
  const len = res.headers.get("content-length");
  return { exists: true, size: len === null ? null : Number(len), status: res.status };
}

export function contentTypeFor(key: string): string {
  return /\.png$/i.test(key) ? "image/png" : "image/jpeg";
}
