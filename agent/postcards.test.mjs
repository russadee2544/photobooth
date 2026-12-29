import { describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createJournal } from './jobs.mjs';
import { createPostcards, offersA6 } from './postcards.mjs';

const T = '11111111-1111-4111-8111-111111111111', J = '22222222-2222-4222-8222-222222222222';
const bytes = Buffer.from('card'), sha256 = createHash('sha256').update(bytes).digest('hex');
async function setup(over = {}) {
  const log = [], file = over.file || join(await mkdtemp(join(tmpdir(), 'pc-')), 'j.json');
  const job = { ticketId: T, jobId: J, no: 101, sha256, url: 'https://cloud.test/storage/v1/object/sign/postcards/a/b.jpg?token=1', ...over.job };
  let queue = [job]; const down = { report: false };
  const config = { supabaseUrl: 'https://cloud.test', mode: 'redeem', printerName: 'POS-80', postcard: { enabled: true, phone: true, printerName: 'Inkjet' }, ...over.config };
  const internal = { postcard: vi.fn(async (op, body) => { log.push(op + (body?.result ? ':' + body.result : '')); if (op === 'next') return { job: queue.shift() ?? null }; if (op === 'report') { if (down.report) throw new Error('net'); return { status: 'ok' }; } if (op === 'open') return { token: 'a'.repeat(64), cardId: 'c'.repeat(24), no: 101 }; return {}; }), postcardDecide: vi.fn(async () => ({ success: true })) };
  const printer = { list: async () => ({ printers: [{ name: 'Inkjet' }] }), health: async () => ({ state: 'ready' }), capabilities: async () => ({ valid: true, sizes: [{ width: 413, height: 583 }] }), print: vi.fn(async () => { log.push('PRINT'); return { spooled: true }; }), wait: async () => true, ...over.printer };
  const journal = createJournal(file); await journal.load();
  const clock = { t: 1e9 };
  const pc = createPostcards({ config, internal, isAdmin: () => over.admin ?? true, saveConfig: async (p) => Object.assign(config, p), noteError: () => {}, journal, printer, isIdle: over.isIdle ?? (() => true), now: () => clock.t, fetchFile: async () => new Response(over.body ?? bytes) });
  return { pc, log, config, internal, printer, journal, down, file, clock, requeue: () => { queue = [job]; } };
}
const settle = () => new Promise((r) => setTimeout(r, 60));

describe('postcards', () => {
  it('prints one card and reports it', async () => { const s = await setup(); expect(await s.pc.printOne(T)).toMatchObject({ status: 'printed', no: 101 }); expect(s.log).toEqual(['next', 'PRINT', 'report:printing', 'report:printed']); });
  it('printer off or out of paper: nothing is taken from the queue', async () => { const s = await setup({ printer: { health: async () => ({ state: 'error', detail: 'no_paper' }) } }); expect((await s.pc.printOne()).status).toBe('not_ready'); expect(s.log).toEqual([]); });
  it('proven not printed goes back to the queue', async () => { const s = await setup({ printer: { print: async () => { throw Object.assign(new Error('printer_unavailable'), { notPrinted: true }); } } }); expect((await s.pc.printOne()).status).toBe('not_ready'); expect(s.log.at(-1)).toBe('report:retry'); });
  it('unknown result or a job stuck in Windows asks staff', async () => {
    const a = await setup({ printer: { print: async () => { throw new Error('print_unconfirmed'); } } }); expect((await a.pc.printOne()).status).toBe('check'); expect(a.log.at(-1)).toBe('report:unsure');
    const b = await setup({ printer: { wait: async () => false } }); expect((await b.pc.printOne()).status).toBe('check'); expect(b.log.at(-1)).toBe('report:unsure');
  });
  it('changed picture or foreign link is never printed', async () => {
    const a = await setup({ body: 'other' }); await a.pc.printOne(); expect(a.printer.print).not.toHaveBeenCalled(); expect(a.log.at(-1)).toBe('report:retry');
    const b = await setup({ job: { url: 'https://evil.test/x.jpg' } }); await b.pc.printOne(); expect(b.printer.print).not.toHaveBeenCalled();
  });
  it('internet lost after printing: reported later, printed once', async () => { const s = await setup(); s.down.report = true; expect((await s.pc.printOne()).status).toBe('printed'); s.down.report = false; await s.pc.flush(); expect(s.log.at(-1)).toBe('report:printed'); await s.pc.flush(); expect(s.printer.print).toHaveBeenCalledTimes(1); expect(s.log.filter((x) => x === 'report:printed')).toHaveLength(2); });
  it('power lost while printing: after restart the card is unsure, not printed again', async () => { const a = await setup(); await a.journal.set(J, { ticketId: T, state: 'printing' }); const b = await setup({ file: a.file }); await b.pc.flush(); expect(b.log).toEqual(['report:unsure']); });
  it('phone cards wait until the booth is idle, and pause after a failure', async () => {
    let idle = false; const s = await setup({ isIdle: () => idle }); await s.pc.printerHandlers.printPostcards(); await settle(); expect(s.log).toEqual([]);
    idle = true; await s.pc.printerHandlers.printPostcards(); await settle(); expect(s.log).toContain('report:printed');
    const f = await setup({ printer: { health: async () => ({ state: 'offline' }) } }); f.printer.health = vi.fn(f.printer.health); await f.pc.printerHandlers.printPostcards(); await settle(); expect((await f.pc.printerHandlers.printPostcards()).waiting).toBe('printer'); await settle(); expect(f.printer.health).toHaveBeenCalledTimes(1); f.clock.t += 61000; await f.pc.printerHandlers.printPostcards(); await settle(); expect(f.printer.health).toHaveBeenCalledTimes(2);
  });
  it('staff replacement prints at once, even while a customer uses the booth; a refused one prints nothing', async () => {
    const s = await setup({ isIdle: () => false }); s.internal.postcardDecide.mockResolvedValue({ success: true, status: 'queued' }); await s.pc.deviceHandlers.decidePostcard({ ticketId: T, action: 'reprint' }); await settle(); expect(s.log.at(-1)).toBe('report:printed'); expect(s.printer.print).toHaveBeenCalledTimes(1);
    const n = await setup(); n.internal.postcardDecide.mockResolvedValue({ error: 'too_late' }); expect((await n.pc.deviceHandlers.decidePostcard({ ticketId: T, action: 'reprint' })).error).toBe('too_late'); await settle(); expect(n.printer.print).not.toHaveBeenCalled();
    expect((await (await setup({ admin: false })).pc.deviceHandlers.getPostcardHistory()).error).toBe('admin_capability_required');
  });
  it('only one card at a time', async () => { let free; const s = await setup({ printer: { wait: () => new Promise((r) => { free = r; }) } }); const first = s.pc.printOne(); await vi.waitFor(() => expect(free).toBeTruthy()); expect((await s.pc.printOne()).status).toBe('busy'); free(true); expect((await first).status).toBe('printed'); });
  it('both switches are enforced by the program, not the page', async () => {
    const s = await setup(); const open = s.pc.deviceHandlers.openPostcard, pass = { passId: T, sessionToken: 'x' };
    expect((await open({ channel: 'phone', ...pass })).phoneUrl).toContain('/postcard/#'); expect((await open({ channel: 'phone' })).error).toBe('session_unavailable');
    s.config.postcard.phone = false; expect((await open({ channel: 'phone', ...pass })).error).toBe('phone_off'); expect((await open({ channel: 'booth', ...pass })).phoneUrl).toBeUndefined();
    s.config.postcard.enabled = false; expect((await open({ channel: 'booth', ...pass })).error).toBe('postcard_off'); expect(await s.pc.printerHandlers.printPostcards()).toEqual({ off: true }); expect((await s.pc.printerHandlers.printPostcard({ ticketId: T })).status).toBe('none');
  });
  it('settings need the PIN and an A6 printer', async () => {
    expect((await (await setup({ admin: false })).pc.deviceHandlers.setPostcard({ enabled: false })).error).toBe('admin_capability_required');
    const s = await setup({ config: { postcard: {} }, printer: { capabilities: async (n) => ({ valid: true, sizes: n === 'Slip' ? [{ width: 315, height: 1000 }] : [{ width: 583, height: 413 }] }) } }), set = s.pc.deviceHandlers.setPostcard;
    expect((await set({ enabled: true })).error).toBe('printer_required'); await set({ printerName: 'Slip' }); expect((await set({ enabled: true })).error).toBe('paper_size_missing'); await set({ printerName: 'Inkjet' }); expect(await set({ enabled: true })).toMatchObject({ enabled: true, phone: false });
  });
  it('two printers: switching on needs a receipt printer that is another machine; warns about a grey driver', async () => {
    const make = (printerName, color) => setup({ config: { printerName, postcard: { printerName: 'Inkjet' } }, printer: { capabilities: async () => ({ valid: true, color, sizes: [{ width: 413, height: 583 }] }) } });
    const on = async (...a) => (await make(...a)).pc.deviceHandlers.setPostcard({ enabled: true });
    expect((await on('')).error).toBe('receipt_printer_required'); expect((await on('Inkjet Printer')).error).toBe('same_printer');
    expect(await on('POS-80', false)).toMatchObject({ enabled: true, warning: 'no_color' }); expect((await on('POS-80', true)).warning).toBeUndefined();
  });
  it('A6 match', () => { expect(offersA6([{ width: 400, height: 600 }])).toBe(false); expect(offersA6([{ width: 413, height: 583 }])).toBe(true); });
});
