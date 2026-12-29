// Memory postcards (A6 colour). Separate from receipt printing: own switches, own printer, own journal.
// Cards wait in the server's queue. A picture is printed only after the server hands it out, and the journal
// notes the job BEFORE the printer is touched, so a crash can never print the same card twice.
import { createHash } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { samePrinter } from './two-printers.mjs';

export const CARD_PAPER = { width: 413, height: 583 };      // A6 in hundredths of an inch
const SITE = 'https://photobooth-tau-one.vercel.app';
const UUID = /^[0-9a-f-]{36}$/i;
const BACKOFF_MS = 60_000;                                  // after a failed print, idle printing waits this long
const near = (a, b) => Math.abs(a - b) <= 12;
export const offersA6 = (sizes) => sizes.some((s) => (near(s.width, 413) && near(s.height, 583)) || (near(s.width, 583) && near(s.height, 413)));

export function createPostcards({ config, internal, isAdmin, saveConfig, noteError, journal, printer, isIdle, testDir = '', fetchFile = fetch, now = Date.now }) {
  const settings = () => config.postcard || {};
  const denied = { success: false, error: 'admin_capability_required' };
  const storagePrefix = `${String(config.supabaseUrl || '').replace(/\/+$/, '')}/storage/v1/object/sign/postcards/`;
  const site = () => String(settings().siteUrl || SITE).replace(/\/+$/, '');
  let running = false, current = null, last = null, failedAt = 0;

  async function report(jobId, ticketId, result) {
    const reply = await internal.postcard('report', { ticketId, jobId, result }).catch(() => null);
    return !!reply && (typeof reply.status === 'string' || reply.error === 'job_not_found');
  }
  async function finish(jobId, ticketId, result) {
    await journal.set(jobId, { state: result, unreported: result });
    if (await report(jobId, ticketId, result)) await journal.set(jobId, { unreported: null });
  }
  // Results the server has not heard yet (internet down). After a crash the outcome is unknown: 'unsure'.
  async function flush() {
    if (running) return;
    for (const [jobId, job] of journal.unreported()) {
      const result = job.unreported === 'ambiguous' ? 'unsure' : job.unreported;
      if (await report(jobId, job.ticketId, result)) await journal.set(jobId, { unreported: null });
    }
  }

  async function sendToPrinter(bytes, name) {
    const printerName = testDir ? 'Microsoft Print to PDF' : settings().printerName;   // a test run can never use paper
    const documentName = `postcard-${name}`;
    let printToFile = '';
    if (testDir) { await mkdir(testDir, { recursive: true }); printToFile = join(testDir, `${name}.pdf`); }
    await printer.print({ bytes, ext: 'jpg', printerName, copies: 1, colorPaper: CARD_PAPER, documentName, printToFile });
    return printToFile ? true : { documentName, printerName };
  }

  // One card. ticketId = the card the customer at the booth just made; null = next in the queue.
  // -> printed | busy | none | not_ready (nothing printed, still queued) | offline | check (staff must look)
  async function printOne(ticketId = null) {
    if (running) return { status: 'busy' };
    running = true;
    try {
      const health = testDir ? { state: 'ready' } : await printer.health(settings().printerName).catch(() => ({ state: 'unknown' }));
      if (health.state === 'offline' || health.state === 'error') { failedAt = now(); return { status: 'not_ready', error: health.detail }; }
      const reply = await internal.postcard('next', ticketId ? { ticketId } : {}).catch(() => null);
      if (!reply || reply.error) return { status: 'offline', error: reply?.error || 'network_error' };
      const job = reply.job;
      if (!job) return { status: reply.busy ? 'busy' : 'none' };
      const done = async (result, status, error) => {
        await finish(job.jobId, job.ticketId, result);
        if (error) { failedAt = now(); noteError(`postcard ${job.no}: ${error}`); }
        last = { no: job.no, status, at: now() };
        return { status, no: job.no, ...(error ? { error } : {}) };
      };
      if (!UUID.test(String(job.jobId)) || !UUID.test(String(job.ticketId))) return { status: 'offline', error: 'bad_reply' };
      current = job.no;
      let bytes;
      try {
        if (typeof job.url !== 'string' || !job.url.startsWith(storagePrefix)) throw new Error('bad_link');
        const res = await fetchFile(job.url, { signal: AbortSignal.timeout(40_000) });
        if (!res.ok) throw new Error(`http_${res.status}`);
        bytes = Buffer.from(await res.arrayBuffer());
        if (createHash('sha256').update(bytes).digest('hex') !== job.sha256) throw new Error('picture_changed');
      } catch (error) { return await done('retry', 'not_ready', `download: ${error.message}`); }

      await journal.set(job.jobId, { ticketId: job.ticketId, state: 'printing' });
      let sent;
      try { sent = await sendToPrinter(bytes, `${job.no}-${job.jobId.slice(0, 8)}`); }
      catch (error) {
        return error?.notPrinted ? await done('retry', 'not_ready', error.message) : await done('unsure', 'check', error?.message || 'print_unconfirmed');
      }
      if (sent !== true) {
        await report(job.jobId, job.ticketId, 'printing');        // still ours while the paper moves
        if (!await printer.wait({ ...sent, seconds: 120 }).catch(() => false)) return await done('unsure', 'check', 'stuck_in_printer');
      }
      return await done('printed', 'printed');
    } finally { running = false; current = null; }
  }

  const status = () => ({ success: true, enabled: settings().enabled === true, phone: settings().enabled === true && settings().phone === true });

  const deviceHandlers = {
    getPostcard: async () => status(),
    getPostcardAdmin: async (_a, ctx) => {
      if (!isAdmin(ctx?.screen)) return denied;
      const state = (name) => (name ? printer.health(name).catch(() => ({ state: 'unknown' })) : null);
      const [{ printers }, board, receiptState, cardState] = await Promise.all([printer.list(), internal.postcard('board').catch(() => null), state(config.printerName), state(settings().printerName)]);
      return { ...status(), phoneSwitch: settings().phone === true, printerName: settings().printerName || '', printers: printers.map((p) => p.name),
        receiptPrinterName: config.printerName || '', receiptState, cardState,
        test: !!testDir, board: board && !board.error ? board : null, now: current, last };
    },
    // {enabled?, phone?, printerName?}  Switching on needs a printer that offers A6.
    setPostcard: async (a, ctx) => {
      if (!isAdmin(ctx?.screen)) return denied;
      const next = { ...settings() }; let color = true;
      if (typeof a?.printerName === 'string') next.printerName = a.printerName.trim().slice(0, 200);
      if (typeof a?.phone === 'boolean') next.phone = a.phone;
      if (typeof a?.enabled === 'boolean') next.enabled = a.enabled;
      if (next.enabled) {
        if (!next.printerName) return { success: false, error: 'printer_required' };
        if (next.printerName !== settings().printerName || !settings().enabled) {
          if (!config.printerName) return { success: false, error: 'receipt_printer_required' };
          if (samePrinter(next.printerName, config.printerName)) return { success: false, error: 'same_printer' };
          const caps = await printer.capabilities(next.printerName);
          if (!caps.valid) return { success: false, error: 'printer_unavailable' };
          if (!offersA6(caps.sizes)) return { success: false, error: 'paper_size_missing' };
          color = caps.color !== false;
        }
      }
      try { await saveConfig({ postcard: next }); } catch { return { success: false, error: 'config_write_failed' }; }
      failedAt = 0;
      return { ...status(), phoneSwitch: next.phone === true, printerName: next.printerName || '', ...(color ? {} : { warning: 'no_color' }) };
    },
    openPostcard: async (a) => {
      const channel = a?.channel === 'phone' ? 'phone' : 'booth';
      if (!status().enabled) return { error: 'postcard_off' };
      if (channel === 'phone' && !status().phone) return { error: 'phone_off' };
      const paid = config.mode !== 'event';
      if (paid && (!a?.passId || !a?.sessionToken)) return { error: 'session_unavailable' };
      const reply = await internal.postcard('open', { channel, frame: String(a?.frame || 'classic'), ...(paid ? { passId: a.passId, sessionToken: a.sessionToken } : {}) });
      if (!reply?.token) return reply;
      return { ...reply, api: `${String(config.supabaseUrl).replace(/\/+$/, '')}/functions/v1/postcard`, viewer: `${site()}/card/#${reply.cardId}`,
        ...(channel === 'phone' ? { phoneUrl: `${site()}/postcard/#${reply.token}` } : {}) };
    },
    leavePostcard: async (a) => internal.postcard('leave', { ticketId: String(a?.ticketId || '') }),
    decidePostcard: async (a, ctx) => {
      const ticketId = String(a?.ticketId || ''), action = String(a?.action || '');
      const reply = await internal.postcardDecide({ ticketId, action }, ctx);
      // Staff are waiting at the printer: print now, not when the booth is idle. If it cannot, the card stays first in the queue.
      if (action === 'reprint' && reply?.success) {
        failedAt = 0;
        printOne(ticketId).catch((error) => { failedAt = now(); noteError(`postcard: ${error?.message || 'failed'}`); });
      }
      return reply;
    },
    getPostcardHistory: async (_a, ctx) => (isAdmin(ctx?.screen) ? internal.postcardHistory(ctx) : denied),
  };
  const printerHandlers = {
    // The customer at the booth pressed print.
    printPostcard: async (a) => {
      if (!UUID.test(String(a?.ticketId || ''))) return { status: 'none' };
      return status().enabled ? printOne(String(a.ticketId)) : { status: 'none', error: 'postcard_off' };
    },
    // The welcome page asks regularly; answers at once and prints in the background.
    printPostcards: async () => {
      if (!status().enabled) return { off: true };
      if (!running && isIdle() && now() - failedAt > BACKOFF_MS) printOne().catch((error) => { failedAt = now(); noteError(`postcard: ${error?.message || 'failed'}`); });
      return { now: current, last: last && now() - last.at < 60_000 ? last : null, waiting: failedAt && now() - failedAt <= BACKOFF_MS ? 'printer' : null };
    },
    testPostcard: async (a, ctx) => {
      if (!isAdmin(ctx?.screen)) return denied;
      const match = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(a?.dataUrl || '');
      if (!match) return { success: false, error: 'invalid_image' };
      if (!settings().printerName) return { success: false, error: 'printer_required' };
      if (running) return { success: false, error: 'busy' };
      running = true;
      try {
        const sent = await sendToPrinter(Buffer.from(match[1], 'base64'), `test-${now()}`);
        if (sent !== true && !await printer.wait({ ...sent, seconds: 90 }).catch(() => false)) return { success: false, error: 'stuck_in_printer' };
        return { success: true, file: testDir ? 'pdf' : null };
      } catch (error) {
        noteError(`postcard test: ${error?.message || 'failed'}`);
        return { success: false, error: error?.message || 'print_failed' };
      } finally { running = false; }
    },
  };

  return { deviceHandlers, printerHandlers, printOne, flush, busy: () => running,
    async load() { await journal.load(); flush().catch(() => {}); setInterval(() => flush().catch(() => {}), 30_000).unref?.(); } };
}
