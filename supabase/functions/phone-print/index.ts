import '@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from '@supabase/supabase-js';

// Phone prints for sticker frames (see migration 20261215090000_phone_prints.sql).
//
// Kiosk, JSON + x-kiosk-credential (native agent only):
//   {operation:'handoff', kioskId, templateId}  -> {token, expiresAt}      30 minutes to decorate and send
//   {operation:'next', kioskId}                 -> {job: {id, url} | null} claims the oldest waiting print
//   {operation:'done', kioskId, jobId, result: 'printed'|'failed'|'retry'}
// Phone / kiosk page, x-phone-token (64 hex) + x-phone-kind:
//   base   (image)  the frame with the photo, no customer stickers  (kiosk page, once)
//   decor  (JSON)   { stickers: [...] } placed on the kiosk          (kiosk page, again on each change)
//   open   (JSON)   -> {status, base, decor, templateId, expiresAt}  (the phone; marks the link opened)
//   print  (PNG)    the finished picture from the phone, once, same shape as the base -> {status:'queued'}
//   status (JSON)   -> {status, opened}
const BUCKET = 'photobooth';
const MAX_BYTES = 8 * 1024 * 1024;
const HANDOFF_MS = 30 * 60_000;          // owner's choice: 30 minutes to decorate and send
const QUEUE_MS = 24 * 3600_000;          // a sent picture waits up to a day for an idle kiosk
const STALE_PRINTING_MS = 3 * 60_000;    // a claim that never reported goes back to the queue
const MAX_ATTEMPTS = 3;
const MAX_OPEN_PER_HOUR = 120;           // one per sticker-page visit
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HEX64 = /^[0-9a-f]{64}$/;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type, x-phone-token, x-phone-kind, apikey, authorization, x-client-info',
  'Access-Control-Max-Age': '600',
};

const admin = createClient(
  Deno.env.get('SUPABASE_URL') ?? '',
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  { auth: { persistSession: false, autoRefreshToken: false } },
);

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { ...CORS, 'Cache-Control': 'no-store' } });
const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const sha256Hex = async (text: string) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
const publicUrl = (name: string) => `${Deno.env.get('SUPABASE_URL')}/storage/v1/object/public/${BUCKET}/${name}`;
const now = () => new Date().toISOString();

function imageKind(bytes: Uint8Array): { ext: 'jpg' | 'png'; type: string } | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { ext: 'jpg', type: 'image/jpeg' };
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return { ext: 'png', type: 'image/png' };
  return null;
}
function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 24 || String.fromCharCode(...bytes.slice(12, 16)) !== 'IHDR') return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}
async function readImage(request: Request): Promise<{ bytes: Uint8Array; kind: { ext: 'jpg' | 'png'; type: string } } | Response> {
  if (Number(request.headers.get('content-length') ?? '0') > MAX_BYTES) return json({ error: 'too_large' }, 413);
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (!bytes.byteLength) return json({ error: 'empty_body' }, 400);
  if (bytes.byteLength > MAX_BYTES) return json({ error: 'too_large' }, 413);
  const kind = imageKind(bytes);
  if (!kind) return json({ error: 'not_an_image' }, 415);
  return { bytes, kind };
}

// ---- kiosk ------------------------------------------------------------------------------------
async function kioskOperation(request: Request): Promise<Response> {
  const credential = request.headers.get('x-kiosk-credential');
  if (!credential) return json({ error: 'device_not_provisioned' }, 401);
  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { return json({ error: 'invalid_json' }, 400); }
  const kioskId = typeof body.kioskId === 'string' ? body.kioskId : '';
  if (!UUID.test(kioskId)) return json({ error: 'invalid_request' }, 400);
  const { data: device, error: deviceError } = await admin.rpc('authenticate_kiosk_device', { p_token: credential });
  if (deviceError || (device as Array<{ kiosk_id: string }> | null)?.[0]?.kiosk_id !== kioskId) {
    return json({ error: 'device_unauthorized' }, 401);
  }

  if (body.operation === 'handoff') {
    const hourAgo = new Date(Date.now() - 3600_000).toISOString();
    const { count } = await admin.from('phone_prints').select('id', { count: 'exact', head: true })
      .eq('kiosk_id', kioskId).gt('created_at', hourAgo);
    if ((count ?? 0) >= MAX_OPEN_PER_HOUR) return json({ error: 'too_many' }, 429);
    const token = hex(crypto.getRandomValues(new Uint8Array(32)));
    const expiresAt = new Date(Date.now() + HANDOFF_MS).toISOString();
    const templateId = typeof body.templateId === 'string' ? body.templateId.slice(0, 120) : null;
    const { error } = await admin.from('phone_prints').insert({
      token_digest: await sha256Hex(token), kiosk_id: kioskId, template_id: templateId, expires_at: expiresAt,
    });
    if (error) return json({ error: 'handoff_failed' }, 409);
    EdgeRuntime.waitUntil(cleanup());
    return json({ token, expiresAt });
  }

  if (body.operation === 'next') {
    // Claims that never reported go back to the queue (or fail after a few tries).
    const stale = new Date(Date.now() - STALE_PRINTING_MS).toISOString();
    await admin.from('phone_prints').update({ status: 'queued' })
      .eq('kiosk_id', kioskId).eq('status', 'printing').lt('claimed_at', stale).lt('attempts', MAX_ATTEMPTS);
    await admin.from('phone_prints').update({ status: 'failed' })
      .eq('kiosk_id', kioskId).eq('status', 'printing').lt('claimed_at', stale).gte('attempts', MAX_ATTEMPTS);
    const since = new Date(Date.now() - QUEUE_MS).toISOString();
    const { data: waiting } = await admin.from('phone_prints').select('id, print_name, attempts')
      .eq('kiosk_id', kioskId).eq('status', 'queued').gt('submitted_at', since)
      .order('submitted_at', { ascending: true }).limit(1);
    const job = waiting?.[0];
    if (!job || !job.print_name) return json({ job: null });
    const { data: claimed } = await admin.from('phone_prints')
      .update({ status: 'printing', claimed_at: now(), attempts: (job.attempts ?? 0) + 1 })
      .eq('id', job.id).eq('status', 'queued').select('id');
    if (!claimed?.length) return json({ job: null });
    return json({ job: { id: job.id, url: publicUrl(job.print_name) } });
  }

  if (body.operation === 'done') {
    const jobId = typeof body.jobId === 'string' ? body.jobId : '';
    const result = body.result;
    if (!UUID.test(jobId) || !['printed', 'failed', 'retry'].includes(String(result))) return json({ error: 'invalid_request' }, 400);
    const patch = result === 'printed' ? { status: 'printed', printed_at: now() }
      : result === 'retry' ? { status: 'queued' } : { status: 'failed' };
    const { data } = await admin.from('phone_prints').update(patch)
      .eq('id', jobId).eq('kiosk_id', kioskId).eq('status', 'printing').select('id');
    return json({ ok: !!data?.length });
  }
  return json({ error: 'invalid_request' }, 400);
}

async function cleanup() {
  const old = new Date(Date.now() - 2 * QUEUE_MS).toISOString();
  const { data } = await admin.from('phone_prints').select('id, base_name, print_name').lt('created_at', old).limit(200);
  const names = (data ?? []).flatMap((r) => [r.base_name, r.print_name]).filter(Boolean) as string[];
  if (names.length) await admin.storage.from(BUCKET).remove(names).catch(() => undefined);
  if (data?.length) await admin.from('phone_prints').delete().in('id', data.map((r) => r.id));
}

// ---- phone / kiosk page (token) ------------------------------------------------------------------
async function tokenOperation(request: Request): Promise<Response> {
  const token = request.headers.get('x-phone-token') ?? '';
  const kind = request.headers.get('x-phone-kind') ?? '';
  if (!HEX64.test(token)) return json({ error: 'link_invalid' }, 401);
  const digest = await sha256Hex(token);
  const { data: row } = await admin.from('phone_prints').select('*').eq('token_digest', digest).maybeSingle();
  if (!row) return json({ error: 'link_invalid' }, 401);
  const open = row.status === 'open' && Date.parse(row.expires_at) > Date.now();

  if (kind === 'status') return json({ status: open || row.status !== 'open' ? row.status : 'expired', opened: !!row.opened_at });

  if (kind === 'open') {
    if (row.status === 'open' && !open) return json({ status: 'expired' });
    if (!row.opened_at) await admin.from('phone_prints').update({ opened_at: now() }).eq('id', row.id).is('opened_at', null);
    return json({
      status: row.status, templateId: row.template_id, expiresAt: row.expires_at,
      base: row.base_name ? publicUrl(row.base_name) : null, decor: row.decor ?? {},
    });
  }

  if (kind === 'base') {
    if (!open || row.base_name) return json({ error: 'link_used' }, 409);
    const image = await readImage(request);
    if (image instanceof Response) return image;
    const name = `phone/${row.id}/base_${hex(crypto.getRandomValues(new Uint8Array(8)))}.${image.kind.ext}`;
    const { error } = await admin.storage.from(BUCKET).upload(name, image.bytes, { contentType: image.kind.type, upsert: false });
    if (error) return json({ error: 'storage_failed' }, 502);
    await admin.from('phone_prints').update({ base_name: name }).eq('id', row.id).is('base_name', null);
    return json({ ok: true });
  }

  if (kind === 'decor') {
    if (!open) return json({ error: 'link_used' }, 409);
    let input: Record<string, unknown>;
    try { input = JSON.parse(await request.text()); } catch { return json({ error: 'invalid_json' }, 400); }
    const n = (v: unknown, lo: number, hi: number) => Math.max(lo, Math.min(hi, Number(v) || 0));
    const stickers = (Array.isArray(input.stickers) ? input.stickers : []).slice(0, 30)
      .filter((s) => s && typeof s.url === 'string' && /^\/stickers\/[a-z0-9_-]+\/[a-z0-9_.-]+\.png$/i.test(s.url))
      .map((s) => ({ url: s.url, x: n(s.x, -4000, 8000), y: n(s.y, -4000, 8000), width: n(s.width, 1, 8000),
        height: n(s.height, 1, 8000), rotation: n(s.rotation, -360, 360) }));
    const canvas = input.canvas && typeof input.canvas === 'object' ? input.canvas as Record<string, unknown> : {};
    const decor = {
      canvas: { width: Math.round(n(canvas.width, 1, 4000)), height: Math.round(n(canvas.height, 1, 8000)) },
      stickers, stickerSet: typeof input.stickerSet === 'string' ? input.stickerSet.replace(/[^a-z0-9_-]/gi, '').slice(0, 40) : '',
    };
    await admin.from('phone_prints').update({ decor }).eq('id', row.id);
    return json({ ok: true });
  }

  if (kind === 'print') {
    if (!open) return json({ error: row.status === 'open' ? 'expired' : 'link_used' }, 409);
    if (!row.base_name) return json({ error: 'not_ready' }, 409);
    const image = await readImage(request);
    if (image instanceof Response) return image;
    // Only a picture shaped like the frame (PNG from the phone page), never anything bigger than a receipt needs.
    const size = image.kind.ext === 'png' ? pngSize(image.bytes) : null;
    const canvas = (row.decor?.canvas ?? {}) as { width?: number; height?: number };
    const want = canvas.width && canvas.height ? canvas.height / canvas.width : null;
    if (!size || size.width < 300 || size.width > 1400 || (want && Math.abs(size.height / size.width - want) > 0.03)) {
      return json({ error: 'bad_picture' }, 422);
    }
    const { data: claimed } = await admin.from('phone_prints').update({ status: 'queued', submitted_at: now() })
      .eq('id', row.id).eq('status', 'open').select('id');
    if (!claimed?.length) return json({ error: 'link_used' }, 409);
    const name = `phone/${row.id}/print_${hex(crypto.getRandomValues(new Uint8Array(8)))}.png`;
    const { error } = await admin.storage.from(BUCKET).upload(name, image.bytes, { contentType: 'image/png', upsert: false });
    if (error) {
      await admin.from('phone_prints').update({ status: 'open', submitted_at: null }).eq('id', row.id);
      return json({ error: 'storage_failed' }, 502);
    }
    await admin.from('phone_prints').update({ print_name: name }).eq('id', row.id);
    return json({ status: 'queued' });
  }
  return json({ error: 'invalid_request' }, 400);
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  return request.headers.get('x-phone-token') ? tokenOperation(request) : kioskOperation(request);
});
