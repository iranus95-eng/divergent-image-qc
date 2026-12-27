// node --experimental-strip-types tests/photo-storage-r2.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import * as r2lib from '../supabase/functions/_shared/r2.ts';
import * as store from '../supabase/functions/_shared/photo-store.ts';

const { presignS3Url, presignR2, encodeKey, r2ConfigFromEnv } = r2lib;

// 1) SigV4 presign matches the AWS documentation example (S3 "query string auth").
{
  const url = await presignS3Url({
    method: 'GET', host: 'examplebucket.s3.amazonaws.com', path: '/test.txt', region: 'us-east-1',
    accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    expires: 86400, now: new Date('2013-05-24T00:00:00Z'),
  });
  assert.ok(url.endsWith('X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404'), url);
}

// 2) Keys, config.
assert.equal(encodeKey('SITE/19122569/B-1/INSx12_19122569_101010.jpg'), 'SITE/19122569/B-1/INSx12_19122569_101010.jpg');
assert.equal(encodeKey("a b/c(1)'.jpg"), 'a%20b/c%281%29%27.jpg');
assert.equal(r2ConfigFromEnv(() => ''), null);
const env = { R2_ACCOUNT_ID: 'acc', R2_ACCESS_KEY_ID: 'AK', R2_SECRET_ACCESS_KEY: 'SK', R2_BUCKET: 'insx-images' };
const cfg = r2ConfigFromEnv((k) => env[k]);
assert.deepEqual(cfg, { accountId: 'acc', accessKeyId: 'AK', secretAccessKey: 'SK', bucket: 'insx-images' });
{
  const u = new URL(await presignR2(cfg, 'GET', 'S/D/B/x.jpg', 900));
  assert.equal(u.host, 'acc.r2.cloudflarestorage.com');
  assert.equal(u.pathname, '/insx-images/S/D/B/x.jpg');
  assert.equal(u.searchParams.get('X-Amz-Expires'), '900');
  assert.match(u.searchParams.get('X-Amz-Credential'), /^AK\/\d{8}\/auto\/s3\/aws4_request$/);
}

// 3) signedPhotoUrl picks R2 or Supabase.
function fakeDb({ readEnabled = false, state = null, supabaseOk = true } = {}) {
  return {
    from(table) {
      const q = {
        select() { return q; }, eq() { return q; },
        async maybeSingle() {
          if (table === 'photo_storage_settings') return { data: { id: 1, r2_read_enabled: readEnabled } };
          return { data: state === undefined ? null : { r2_state: state } };
        },
      };
      return q;
    },
    storage: {
      from() {
        return {
          async createSignedUrl(path) {
            return supabaseOk ? { data: { signedUrl: 'https://supabase.test/' + path } } : { error: new Error('Object not found') };
          },
        };
      },
    },
  };
}
const fresh = async (opts, r2 = cfg) => {
  // settings are cached per isolate for 60 s; each case needs its own view
  const mod = await import('../supabase/functions/_shared/photo-store.ts?case=' + Math.random());
  return mod.signedPhotoUrl(fakeDb(opts), r2, 'S/D/B/x.jpg');
};
assert.equal((await fresh({ readEnabled: true, state: 'copied' })).source, 'r2');
assert.equal((await fresh({ readEnabled: false, state: 'copied' })).source, 'supabase');
assert.equal((await fresh({ readEnabled: true, state: null })).source, 'supabase');
assert.equal((await fresh({ readEnabled: false, state: 'copied', supabaseOk: false })).source, 'r2', 'falls back to R2 once the Supabase copy is gone');
assert.equal((await fresh({ readEnabled: true, state: 'copied' }, null)).source, 'supabase', 'no R2 keys = old behaviour');
await assert.rejects(fresh({ readEnabled: true, state: null, supabaseOk: false }));
assert.equal((await fresh({ readEnabled: true, state: 'copied' })).expiresIn, 900);

// 4) r2-sync handler with a fake Supabase and a fake R2.
const r2Objects = new Map();
let r2BreakSizeFor = null;
const fakeFetch = async (url, init = {}) => {
  const u = new URL(url);
  assert.equal(u.host, 'acc.r2.cloudflarestorage.com');
  const key = decodeURIComponent(u.pathname.replace('/insx-images/', ''));
  if (init.method === 'PUT') {
    const body = new Uint8Array(init.body);
    r2Objects.set(key, key === r2BreakSizeFor ? body.slice(1) : body);
    return new Response(null, { status: 200 });
  }
  if (init.method === 'HEAD') {
    const obj = r2Objects.get(key);
    return obj ? new Response(null, { status: 200, headers: { 'content-length': String(obj.length) } }) : new Response(null, { status: 404 });
  }
  throw new Error('unexpected ' + init.method);
};

const bucket = new Map([
  ['S/19122569/B1/INSx1_19122569_000001.jpg', new Uint8Array([1, 2, 3])],
  ['S/19122569/B1/INSx2_19122569_000002.jpg', new Uint8Array([4, 5, 6, 7])],
]);
const calls = [];
let settings = { r2_sync_enabled: false, cleanup_enabled: false, sync_batch_size: 500 };
const syncDb = {
  async rpc(name, args) {
    calls.push([name, args]);
    if (name === 'r2_sync_key_ok') return { data: args.k === 'k'.repeat(40) };
    if (name === 'r2_claim') return { data: [...bucket.keys()].map((object_path) => ({ object_path })) };
    if (name === 'r2_mark_copied') return { data: args.p_paths.length };
    if (name === 'r2_cleanup_candidates') return { data: [{ object_path: 'S/19122569/B1/INSx1_19122569_000001.jpg', file_size: 3 }] };
    if (name === 'r2_mark_supabase_deleted') return { data: args.p_paths.length };
    if (name === 'r2_sync_status') return { data: { pending: 0 } };
    throw new Error('rpc ' + name);
  },
  from(table) {
    const q = { select() { return q; }, eq() { return q; }, async maybeSingle() { return { data: { id: 1, ...settings } }; } };
    return q;
  },
  storage: {
    from() {
      return {
        async download(path) { const b = bucket.get(path); return b ? { data: new Blob([b], { type: 'image/jpeg' }) } : { error: new Error('nf') }; },
        async remove(paths) { calls.push(['remove', paths]); return { data: paths }; },
      };
    },
  },
};
const src = fs.readFileSync('supabase/functions/r2-sync/index.ts', 'utf8').replace(/^import .*\r?\n/gm, '');
let handler;
const realFetchR2 = {
  ...r2lib,
  r2Put: (c, k, b, t) => r2lib.r2Put(c, k, b, t, fakeFetch),
  r2Head: (c, k) => r2lib.r2Head(c, k, fakeFetch),
};
vm.runInNewContext(stripTypeScriptTypes(src), {
  createClient: () => syncDb,
  ...realFetchR2,
  PHOTO_BUCKET: store.PHOTO_BUCKET,
  loadPhotoSettings: store.loadPhotoSettings,
  Deno: { env: { get: (k) => env[k] }, serve: (fn) => { handler = fn; } },
  Request, Response, Blob, Uint8Array, Date, Math, Number, String, Array, Promise, console,
});
const post = (body, key = 'k'.repeat(40)) =>
  handler(new Request('https://x.test', { method: 'POST', headers: key ? { 'x-cron-key': key } : {}, body: JSON.stringify(body) }));

assert.equal((await post({ action: 'status' }, '')).status, 403);
assert.equal((await post({ action: 'status' }, 'wrong')).status, 403);
assert.equal((await (await post({ action: 'status' })).json()).r2_configured, true);
assert.equal((await (await post({ action: 'cron-sync' })).json()).skipped, 'r2_sync_enabled is off');

// a test batch can be copied while the nightly switch is still off
let res = await (await post({ action: 'sync', batchId: 'B1', limit: 10 })).json();
assert.deepEqual([res.claimed, res.copied, res.failed], [2, 2, 0]);
assert.equal(JSON.stringify(calls.find((c) => c[0] === 'r2_claim')[1]), JSON.stringify({ p_limit: 10, p_batch_id: 'B1' }));
const mark = calls.find((c) => c[0] === 'r2_mark_copied')[1];
assert.deepEqual([...mark.p_paths].sort(), [...bucket.keys()].sort());
assert.equal(r2Objects.get('S/19122569/B1/INSx2_19122569_000002.jpg').length, 4);

// a copy whose size differs in R2 is not marked copied
calls.length = 0; r2Objects.clear(); r2BreakSizeFor = 'S/19122569/B1/INSx2_19122569_000002.jpg';
res = await (await post({ action: 'sync', batchId: 'B1' })).json();
assert.deepEqual([res.copied, res.failed], [1, 1]);
assert.match(res.failures[0].reason, /^R2_SIZE_/);
r2BreakSizeFor = null;

assert.equal((await post({ action: 'sync', batchId: 'bad id;' })).status, 400);

// cleanup: dry run by default, refuses while cleanup_enabled is off, deletes only what R2 holds
r2Objects.set('S/19122569/B1/INSx1_19122569_000001.jpg', new Uint8Array([1, 2, 3]));
calls.length = 0;
res = await (await post({ action: 'cleanup' })).json();
assert.equal(res.dry_run, true); assert.equal(res.would_delete, 1);
assert.ok(!calls.some((c) => c[0] === 'remove'));
assert.equal((await (await post({ action: 'cron-cleanup' })).json()).skipped, 'cleanup_enabled is off');
settings = { ...settings, cleanup_enabled: true };
res = await (await post({ action: 'cron-cleanup' })).json();
assert.equal(res.deleted, 1);
assert.equal(JSON.stringify(calls.find((c) => c[0] === 'remove')[1]), JSON.stringify(['S/19122569/B1/INSx1_19122569_000001.jpg']));
r2Objects.clear(); calls.length = 0;
res = await (await post({ action: 'cron-cleanup' })).json();
assert.equal(res.deleted, 0); assert.equal(res.skipped_not_in_r2, 1);
assert.ok(!calls.some((c) => c[0] === 'remove'), 'never deletes a photo R2 does not hold');

// no R2 keys: copying refuses, status still answers
env.R2_SECRET_ACCESS_KEY = '';
assert.equal((await post({ action: 'sync' })).status, 503);
assert.equal((await post({ action: 'status' })).status, 200);

console.log('photo-storage-r2: ok');
