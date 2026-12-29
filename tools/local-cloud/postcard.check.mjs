// node --test tools/local-cloud/postcard.check.mjs   Worst cases of the postcard queue on the real SQL and edge function.
import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { openCloud, listen } from './cloud.mjs';
let cloud, server, origin, booth, n = 0; const base = new Map();
before(async () => {
  let handler = (req, res) => { res.writeHead(503); res.end(); };
  server = await listen((q, r) => handler(q, r), 0, '127.0.0.1');
  origin = `http://127.0.0.1:${server.address().port}`;
  cloud = await openCloud({ origin });
  handler = async (q, r) => { if (!await cloud.handle(q, r)) { r.writeHead(404); r.end(); } };
  booth = await cloud.seedBooth();
});
after(async () => { server.close(); server.closeAllConnections(); await cloud.close(); });

const jpeg = (w, h) => { const b = Buffer.alloc(64); b.set([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255]); return b; };
const kiosk = async (body, b = booth, extra = {}) => { const r = await fetch(`${origin}/functions/v1/postcard`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-kiosk-credential': b.credential, ...extra }, body: JSON.stringify({ kioskId: b.kiosk, ...body }) }); return { http: r.status, ...await r.json() }; };
const phone = async (token, op, body, type = 'application/json') => { const r = await fetch(`${origin}/functions/v1/postcard`, { method: 'POST', headers: { 'content-type': type, 'x-card-token': token, 'x-card-op': op }, body: Buffer.isBuffer(body) ? body : JSON.stringify(body ?? {}) }); return { http: r.status, ...await r.json() }; };
const card = async (cardId) => { const r = await fetch(`${origin}/functions/v1/postcard`, { method: 'POST', headers: { 'x-card-op': 'card' }, body: JSON.stringify({ cardId }) }); return { http: r.status, ...await r.json() }; };
const newCode = async (limit = 1, b = booth) => { const code = `T${'ABCDEFGHJK'[n % 10]}${'ABCDEFGHJK'[Math.floor(n++ / 10)]}42`; base.set(await cloud.addCode(b, code, limit), 0); return code; };
const claim = async (code, b = booth) => (await cloud.functions['redeem-pass'](new Request(`${origin}/x`, { method: 'POST', headers: { 'x-kiosk-credential': b.credential }, body: JSON.stringify({ operation: 'claim', kioskId: b.kiosk, code }) }))).json();
const open = (pass, channel = 'phone', b = booth) => kiosk({ operation: 'open', channel, frame: 'classic', passId: pass?.passId, sessionToken: pass?.sessionToken }, b);
const row = async (passId) => { const { u, r } = (await cloud.db.query('select used_prints u, reserved_prints r from redeem_print_passes where id = $1', [passId])).rows[0]; return { u: u - base.get(passId), r }; };
const sql = (q, p) => cloud.db.query(q, p);
const finish = async (token) => { await phone(token, 'photo', jpeg(1240, 850), 'image/jpeg'); return phone(token, 'send', jpeg(1240, 1748), 'image/jpeg'); };
const print = async (result = 'printed', b = booth) => { const { job } = await kiosk({ operation: 'next' }, b); return { job, rep: job && await kiosk({ operation: 'report', ticketId: job.ticketId, jobId: job.jobId, result }, b) }; };
const make = async (limit = 1, channel = 'phone') => { const pass = await claim(await newCode(limit)); assert.ok(pass.passId, JSON.stringify(pass)); const t = await open(pass, channel); assert.ok(t.token, JSON.stringify(t)); return { pass, ...t }; };

test('normal phone card: right held, booth free at once, used only when printed', async () => {
  const t = await make(1);
  assert.deepEqual(await row(t.pass.passId), { u: 0, r: 1 });
  assert.ok((await claim(await newCode(1))).passId, 'next customer can enter a code');
  await sql('update redeem_print_passes set session_digest = null, session_until = null');
  assert.equal((await phone(t.token, 'send', jpeg(1240, 1748), 'image/jpeg')).error, 'no_photo');
  assert.equal((await finish(t.token)).status, 'queued');
  assert.deepEqual(await row(t.pass.passId), { u: 0, r: 1 });
  const { job, rep } = await print();
  assert.equal(job.ticketId, t.ticketId); assert.equal((await fetch(job.url)).status, 200); assert.equal(rep.status, 'printed');
  assert.deepEqual(await row(t.pass.passId), { u: 1, r: 0 });
  await kiosk({ operation: 'report', ticketId: job.ticketId, jobId: job.jobId, result: 'printed' });
  assert.deepEqual(await row(t.pass.passId), { u: 1, r: 0 }, 'reported twice, counted once');
});
test('same code again: same card and work, old link dead, right held once', async () => {
  const pass = await claim(await newCode(1)); const code = await sql('select 1'); void code;
  const a = await open(pass); await phone(a.token, 'photo', jpeg(1240, 850), 'image/jpeg');
  await sql("update redeem_print_passes set session_digest = extensions.digest('again', 'sha256'), session_until = now() + interval '5 minutes' where id = $1", [pass.passId]);
  const b = await open({ passId: pass.passId, sessionToken: 'again' });
  assert.equal(b.ticketId, a.ticketId); assert.equal(b.resumed, true);
  assert.equal((await phone(a.token, 'view')).error, 'link_invalid');
  assert.ok((await phone(b.token, 'view')).photo); assert.deepEqual(await row(pass.passId), { u: 0, r: 1 });
  await finish(b.token);
  await sql("update redeem_print_passes set session_digest = extensions.digest('again', 'sha256'), session_until = now() + interval '5 minutes' where id = $1", [pass.passId]);
  assert.equal((await open({ passId: pass.passId, sessionToken: 'again' })).waiting, true, 'already sent: told the queue, no second card');
  await print();
  assert.equal((await open({ passId: pass.passId, sessionToken: 'again' })).error, 'quota_exhausted');
  await sql('update redeem_print_passes set session_digest = null, session_until = null');
});
test('a receipt print cannot use the right a card holds', async () => {
  const t = await make(1, 'booth');
  const { data } = await cloud.rpc('reserve_kiosk_print', { p_kiosk_id: booth.kiosk, p_pass_id: t.pass.passId, p_session_token: t.pass.sessionToken, p_job_id: crypto.randomUUID(), p_asset_sha256: 'a'.repeat(64) });
  assert.doesNotMatch(JSON.stringify(data ?? ''), /"reserved"/);
  await kiosk({ operation: 'leave', ticketId: t.ticketId }); assert.deepEqual(await row(t.pass.passId), { u: 0, r: 0 });
  await sql('update redeem_print_passes set session_digest = null, session_until = null');
});
test('left alone 30 minutes: right returned once', async () => {
  const t = await make(1); await sql("update postcard_tickets set hold_until = now() - interval '1 second' where id = $1", [t.ticketId]);
  assert.equal((await phone(t.token, 'view')).status, 'expired'); await kiosk({ operation: 'board' });
  assert.deepEqual(await row(t.pass.passId), { u: 0, r: 0 }); assert.equal((await phone(t.token, 'photo', jpeg(1240, 850), 'image/jpeg')).error, 'closed');
});
test('nothing came out: back in the queue. Unknown: staff decide, never printed again by itself', async () => {
  const t = await make(1); await finish(t.token);
  assert.equal((await print('retry')).rep.status, 'queued');
  const again = await print('unsure'); assert.equal(again.rep.status, 'check');
  assert.equal((await kiosk({ operation: 'next' })).job, null); assert.deepEqual(await row(t.pass.passId), { u: 0, r: 1 });
  assert.equal((await kiosk({ operation: 'decide', ticketId: t.ticketId, action: 'came_out' })).http, 401, 'needs the PIN');
  await sql("select public.postcard_decide($1, $2, 'came_out')", [booth.kiosk, t.ticketId]); await sql("select public.postcard_decide($1, $2, 'cancel')", [booth.kiosk, t.ticketId]);
  assert.deepEqual(await row(t.pass.passId), { u: 1, r: 0 });
});
test('booth loses power while printing: check, not a second print; late report still counts once', async () => {
  const t = await make(1); await finish(t.token); const { job } = await kiosk({ operation: 'next' });
  assert.equal((await kiosk({ operation: 'next' })).busy, true, 'one card at a time');
  await sql("update postcard_tickets set lease_until = now() - interval '1 second' where id = $1", [t.ticketId]);
  assert.equal((await phone(t.token, 'view')).status, 'check'); assert.equal((await kiosk({ operation: 'next' })).job, null);
  assert.equal((await kiosk({ operation: 'report', ticketId: job.ticketId, jobId: job.jobId, result: 'printed' })).status, 'printed');
  assert.deepEqual(await row(t.pass.passId), { u: 1, r: 0 });
});
test('order: booth card first, then phones by sending time; counts shown', async () => {
  const a = await make(1), b = await make(1), c = await make(1, 'booth');
  await finish(a.token); await finish(b.token); await finish(c.token);
  assert.equal((await phone(b.token, 'view')).ahead, 2); assert.equal((await phone(c.token, 'view')).ahead, 0);
  const got = []; for (let i = 0; i < 3; i++) got.push((await print()).job.ticketId);
  assert.deepEqual(got, [c.ticketId, a.ticketId, b.ticketId]);
  await sql('update redeem_print_passes set session_digest = null, session_until = null');
});
test('send pressed many times at once: one card', async () => {
  const t = await make(1); await phone(t.token, 'photo', jpeg(1240, 850), 'image/jpeg');
  const all = await Promise.all([1, 2, 3, 4].map(() => phone(t.token, 'send', jpeg(1240, 1748), 'image/jpeg')));
  assert.ok(all.every((r) => r.status === 'queued')); assert.equal((await print()).rep.status, 'printed'); assert.equal((await print()).job, null);
});
const pay = async (body) => (await cloud.functions['payment-order'](new Request(`${origin}/x`, { method: 'POST', headers: { 'x-kiosk-credential': booth.credential }, body: JSON.stringify({ kioskId: booth.kiosk, ...body }) }))).json();
const freeBooth = () => sql('update redeem_print_passes set session_digest = null, session_until = null');
test('codes do not cross over: receipt codes make no postcard, postcard codes no receipt', async () => {
  for (const limit of [2, 5, null]) { const pass = await claim(await newCode(limit)); assert.equal((await open(pass)).error, 'receipt_code'); assert.deepEqual(await row(pass.passId), { u: 0, r: 0 }); await freeBooth(); }
  const reserve = async (pass) => cloud.rpc('reserve_kiosk_print', { p_kiosk_id: booth.kiosk, p_pass_id: pass.passId, p_session_token: pass.sessionToken, p_job_id: crypto.randomUUID(), p_asset_sha256: 'a'.repeat(64) });
  const card1 = await claim(await newCode(1)); assert.match((await reserve(card1)).error.message, /postcard_code/); assert.deepEqual(await row(card1.passId), { u: 0, r: 0 }, 'nothing lost'); await freeBooth();
  const slip = await claim(await newCode(2)), ok = await reserve(slip); assert.equal(ok.error, null); assert.equal(ok.data.error, undefined, 'receipts work as before'); assert.deepEqual(await row(slip.passId), { u: 0, r: 1 }); await freeBooth();
});
test('PromptPay: postcard is 19 baht for one card; receipt offers unchanged', async () => {
  assert.deepEqual((await pay({ operation: 'offers' })).offers.map((o) => [o.quotaKind, o.priceMinor]), [['2', 1900], ['5', 3500], ['unlimited', 9900]]);
  const [offer, ...more] = (await pay({ operation: 'offers', item: 'postcard' })).offers; assert.equal(more.length, 0); assert.deepEqual([offer.quotaKind, offer.priceMinor, offer.copies], ['1', 1900, 1]);
  const order = await pay({ operation: 'create', packageId: offer.packageId, quotaKind: '1' }); assert.equal(order.amountMinor, 1900); assert.ok(order.qr.data);
  const { rows: [{ intent }] } = await sql('select stripe_payment_intent_id intent from payment_orders where id = $1', [order.orderId]); await cloud.rpc('fulfill_payment_order', { p_intent: intent }); await cloud.rpc('fulfill_payment_order', { p_intent: intent });
  const paid = await pay({ operation: 'status', orderId: order.orderId }); assert.equal(paid.status, 'paid'); const pass = await claim(paid.code); assert.equal(pass.printLimit, 1); base.set(pass.passId, 0);
  const t = await open(pass); await finish(t.token); await print(); assert.deepEqual(await row(pass.passId), { u: 1, r: 0 }); assert.equal((await claim(paid.code)).error, 'code_unavailable', 'one card only');
});
test('replacement of a card counted as printed: first in the queue, free, any number of times, 1 hour only', async () => {
  const decide = (id, action) => sql('select public.postcard_decide($1, $2, $3) d', [booth.kiosk, id, action]).then((r) => r.rows[0].d);
  const history = async () => (await cloud.rpc('postcard_history', { p_kiosk_id: booth.kiosk })).data.cards.map((c) => c.ticketId);
  const a = await make(1); await finish(a.token); await print(); const used = { u: 1, r: 0 }; assert.deepEqual(await row(a.pass.passId), used); assert.ok((await history()).includes(a.ticketId));
  const b = await make(1); await finish(b.token);
  assert.equal((await kiosk({ operation: 'history' })).http, 401, 'pictures need the PIN'); assert.equal((await kiosk({ operation: 'decide', ticketId: a.ticketId, action: 'reprint' })).http, 401);
  assert.equal((await decide(a.ticketId, 'reprint')).status, 'queued'); assert.equal((await decide(a.ticketId, 'reprint')).error, 'not_possible', 'pressed twice, one card');
  await sql("update postcard_tickets set printed_at = now() - interval '3 days' where id = $1", [a.ticketId]); assert.equal((await phone(b.token, 'view')).ahead, 1);
  assert.ok(!(await cloud.rpc('postcard_due', {})).data.some((d) => d.id === a.ticketId), 'files stay while it waits, however long the paper is out');
  assert.equal((await print('retry')).job.ticketId, a.ticketId, 'before other customers'); assert.equal((await print('unsure')).job.ticketId, a.ticketId); assert.equal((await decide(a.ticketId, 'reprint')).status, 'queued');
  assert.equal((await print()).job.ticketId, a.ticketId); assert.deepEqual(await row(a.pass.passId), used, 'the code is not charged again');
  await decide(a.ticketId, 'reprint'); assert.equal((await decide(a.ticketId, 'cancel')).status, 'printed'); assert.deepEqual(await row(a.pass.passId), used, 'and not given back either');
  await decide(a.ticketId, 'reprint'); await print('unsure'); assert.equal((await decide(a.ticketId, 'came_out')).status, 'printed'); assert.deepEqual(await row(a.pass.passId), used);
  assert.equal((await print()).job.ticketId, b.ticketId); assert.deepEqual(await row(b.pass.passId), used, 'normal cards still count');
  await sql("update postcard_tickets set printed_at = now() - interval '61 minutes' where id = $1", [a.ticketId]); assert.equal((await decide(a.ticketId, 'reprint')).error, 'too_late'); assert.ok(!(await history()).includes(a.ticketId));
  assert.equal((await decide((await make(1)).ticketId, 'reprint')).error, 'not_possible');
});
test('1 hour after printing the files are really deleted; with consent only the print picture; waiting cards keep theirs', async () => {
  const clean = async () => assert.equal((await fetch(`${origin}/functions/v1/postcard`, { method: 'POST', headers: { 'x-card-op': 'clean' } })).status, 200);
  const names = async (id) => (await sql('select photo_name p, print_name f from postcard_tickets where id = $1', [id])).rows[0];
  const there = async (n) => (await fetch((await globalThis.__localCloud.bucket('postcards').createSignedUrl(n, 60)).data?.signedUrl ?? `${origin}/gone`)).status === 200;
  const age = (id, minutes) => sql("update postcard_tickets set printed_at = printed_at - make_interval(mins => $2), keep_until = keep_until - make_interval(mins => $2) where id = $1", [id, minutes]);
  const plain = await make(1), kept = await make(1), waiting = await make(1); await phone(kept.token, 'save', { keep: true });
  await finish(plain.token); await print(); await finish(kept.token); await print(); await finish(waiting.token);
  const a = await names(plain.ticketId), b = await names(kept.ticketId), c = await names(waiting.ticketId);
  for (const t of [plain, kept]) await age(t.ticketId, 55); await clean(); for (const n of [a.p, a.f, b.p, b.f]) assert.ok(await there(n), '55 minutes: all still there');
  for (const t of [plain, kept]) await age(t.ticketId, 6); await sql("update postcard_tickets set sent_at = now() - interval '5 hours' where id = $1", [waiting.ticketId]); await clean();
  assert.deepEqual(await Promise.all([a.p, a.f, b.p, b.f, c.p, c.f].map(there)), [false, false, true, false, true, true]);
  assert.equal((await card(kept.cardId)).http, 200, 'the QR still works for a year'); assert.deepEqual(await names(kept.ticketId), { p: b.p, f: null });
  assert.equal((await print()).rep.status, 'printed');
});
test('wrong files and strangers are refused', async () => {
  const t = await make(1);
  assert.equal((await phone(t.token, 'photo', Buffer.from('not a picture'), 'image/jpeg')).error, 'not_a_jpeg');
  await phone(t.token, 'photo', jpeg(1240, 850), 'image/jpeg');
  assert.equal((await phone(t.token, 'send', jpeg(800, 600), 'image/jpeg')).error, 'bad_picture');
  assert.equal((await phone(t.token, 'clip-start', { type: 'text/html', size: 5 })).error, 'clip_type');
  assert.equal((await phone(t.token, 'clip-start', { type: 'video/mp4', size: 60e6 })).error, 'too_large');
  assert.equal((await phone('0'.repeat(64), 'view')).http, 401);
  assert.equal((await kiosk({ operation: 'next' }, { ...booth, credential: 'x.y' })).http, 401);
  const other = await cloud.seedBooth(); assert.equal((await kiosk({ operation: 'report', ticketId: t.ticketId, jobId: crypto.randomUUID(), result: 'printed' }, other)).error, 'job_not_found');
  assert.equal((await open({ passId: t.pass.passId, sessionToken: 'guess' })).error, 'session_unavailable');
});
test('clip and QR page: only with consent, and removed when the time is over', async () => {
  const t = await make(1); await phone(t.token, 'photo', jpeg(1240, 850), 'image/jpeg');
  const up = await phone(t.token, 'clip-start', { type: 'video/mp4', size: 4 }); assert.equal((await fetch(up.url, { method: 'PUT', headers: { 'content-type': 'video/mp4' }, body: 'clip' })).status, 200);
  const saved = await phone(t.token, 'clip-done', { name: up.name }); assert.equal(await (await fetch(saved.clip)).text(), 'clip');
  await phone(t.token, 'send', jpeg(1240, 1748), 'image/jpeg'); await print();
  assert.equal((await card(t.cardId)).http, 404, 'no tick, no page');
  await sql("update postcard_tickets set keep = true, keep_until = now() + interval '1 year' where id = $1", [t.ticketId]);
  const page = await card(t.cardId); assert.equal(page.http, 200); assert.equal((await fetch(page.clip)).status, 200);
  await sql("update postcard_tickets set keep_until = now() - interval '1 second' where id = $1", [t.ticketId]);
  assert.equal((await card(t.cardId)).http, 404); await make(1); await new Promise((r) => setTimeout(r, 300));
  assert.equal((await fetch(page.clip)).status, 404, 'file really gone');
});
test('free event: no code needed', async () => {
  const t = await open(null, 'phone'); assert.ok(t.token); await finish(t.token); assert.equal((await print()).rep.status, 'printed');
});
test('customers cannot call the database functions', async () => {
  const { rows } = await sql("select count(*)::int n from pg_proc p, unnest(array['anon','authenticated']) r where p.proname like 'postcard\\_%' and has_function_privilege(r, p.oid, 'execute')");
  assert.equal(rows[0].n, 0);
});
