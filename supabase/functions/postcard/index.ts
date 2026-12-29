import '@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from '@supabase/supabase-js';

// Memory postcards (rules: migration 20261228090000_postcards.sql). Three callers:
//   booth program  x-kiosk-credential, JSON {operation, kioskId, ...}
//     open {channel, frame, passId?, sessionToken?} -> card + {token}     next {ticketId?} -> {job: {.., url} | null}
//     report {ticketId, jobId, result}   board   leave {ticketId}
//     decide {ticketId, action}  history   both also need x-admin-capability (PIN)
//   link holder    x-card-token (64 hex), x-card-op: view | save | photo | clip-start | clip-done | clip-remove | send
//   anyone with the printed card   x-card-op: card, JSON {cardId}
//   schedule       x-card-op: clean   removes files whose time is over
const BUCKET = 'postcards';
const PRINT = { width: 1240, height: 1748 };        // A6 at 300 dpi
const MAX_IMAGE = 8 * 1024 * 1024;
const MAX_CLIP = 50 * 1024 * 1024;
const CLIP_TYPES: Record<string, string> = {
  'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm', 'video/3gpp': '3gp',
  'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'audio/wav': 'wav', 'audio/webm': 'weba', 'audio/ogg': 'ogg',
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HEX64 = /^[0-9a-f]{64}$/;
const FRAME = /^[a-z0-9-]{1,40}$/;
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type, x-card-token, x-card-op, apikey, authorization, x-client-info',
  'Access-Control-Max-Age': '600',
};
type Row = Record<string, unknown>;

const admin = createClient(
  Deno.env.get('SUPABASE_URL') ?? '',
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  { auth: { persistSession: false, autoRefreshToken: false } },
);
const files = () => admin.storage.from(BUCKET);
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { ...CORS, 'Cache-Control': 'no-store' } });
const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));
const sha256 = async (data: Uint8Array) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', data)));
const digestOf = (token: string) => sha256(new TextEncoder().encode(token));

async function call(name: string, args: Row): Promise<Row> {
  const { data, error } = await admin.rpc(name, args);
  if (error) { console.error(name, error.message); return { error: 'server_error' }; }
  return (data ?? { error: 'server_error' }) as Row;
}
async function link(name: unknown, seconds = 3600): Promise<string | null> {
  if (typeof name !== 'string' || !name) return null;
  const { data } = await files().createSignedUrl(name, seconds);
  return data?.signedUrl ?? null;
}
const drop = (names: unknown) => {
  const list = (Array.isArray(names) ? names : []).filter((n): n is string => typeof n === 'string');
  if (list.length) EdgeRuntime.waitUntil(files().remove(list).then(() => undefined, () => undefined));
};
// What a page may see: links instead of file names.
async function shown(row: Row, status = 200): Promise<Response> {
  if (row.error && !row.ticketId) return json({ error: row.error }, row.error === 'link_invalid' ? 401 : row.error === 'server_error' ? 502 : 409);
  drop(row.drop);
  const { photo, clip, drop: _drop, ...rest } = row;
  return json({ ...rest, photo: await link(photo), clip: await link(clip) }, row.error ? 409 : status);
}

function jpegSize(b: Uint8Array): { width: number; height: number } | null {
  if (b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff) return null;
  for (let i = 2; i + 9 < b.length;) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1];
    if (marker === 0xff) { i++; continue; }
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: b[i + 5] * 256 + b[i + 6], width: b[i + 7] * 256 + b[i + 8] };
    }
    i += 2 + b[i + 2] * 256 + b[i + 3];
  }
  return null;
}
async function readJpeg(request: Request): Promise<{ bytes: Uint8Array; width: number; height: number } | Response> {
  if (Number(request.headers.get('content-length') ?? '0') > MAX_IMAGE) return json({ error: 'too_large' }, 413);
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > MAX_IMAGE) return json({ error: 'too_large' }, 413);
  const size = jpegSize(bytes);
  return size ? { bytes, ...size } : json({ error: 'not_a_jpeg' }, 415);
}
const body = async (request: Request): Promise<Row> => { try { const v = await request.json(); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };

async function purge() {
  const { data } = await admin.rpc('postcard_due', {});
  const due = (data ?? []) as Array<{ id: string; names: string[] }>;
  if (!due.length) return;
  const names = due.flatMap((d) => d.names);
  if (names.length) { const { error } = await files().remove(names); if (error) return; }
  await admin.rpc('postcard_purged', { p_ids: due.map((d) => d.id) });
}

async function pinOk(request: Request, kioskId: string): Promise<boolean> {
  const { data } = await admin.rpc('verify_kiosk_admin_capability', { p_kiosk_id: kioskId, p_capability_token: request.headers.get('x-admin-capability') ?? '' });
  return data === true;
}

// ---- booth program ---------------------------------------------------------------------------------
async function kiosk(request: Request): Promise<Response> {
  const input = await body(request);
  const kioskId = String(input.kioskId ?? '');
  if (!UUID.test(kioskId)) return json({ error: 'invalid_request' }, 400);
  const { data: device } = await admin.rpc('authenticate_kiosk_device', { p_token: request.headers.get('x-kiosk-credential') });
  if ((device as Array<{ kiosk_id: string }> | null)?.[0]?.kiosk_id !== kioskId) return json({ error: 'device_unauthorized' }, 401);
  const ticketId = typeof input.ticketId === 'string' && UUID.test(input.ticketId) ? input.ticketId : null;

  switch (input.operation) {
    case 'open': {
      const channel = input.channel, frame = String(input.frame ?? '');
      const passId = typeof input.passId === 'string' ? input.passId : null;
      if ((channel !== 'phone' && channel !== 'booth') || !FRAME.test(frame) || (passId && !UUID.test(passId))) return json({ error: 'invalid_request' }, 400);
      const token = hex(random(32));
      const cardId = Array.from(random(24), (b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b & 31]).join('');
      const row = await call('postcard_open', {
        p_kiosk_id: kioskId, p_pass_id: passId, p_session_token: typeof input.sessionToken === 'string' ? input.sessionToken : null,
        p_channel: channel, p_token_digest: await digestOf(token), p_card_id: cardId, p_frame: frame,
      });
      EdgeRuntime.waitUntil(purge().catch(() => undefined));
      if (row.error) return json({ error: row.error }, 409);
      return json(row.waiting ? { waiting: true, no: row.no, status: row.status, ahead: row.ahead } : { ...row, photo: undefined, clip: undefined, token });
    }
    case 'next': {
      const row = await call('postcard_next', { p_kiosk_id: kioskId, p_ticket_id: ticketId });
      const job = row.job as Row | null | undefined;
      if (!job) return json(row.error ? { error: row.error } : { job: null, busy: !!row.busy });
      const { print, ...rest } = job;
      return json({ job: { ...rest, url: await link(print, 600) } });
    }
    case 'report': {
      const jobId = String(input.jobId ?? ''), result = String(input.result ?? '');
      if (!ticketId || !UUID.test(jobId) || !['printed', 'retry', 'unsure', 'printing'].includes(result)) return json({ error: 'invalid_request' }, 400);
      const row = await call('postcard_report', { p_kiosk_id: kioskId, p_ticket_id: ticketId, p_job_id: jobId, p_result: result });
      return json(row.error ? { error: row.error } : { status: row.status, no: row.no }, row.error ? 409 : 200);
    }
    case 'board': return json(await call('postcard_board', { p_kiosk_id: kioskId }));
    case 'history': {       // customers' pictures: staff only
      if (!await pinOk(request, kioskId)) return json({ error: 'admin_capability_required' }, 401);
      const row = await call('postcard_history', { p_kiosk_id: kioskId });
      EdgeRuntime.waitUntil(purge().catch(() => undefined));
      if (row.error) return json({ error: row.error }, 502);
      const cards = await Promise.all((row.cards as Row[]).map(async ({ print, ...card }) => ({ ...card, url: await link(print, 900) })));
      return json({ success: true, cards });
    }
    case 'leave':
    case 'decide': {
      const action = input.operation === 'leave' ? 'leave' : String(input.action ?? '');
      if (!ticketId || (input.operation === 'decide' && !['came_out', 'reprint', 'cancel'].includes(action))) return json({ error: 'invalid_request' }, 400);
      if (action !== 'leave' && !await pinOk(request, kioskId)) return json({ error: 'admin_capability_required' }, 401);
      const row = await call('postcard_decide', { p_kiosk_id: kioskId, p_ticket_id: ticketId, p_action: action });
      return json(row.error ? { error: row.error } : { success: true, status: row.status }, row.error ? 409 : 200);
    }
  }
  return json({ error: 'invalid_request' }, 400);
}

// ---- link holder -----------------------------------------------------------------------------------
async function holder(request: Request, op: string): Promise<Response> {
  const token = request.headers.get('x-card-token') ?? '';
  if (!HEX64.test(token)) return json({ error: 'link_invalid' }, 401);
  const digest = await digestOf(token);
  const save = (patch: Row) => call('postcard_save', { p_token_digest: digest, p_patch: patch });
  const view = await call('postcard_view', { p_token_digest: digest });
  if (view.error || op === 'view') return shown(view);
  if (view.status !== 'open') return op === 'send' ? shown(view) : shown({ ...view, error: 'closed' });
  const path = (ext: string) => `${view.ticketId}/${hex(random(8))}.${ext}`;

  if (op === 'save') {
    const input = await body(request), patch: Row = {}, draft: Row = {};
    if (Array.isArray(input.texts)) draft.texts = [0, 1, 2].map((i) => String((input.texts as unknown[])[i] ?? '').slice(0, 120));
    if (typeof input.pen === 'boolean') draft.pen = input.pen;
    if (typeof input.keep === 'boolean') patch.keep = input.keep;
    if (typeof input.frame === 'string' && FRAME.test(input.frame)) patch.frame = input.frame;
    return shown(await save({ ...patch, draft }));
  }
  if (op === 'photo') {
    const image = await readJpeg(request);
    if (image instanceof Response) return image;
    const name = path('jpg');
    const { error } = await files().upload(name, image.bytes, { contentType: 'image/jpeg', upsert: false });
    if (error) return json({ error: 'storage_failed' }, 502);
    const row = await save({ photo: name });
    if (row.error) drop([name]);
    return shown(row);
  }
  if (op === 'clip-start') {      // the phone uploads the clip straight to storage
    const input = await body(request), type = String(input.type ?? '').split(';')[0].toLowerCase(), size = Number(input.size);
    if (!CLIP_TYPES[type]) return json({ error: 'clip_type' }, 415);
    if (!(size > 0) || size > MAX_CLIP) return json({ error: 'too_large' }, 413);
    const name = path(CLIP_TYPES[type]);
    const { data, error } = await files().createSignedUploadUrl(name);
    if (error || !data) return json({ error: 'storage_failed' }, 502);
    return json({ name, url: data.signedUrl });
  }
  if (op === 'clip-done') {
    const name = String((await body(request)).name ?? '');
    if (!name.startsWith(`${view.ticketId}/`) || !/^[0-9a-f-]{36}\/[0-9a-f]{16}\.[a-z0-9]{3,4}$/.test(name)) return json({ error: 'invalid_request' }, 400);
    const { data: info } = await files().info(name);
    const type = String(info?.contentType ?? '').split(';')[0].toLowerCase();
    if (!info || !(Number(info.size) > 0) || Number(info.size) > MAX_CLIP || !CLIP_TYPES[type]) { drop([name]); return json({ error: 'clip_type' }, 415); }
    const row = await save({ clip: name, clipType: type });
    if (row.error) drop([name]);
    return shown(row);
  }
  if (op === 'clip-remove') return shown(await save({ clip: null, clipType: null }));
  if (op === 'send') {
    const image = await readJpeg(request);
    if (image instanceof Response) return image;
    if (image.width !== PRINT.width || image.height !== PRINT.height) return json({ error: 'bad_picture' }, 422);
    const name = path('jpg');
    const { error } = await files().upload(name, image.bytes, { contentType: 'image/jpeg', upsert: false });
    if (error) return json({ error: 'storage_failed' }, 502);
    const row = await call('postcard_send', { p_token_digest: digest, p_print_name: name, p_sha256: await sha256(image.bytes) });
    if (!row.accepted) drop([name]);      // sent twice at the same moment: the first one counts
    return shown(row);
  }
  return json({ error: 'invalid_request' }, 400);
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  if (request.headers.get('x-kiosk-credential')) return kiosk(request);
  const op = request.headers.get('x-card-op') ?? '';
  if (op === 'clean') { await purge(); return json({ ok: true }); }      // schedule, every 5 minutes
  if (op !== 'card') return holder(request, op);
  const cardId = String((await body(request)).cardId ?? '');
  if (!/^[a-z0-9]{20,40}$/.test(cardId)) return json({ error: 'not_found' }, 404);
  const card = await call('postcard_card', { p_card_id: cardId });
  if (card.error) return json({ error: card.error }, 404);
  return json({ ...card, photo: await link(card.photo), clip: await link(card.clip) });
});
