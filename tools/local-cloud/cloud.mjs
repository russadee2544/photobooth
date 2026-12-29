// Test only: the shop's cloud on this computer. Runs the REAL migrations (Postgres in WebAssembly) and the REAL
// edge function files, with files kept in a folder. Nothing here is shipped, and it never talks to the real cloud.
import { register } from 'node:module';
import { createServer } from 'node:http';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

register('./hooks.mjs', import.meta.url);
const ROOT = join(import.meta.dirname, '..', '..');
const FUNCTIONS = ['postcard', 'redeem-pass', 'admin-pin', 'admin-redeem', 'payment-order'];
// What a Supabase project has before the first migration.
const PROJECT = `
create role anon; create role authenticated; create role service_role bypassrls;
create schema extensions; create schema auth; create schema storage; create schema vault; create schema cron; create schema net;
create extension pgcrypto with schema extensions;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql as 'select null::uuid';
create function auth.role() returns text language sql as 'select null::text';
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[], owner uuid, created_at timestamptz default now(), updated_at timestamptz default now());
create table storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text, owner uuid, metadata jsonb, created_at timestamptz default now());
create function storage.foldername(name text) returns text[] language sql as $$ select string_to_array(name, '/') $$;
create table public.kiosk_sessions (id uuid primary key default gen_random_uuid(), created_at timestamptz default now(), kiosk_mode text, event_name text, layout text);
create table public.transactions (id uuid primary key default gen_random_uuid(), created_at timestamptz default now());
create table public.debts (id uuid primary key default gen_random_uuid(), created_at timestamptz default now());
create view vault.decrypted_secrets as select null::text as name, null::text as decrypted_secret where false;
create function vault.create_secret(a text, b text default null, c text default null) returns uuid language sql as 'select gen_random_uuid()';
create table cron.job (jobid bigint, jobname text);
create function cron.schedule(a text, b text, c text) returns bigint language sql as 'select 1::bigint';
create function cron.unschedule(a text) returns boolean language sql as 'select true';
create function net.http_post(url text, headers jsonb default null, body jsonb default null, timeout_milliseconds int default null) returns bigint language sql as 'select 1::bigint';`;
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET,PUT,POST,OPTIONS', 'access-control-allow-headers': '*' };

export async function openCloud({ dir = null, origin }) {
  const db = new PGlite({ dataDir: dir ? join(dir, 'db') : undefined, extensions: { pgcrypto } });
  const fresh = !(await db.query("select 1 from pg_roles where rolname = 'service_role'")).rows.length;
  if (fresh) {
    await db.exec(PROJECT);
    for (const file of (await readdir(join(ROOT, 'supabase/migrations'))).filter((f) => f.endsWith('.sql')).sort()) {
      const sql = (await readFile(join(ROOT, 'supabase/migrations', file), 'utf8')).replace(/create extension if not exists pg_(cron|net)[^;]*;/gi, '');
      try { await db.exec(sql); } catch (error) { throw new Error(`${file}: ${error.message}`); }
    }
  }
  const store = join(dir ?? join(process.env.TEMP ?? '/tmp', `local-cloud-${randomUUID()}`), 'files');
  const key = randomBytes(32), sign = (text) => createHmac('sha256', key).update(text).digest('hex');
  const path = (bucket, name) => { if (!/^[\w-]+(\/[\w.-]+)+$/.test(`${bucket}/${name}`) || name.includes('..')) throw new Error('bad name'); return join(store, bucket, name); };
  const save = async (bucket, name, bytes, type) => { const f = path(bucket, name); await mkdir(dirname(f), { recursive: true }); await writeFile(f, bytes, { flag: 'wx' }); await writeFile(`${f}.type`, type); };
  const params = new Map();        // function name -> argument types, for json and uuid[]
  async function rpc(name, args = {}) {
    try {
      if (!params.has(name)) params.set(name, (await db.query("select proretset, prorettype::regtype::text as ret from pg_proc where proname = $1 and pronamespace = 'public'::regnamespace", [name])).rows[0]);
      const info = params.get(name), keys = Object.keys(args);
      const list = keys.map((k, i) => `${k} => $${i + 1}`).join(', ');
      const { rows } = await db.query(`select * from public.${name}(${list})`, keys.map((k) => args[k]));
      return { data: info.proretset ? rows : rows[0]?.[name] ?? null, error: null };
    } catch (error) { return { data: null, error: { message: error.message } }; }
  }
  const attempt = async (fn) => { try { return { data: await fn(), error: null }; } catch (error) { return { data: null, error }; } };
  const url = (kind, bucket, name, until) => `${origin}/storage/v1/object/${kind}/${bucket}/${name}?until=${until}&token=${sign(`${kind}:${bucket}/${name}:${until}`)}`;
  const bucket = (b) => ({
    upload: (name, bytes, o) => attempt(() => save(b, name, bytes, o.contentType)),
    remove: (names) => attempt(async () => { for (const n of names) { await rm(path(b, n), { force: true }); await rm(`${path(b, n)}.type`, { force: true }); } }),
    createSignedUrl: (name, s) => attempt(async () => { await stat(path(b, name)); return { signedUrl: url('sign', b, name, Date.now() + s * 1000) }; }),
    createSignedUploadUrl: (name) => attempt(async () => ({ signedUrl: url('upload', b, name, Date.now() + 7200_000) })),
    info: (name) => attempt(async () => ({ size: (await stat(path(b, name))).size, contentType: await readFile(`${path(b, name)}.type`, 'utf8') })),
  });
  globalThis.__localCloud = { rpc, bucket };
  let served = null;
  globalThis.Deno = { env: { get: (k) => ({ SUPABASE_URL: origin, SUPABASE_SERVICE_ROLE_KEY: 'local', STRIPE_SECRET_KEY: 'pretend', STRIPE_BILLING_EMAIL: 'local@example.test' })[k] }, serve: (fn) => { served = fn; } };
  globalThis.EdgeRuntime = { waitUntil: (p) => { Promise.resolve(p).catch(() => {}); } };
  const functions = {};
  for (const name of FUNCTIONS) {
    served = null;
    const mod = await import(`${pathToFileURL(join(ROOT, 'supabase/functions', name, 'index.ts')).href}?${randomUUID()}`).catch((e) => { if (name === 'payment-order') return null; throw e; });
    if (mod) functions[name] = served ?? mod.default.fetch;
  }

  async function handle(req, res) {        // answers /functions/v1/* and /storage/v1/*; false = not ours
    const u = new URL(req.url, origin), fn = /^\/functions\/v1\/([\w-]+)$/.exec(u.pathname)?.[1];
    if (fn) {
      if (!functions[fn]) { res.writeHead(404, CORS); res.end('{"error":"not_local"}'); return true; }
      const chunks = []; for await (const c of req) chunks.push(c);
      const reply = await functions[fn](new Request(u, { method: req.method, headers: Object.entries(req.headers).filter(([, v]) => typeof v === 'string'), body: ['GET', 'HEAD', 'OPTIONS'].includes(req.method) ? undefined : Buffer.concat(chunks) }))
        .catch((e) => { console.error(fn, e); return Response.json({ error: 'crash' }, { status: 500 }); });
      res.writeHead(reply.status, Object.fromEntries(reply.headers)); res.end(Buffer.from(await reply.arrayBuffer())); return true;
    }
    const m = /^\/storage\/v1\/object\/(sign|upload)\/([\w-]+)\/(.+)$/.exec(u.pathname);
    if (!m) return false;
    if (req.method === 'OPTIONS') { res.writeHead(204, CORS); res.end(); return true; }
    const [, kind, b, name] = m, until = u.searchParams.get('until');
    if (u.searchParams.get('token') !== sign(`${kind}:${b}/${name}:${until}`) || Number(until) < Date.now()) { res.writeHead(400, CORS); res.end(); return true; }
    if (kind === 'upload' && req.method === 'PUT') {
      const chunks = []; let size = 0; for await (const c of req) { size += c.length; if (size <= 52428800) chunks.push(c); }
      if (size > 52428800) { res.writeHead(413, CORS); res.end(); return true; }
      const { error } = await attempt(() => save(b, name, Buffer.concat(chunks), req.headers['content-type'] ?? '')); res.writeHead(error ? 409 : 200, CORS); res.end('{}'); return true;
    }
    try {
      const file = path(b, name), { size } = await stat(file), type = await readFile(`${file}.type`, 'utf8'), r = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
      const start = r ? +r[1] : 0, end = r && r[2] ? Math.min(+r[2], size - 1) : size - 1;
      res.writeHead(r ? 206 : 200, { ...CORS, 'content-type': type, 'accept-ranges': 'bytes', 'content-length': end - start + 1, ...(r && { 'content-range': `bytes ${start}-${end}/${size}` }) });
      createReadStream(file, { start, end }).pipe(res);
    } catch { res.writeHead(404, CORS); res.end(); }
    return true;
  }

  // A made-up shop: one booth, one package and codes with known letters.
  async function seedBooth({ codes = {} } = {}) {
    const ws = randomUUID(), kiosk = randomUUID(), pack = randomUUID();
    await db.exec(`insert into public.workspaces (id, name) values ('${ws}', 'ทดสอบ');`);
    await db.query('insert into public.kiosks (id, workspace_id, name, status, operating_mode) values ($1, $2, $3, \'active\', \'redeem\')', [kiosk, ws, 'ตู้ทดสอบ']);
    await db.query("insert into public.booth_packages (id, workspace_id, name, booth_kind, prints_per_set, price_minor) values ($1, $2, 'ทดสอบ', 'receipt', 1, 100)", [pack, ws]);
    for (const [kind, price] of [['1', 1900], ['2', 1900], ['5', 3500], ['unlimited', 9900]]) await db.query('insert into public.booth_pass_offers (package_id, quota_kind, price_minor) values ($1, $2, $3)', [pack, kind, price]);
    const credential = (await db.query('select credential_token from public.provision_kiosk_device($1)', [kiosk])).rows[0].credential_token;
    for (const [code, limit] of Object.entries(codes)) await addCode({ ws, kiosk, pack }, code, limit);
    return { ws, kiosk, pack, credential };
  }
  const addCode = async ({ ws, kiosk, pack }, code, limit) => (await db.query(`insert into public.redeem_print_passes (workspace_id, kiosk_id, package_id, code_digest, code_hint, quota_kind, print_limit, copies_per_print, code_expires_at)
    values ($1, $2, $3, extensions.hmac(convert_to($4::text, 'UTF8'), (select secret from app_private.redeem_code_key), 'sha256'), left($4, 1) || '••••', case when $5::int is null then 'unlimited' else 'limited' end, $5, 1, now() + interval '90 days') returning id`, [ws, kiosk, pack, code, limit])).rows[0].id;
  return { db, fresh, rpc, functions, handle, seedBooth, addCode, files: store, close: () => db.close() };
}
export const listen = (handler, port, host) => new Promise((ok) => { const s = createServer(handler); s.listen(port, host, () => ok(s)); });
