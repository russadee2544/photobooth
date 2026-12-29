// Photobooth Windows agent:  npm run build && npm run agent   (or the installed launcher)
// Serves the built kiosk (dist-next) on loopback and implements the native bridge
// contract (docs/REDEEM_NATIVE_BRIDGE.md) as window.PhotoboothDevice /
// window.PhotoboothPrinter. The device credential never leaves this process.
// With no config yet it serves a first-run setup page instead (see runSetup).
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { readFile, stat, mkdir, writeFile } from 'node:fs/promises';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { createDeviceBridge, clientScript } from '../bridge/core.mjs';
import { APP_ROOT, CONFIG_FILE, DATA_DIR, JOBS_FILE, WEB_ROOT } from './paths.mjs';
import { protect, unprotect } from './dpapi.mjs';
import { createJournal } from './jobs.mjs';
import { createPrintService, decodeSlip } from './print-pass.mjs';
import { SCREEN_THEMES, dress, screenTheme } from './screen-theme.mjs';
import { receiptPrinter, samePrinter } from './two-printers.mjs';
import { listPrinters, printerCapabilities, printerHealth, printImage as printViaDriver, printImageEscPos, printImagesEscPos, RECEIPT_DOTS, waitForPrintJob } from './printer-win.mjs';
import { createPostcards } from './postcards.mjs';
import { createHeartbeat } from './heartbeat.mjs';
import { ensureResetShortcut } from './shortcut.mjs';
import { keepAwake } from './keep-awake.mjs';
import { createUpdater, isValidChannel, readInstalledVersion } from './updater.mjs';
import { createPairings, createScreenRegistry, ensureCertificates, HTTP_PORT, localNames, startRemoteScreen } from './remote-screen.mjs';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const DEFAULT_PORT = 8787;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json',
};

const hostAllowed = (req) => LOCAL_HOSTS.has(String(req.headers.host || '').replace(/:\d+$/, '').toLowerCase());

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > limit) { reject(new Error('too_large')); req.destroy(); }
    });
    req.on('end', () => resolve(raw));
    req.on('error', reject);
  });
}

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function serveStatic(req, res) {
  const url = new URL(req.url, 'http://localhost');
  let rel = normalize(decodeURIComponent(url.pathname)).replace(/^[/\\]+/, '');
  if (!rel || rel.endsWith(sep)) rel = join(rel, 'index.html');
  const file = join(WEB_ROOT, rel);
  if (!file.startsWith(WEB_ROOT + sep)) return json(res, 403, { error: 'forbidden' });
  try {
    if (!(await stat(file)).isFile()) throw new Error('not_file');
    const type = MIME[extname(file).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
    res.end(await readFile(file));
  } catch {
    json(res, 404, { error: 'not_found' });
  }
}

async function loadConfig() {
  try { return JSON.parse(await readFile(CONFIG_FILE, 'utf8')); } catch { return null; }
}

// Supabase URL + publishable key (public by design). The installer build writes them to
// agent/defaults.json; for local runs use PB_PUBLISHABLE_KEY. The legacy anon JWT inside
// shared.js is NOT accepted by the device Edge Functions, so it is never used as a fallback.
async function builtInSupabase() {
  let defaults = {};
  try { defaults = JSON.parse(await readFile(join(import.meta.dirname, "defaults.json"), "utf8")); } catch {}
  let supabaseUrl = defaults.supabaseUrl || process.env.PB_SUPABASE_URL || "";
  if (!supabaseUrl) {
    try {
      const source = await readFile(join(WEB_ROOT, "shared.js"), "utf8");
      supabaseUrl = /SUPABASE_URL\s*=\s*'([^']+)'/.exec(source)?.[1] ?? "";
    } catch {}
  }
  return { supabaseUrl, publishableKey: defaults.publishableKey || process.env.PB_PUBLISHABLE_KEY || "" };
}

// ---------------------------------------------------------------- first-run setup
async function runSetup() {
  const page = await readFile(join(import.meta.dirname, 'setup-page.html'), 'utf8');
  const builtIn = await builtInSupabase();
  const server = createServer(async (req, res) => {
    if (!hostAllowed(req)) return json(res, 403, { error: 'forbidden' });
    const { pathname } = new URL(req.url, 'http://localhost');

    if (pathname === '/__setup/info' && req.method === 'GET') {
      return json(res, 200, { ...(await listPrinters()), configured: false });
    }
    if (pathname === '/__setup/status' && req.method === 'GET') {
      return json(res, 200, { configured: !!(await loadConfig()) });
    }
    if (pathname === '/__setup/save' && req.method === 'POST') {
      if (req.headers['x-pb-setup'] !== '1') return json(res, 403, { error: 'forbidden' });
      let input;
      try { input = JSON.parse(await readBody(req, 16384) || '{}'); } catch { return json(res, 400, { error: 'invalid_json' }); }
      const kioskId = String(input.kioskId || '').trim();
      const credential = String(input.credential || '').trim();
      const packageId = String(input.packageId || '').trim();
      const mode = input.mode === 'event' ? 'event' : 'redeem';
      const updateChannel = input.updateChannel === 'canary' ? 'canary' : 'stable';
      if (!UUID.test(kioskId) || credential.length < 20 || (packageId && !UUID.test(packageId))) {
        return json(res, 400, { error: 'invalid_input' });
      }
      if (!builtIn.supabaseUrl || !builtIn.publishableKey) return json(res, 500, { error: 'build_missing_supabase' });

      // Prove the credential works before saving anything.
      const probe = createDeviceBridge({ ...builtIn, credential, kioskId, packageId });
      let check;
      try { check = await probe.handlers.listPassOffers(); } catch { return json(res, 502, { error: 'network_error' }); }
      if (check?.code === 'INVALID_CREDENTIALS') return json(res, 500, { error: 'build_missing_supabase' });
      if (String(check?.error || '').startsWith('device_') || check?.error === 'bad_upstream_response') {
        return json(res, 401, { error: 'credential_rejected' });
      }

      await mkdir(dirname(CONFIG_FILE), { recursive: true });
      await writeFile(CONFIG_FILE, JSON.stringify({
        ...builtIn, kioskId, packageId, mode, updateChannel, printerName: String(input.printerName || '').slice(0, 200),
        port: DEFAULT_PORT, credentialDpapi: await protect(credential),
      }, null, 2));
      json(res, 200, { ok: true });
      // The launcher restarts the agent, which then comes up in normal mode.
      setTimeout(() => process.exit(0), 800);
      return;
    }
    // Any other page: the setup form.
    res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store' });
    res.end(page);
  });
  server.listen(DEFAULT_PORT, '127.0.0.1', () => {
    console.log(`Photobooth setup on http://localhost:${DEFAULT_PORT}/`);
  });
}

// ------------------------------------------------------------------- normal mode
async function runKiosk(config) {
  const credential = await unprotect(config.credentialDpapi);
  const { handlers: deviceHandlers, internal, isAdmin } = createDeviceBridge({
    supabaseUrl: config.supabaseUrl, publishableKey: config.publishableKey, credential,
    kioskId: config.kioskId, packageId: config.packageId,
  });

  // ---- self-update (installed copies only; a dev checkout never updates itself)
  const activity = { at: Date.now(), page: '' };
  let postcards = null;
  const installed = existsSync(join(APP_ROOT, 'runtime', 'node.exe')) || process.env.PB_AGENT_UPDATES === '1';
  const currentVersion = await readInstalledVersion(APP_ROOT);
  let updater = null;
  if (installed) {
    try {
      updater = createUpdater({
        appRoot: APP_ROOT, dataDir: DATA_DIR, currentVersion,
        baseUrl: `${config.supabaseUrl}/storage/v1/object/public/updates`,
        channel: isValidChannel(config.updateChannel) ? config.updateChannel : 'stable',
        publicKeyPem: await readFile(join(import.meta.dirname, 'update-public-key.pem'), 'utf8'),
        // At the welcome screen nobody has started yet, so a restart costs nothing; mid-flow wait for 10 quiet minutes.
        isIdle: () => {
          if (postcards?.busy()) return false;
          const quiet = Date.now() - activity.at;
          return activity.page === '/home.html' || activity.page === '' ? quiet > 20_000 : quiet > 10 * 60_000;
        },
        log: (line) => console.log(`[update] ${line}`),
      });
      updater.restartWhenIdle();
      const poll = () => updater.check().catch(() => {});
      setTimeout(poll, 30_000).unref?.();
      setInterval(poll, 5 * 60_000).unref?.();
      setTimeout(() => updater.confirmHealthy().catch(() => {}), 60_000).unref?.();
    } catch (error) {
      console.error('[update] disabled:', error instanceof Error ? error.message : error);
    }
  }

  // ---- what the owner dashboard shows about this kiosk
  const startedAt = new Date().toISOString();
  const runtime = { paper: null, lastError: null, lastErrorAt: null };
  const noteError = (message) => { runtime.lastError = String(message).slice(0, 300); runtime.lastErrorAt = new Date().toISOString(); };

  const journal = createJournal(JOBS_FILE);
  await journal.load();
  // Receipt paper: ESC/POS raw by default (some receipt drivers feed a blank slip for pictures).
  // config.printTransport = 'driver' switches back to printing through the Windows driver.
  // opts.slip (receipt paper only): the download-QR slip, printed and cut after the photo copies in the same job.
  // Every receipt passes here (or printSlips): the printer is chosen by receiptPrinter, so it can never be the postcards' inkjet.
  const testDir = process.env.PB_POSTCARD_TO_DIR || '';        // env: tests only, prints into files instead of paper
  const toFile = async (images, printer) => {
    await mkdir(testDir, { recursive: true });
    for (const [i, image] of images.entries()) await writeFile(join(testDir, `receipt-${Date.now()}-${i}-${printer.replace(/[^\w-]+/g, '_')}.${image.ext || 'png'}`), image.bytes);
    return { spooled: true, printer };
  };
  const printImage = async ({ slip, ...opts }) => {
    opts.printerName = receiptPrinter(config, opts.printerName);
    if (testDir) return toFile([opts], opts.printerName);
    const dots = RECEIPT_DOTS[opts.paperMode];
    if (!dots) return printViaDriver(opts);
    if (config.printTransport !== 'driver') {
      const tight = config.printTightFeed === true;
      if (!slip) return printImageEscPos({ ...opts, dots, lightness: config.printLightness, tight });
      const photos = Array.from({ length: Math.max(1, opts.copies || 1) }, () => ({ bytes: opts.bytes, ext: opts.ext }));
      return printImagesEscPos({ images: [...photos, slip], dots, lightness: config.printLightness, printerName: opts.printerName, tight });
    }
    const result = await printViaDriver(opts);
    if (slip) {
      // The photo is already out: a failed slip must not turn the print into a failure.
      try { await printViaDriver({ ...slip, printerName: opts.printerName, copies: 1 }); } catch (error) { noteError(`qr slip: ${error?.message || 'failed'}`); }
    }
    return result;
  };
  const printService = createPrintService({ internal, journal, printImage, printerName: config.printerName || '' });

  // Phone prints (sticker frames): the picture comes from the server's queue for this kiosk, never from the
  // page, so a page cannot print an arbitrary image this way. The welcome page calls it while the kiosk is idle.
  let phoneBusy = false;
  const storagePrefix = `${String(config.supabaseUrl || '').replace(/\/+$/, '')}/storage/v1/object/public/`;
  async function printPhoneJobs(a) {
    if (phoneBusy) return { printed: 0, busy: true };
    phoneBusy = true;
    let printed = 0;
    try {
      const paperMode = Object.hasOwn(RECEIPT_DOTS, String(a?.paperMode || '')) ? String(a.paperMode) : 'thermal80';
      for (let i = 0; i < 3; i++) {
        const reply = await internal.phoneNext().catch(() => null);
        const job = reply?.job;
        if (!job || !/^[0-9a-f-]{36}$/i.test(String(job.id)) || typeof job.url !== 'string' || !job.url.startsWith(storagePrefix)) break;
        let bytes;
        try {
          const res = await fetch(job.url);
          if (!res.ok) throw new Error(`http_${res.status}`);
          bytes = Buffer.from(await res.arrayBuffer());
        } catch {
          await internal.phoneDone(job.id, 'retry').catch(() => {});
          break;
        }
        const isPng = bytes.length > 24 && bytes.readUInt32BE(0) === 0x89504e47;
        if (!isPng || bytes.length > 8 * 1024 * 1024) { await internal.phoneDone(job.id, 'failed').catch(() => {}); continue; }
        try {
          // a.adjust: this kiosk's own print-page settings, so the phone picture comes out as dark as a kiosk print
          await printImage({ bytes, ext: 'png', printerName: String(a?.printerName || config.printerName || '').slice(0, 200), copies: 1, paperMode, adjust: a?.adjust });
          await internal.phoneDone(job.id, 'printed').catch(() => {});
          printed++;
        } catch (error) {
          noteError(`phone print: ${error?.message || 'failed'}`);
          await internal.phoneDone(job.id, error?.notPrinted ? 'retry' : 'failed').catch(() => {});
          break;
        }
      }
    } finally {
      phoneBusy = false;
    }
    return { printed };
  }

  // Only the page-facing PhotoboothPrinter surface; start/report stay internal.
  const printerHandlers = {
    printPhoneJobs: (a) => printPhoneJobs(a),
    printAuthorizedPass: async (a, ctx) => {
      const result = await printService.printAuthorizedPass(a);
      if (result && result.status !== 'completed') noteError(`print ${result.status}${result.error ? ': ' + result.error : ''}`);
      return result;
    },
    // Admin: several slips (redeem codes) in one job, each cut off. Receipt paper only.
    printSlips: async (a, ctx) => {
      if (!isAdmin(ctx?.screen)) return { success: false, error: 'admin_capability_required' };
      const dots = RECEIPT_DOTS[String(a.paperMode || '')] || 576;
      const images = [];
      for (const url of Array.isArray(a.dataUrls) ? a.dataUrls.slice(0, 100) : []) {
        const m = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(url || '');
        if (!m) return { success: false, error: 'invalid_image' };
        images.push({ bytes: Buffer.from(m[2], 'base64'), ext: m[1] === 'jpeg' ? 'jpg' : 'png' });
      }
      if (!images.length) return { success: false, error: 'invalid_image' };
      try {
        const printerName = receiptPrinter(config, a.printerName);
        const result = testDir ? await toFile(images, printerName) : await printImagesEscPos({ images, dots, lightness: config.printLightness, tight: config.printTightFeed === true, printerName });
        return { success: true, printer: result.printer, slips: images.length };
      } catch (error) {
        noteError(`slip print: ${error instanceof Error ? error.message : 'failed'}`);
        return { success: false, error: error instanceof Error ? error.message : 'print_failed' };
      }
    },
    // Admin test page: one copy, PIN session required, no entitlement involved.
    testPrint: async (a, ctx) => {
      if (!isAdmin(ctx?.screen)) return { success: false, error: 'admin_capability_required' };
      const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(a.dataUrl || '');
      if (!match) return { success: false, error: 'invalid_image' };
      try {
        const result = await printImage({ bytes: Buffer.from(match[2], 'base64'), ext: match[1] === 'jpeg' ? 'jpg' : 'png',
          printerName: String(a.printerName || config.printerName || '').slice(0, 200), copies: 1, paperMode: String(a.paperMode || '') });
        return { success: true, printer: result.printer };
      } catch (error) {
        noteError(`test print: ${error instanceof Error ? error.message : 'failed'}`);
        return { success: false, error: error instanceof Error ? error.message : 'print_failed' };
      }
    },
  };
  // Switching the kiosk mode needs the admin PIN session; the agent persists it so the
  // silent-print rules (free event printing vs. paid redeem printing) match what the page shows.
  const modeHandlers = {
    setKioskMode: async (a, ctx) => {
      if (!isAdmin(ctx?.screen)) return { success: false, error: 'admin_capability_required' };
      if (a.mode !== 'event' && a.mode !== 'redeem') return { success: false, error: 'invalid_mode' };
      try {
        const saved = JSON.parse(await readFile(CONFIG_FILE, 'utf8'));
        await writeFile(CONFIG_FILE, JSON.stringify({ ...saved, mode: a.mode }, null, 2));
        config.mode = a.mode;
        return { success: true, mode: a.mode };
      } catch {
        return { success: false, error: 'config_write_failed' };
      }
    },
  };
  // The printer chosen on the admin page: kept in the agent config too, so printing defaults and the
  // owner dashboard's printer status follow the same printer.
  modeHandlers.setPrinterName = async (a, ctx) => {
    if (!isAdmin(ctx?.screen)) return { success: false, error: 'admin_capability_required' };
    const name = String(a.printerName || '').trim().slice(0, 200);
    if (!name) return { success: false, error: 'invalid_printer' };
    if (config.postcard?.enabled && samePrinter(name, config.postcard.printerName)) return { success: false, error: 'same_printer' };
    try {
      const saved = JSON.parse(await readFile(CONFIG_FILE, 'utf8'));
      await writeFile(CONFIG_FILE, JSON.stringify({ ...saved, printerName: name }, null, 2));
      config.printerName = name;
      printService.setPrinterName?.(name);
      return { success: true, printerName: name };
    } catch {
      return { success: false, error: 'config_write_failed' };
    }
  };
  modeHandlers.setPrintTransport = async (a, ctx) => {
    if (!isAdmin(ctx?.screen)) return { success: false, error: 'admin_capability_required' };
    const transport = a.transport === 'driver' ? 'driver' : 'escpos';
    try {
      const saved = JSON.parse(await readFile(CONFIG_FILE, 'utf8'));
      await writeFile(CONFIG_FILE, JSON.stringify({ ...saved, printTransport: transport }, null, 2));
      config.printTransport = transport;
      return { success: true, transport };
    } catch {
      return { success: false, error: 'config_write_failed' };
    }
  };
  modeHandlers.getPrintTransport = async () => ({ success: true, transport: config.printTransport === 'driver' ? 'driver' : 'escpos',
    lightness: Number.isInteger(config.printLightness) ? config.printLightness : 2, tightFeed: config.printTightFeed === true });
  // Blank paper after each receipt: false = feed 4 lines then cut (default), true = cut as soon as the picture reaches the cutter.
  modeHandlers.setPrintFeed = async (a, ctx) => {
    if (!isAdmin(ctx?.screen)) return { success: false, error: 'admin_capability_required' };
    const tight = a?.tight === true;
    try {
      const saved = JSON.parse(await readFile(CONFIG_FILE, 'utf8'));
      await writeFile(CONFIG_FILE, JSON.stringify({ ...saved, printTightFeed: tight }, null, 2));
      config.printTightFeed = tight;
      return { success: true, tight };
    } catch {
      return { success: false, error: 'config_write_failed' };
    }
  };
  // How much lighter receipt photos are printed (ESC/POS only): 0 = as is ... 4 = lightest.
  modeHandlers.setPrintLightness = async (a, ctx) => {
    if (!isAdmin(ctx?.screen)) return { success: false, error: 'admin_capability_required' };
    const level = Math.max(0, Math.min(6, Math.round(Number(a.lightness))));
    if (!Number.isFinite(level)) return { success: false, error: 'invalid_lightness' };
    try {
      const saved = JSON.parse(await readFile(CONFIG_FILE, 'utf8'));
      await writeFile(CONFIG_FILE, JSON.stringify({ ...saved, printLightness: level }, null, 2));
      config.printLightness = level;
      return { success: true, lightness: level };
    } catch {
      return { success: false, error: 'config_write_failed' };
    }
  };
  modeHandlers.reportPageStatus = async (a, ctx) => {
    const paper = Number(a.paper);
    if (Number.isInteger(paper) && paper >= 0 && paper <= 100000) runtime.paper = paper;
    return { success: true };
  };
  // ---- iPad as the customer screen over Wi-Fi (off until switched on in admin; remote-screen.mjs)
  const saveConfig = async (patch) => {
    const saved = JSON.parse(await readFile(CONFIG_FILE, 'utf8'));
    await writeFile(CONFIG_FILE, JSON.stringify({ ...saved, ...patch }, null, 2));
    Object.assign(config, patch);
  };
  // ---- look of the customer pages (screen-theme.mjs)
  modeHandlers.getScreenTheme = async () => ({ success: true, theme: screenTheme(config.screenTheme), themes: SCREEN_THEMES });
  modeHandlers.setScreenTheme = async (a, ctx) => {
    if (!isAdmin(ctx?.screen)) return { success: false, error: 'admin_capability_required' };
    if (!Object.hasOwn(SCREEN_THEMES, String(a?.theme ?? 'x'))) return { success: false, error: 'invalid_theme' };
    try { await saveConfig({ screenTheme: a.theme }); } catch { return { success: false, error: 'config_write_failed' }; }
    return { success: true, theme: a.theme };
  };
  // ---- memory postcards: a separate feature with its own switches (agent/postcards.mjs)
  postcards = createPostcards({
    config, internal, isAdmin, saveConfig, noteError, journal: createJournal(join(DATA_DIR, 'postcards.json')),
    printer: { list: listPrinters, health: printerHealth, capabilities: printerCapabilities, print: printViaDriver, wait: waitForPrintJob },
    testDir,
    // Phone cards wait until nobody uses the booth: every screen of this booth is on the welcome page.
    isIdle: () => (activity.page === '/home.html' || activity.page === '') && Date.now() - activity.at > 4000,
  });
  await postcards.load();
  Object.assign(modeHandlers, postcards.deviceHandlers);
  Object.assign(printerHandlers, postcards.printerHandlers);

  const pairings = createPairings();
  const registry = createScreenRegistry({
    devices: config.remoteScreen?.devices || [],
    save: (devices) => saveConfig({ remoteScreen: { ...(config.remoteScreen || {}), devices } }),
  });
  const remote = {
    server: null, names: null, error: null, watch: null,
    async start() {
      if (this.server) return;
      this.names = localNames();
      if (!this.names.ips.length) throw new Error('no_lan_address');
      const certs = await ensureCertificates({ dir: join(DATA_DIR, 'remote-screen'), names: this.names, protect, unprotect });
      const server = startRemoteScreen({ handle: route, registry, pairings, certs, names: this.names,
        log: (line) => console.log(`[ipad] ${line}`), listenHost: process.env.PB_REMOTE_LISTEN || '0.0.0.0' });   // env: tests only
      try { await server.ready; } catch (error) { await server.close().catch(() => {}); throw error; }
      this.server = server;
      this.error = null;
      // A new IP (DHCP) needs a certificate that names it: restart with a re-issued one.
      this.watch = setInterval(() => {
        if (JSON.stringify(localNames()) === JSON.stringify(this.names)) return;
        this.stop().then(() => this.start()).catch((error) => { this.error = error.message; noteError(`ipad screen: ${error.message}`); });
      }, 10 * 60_000);
      this.watch.unref?.();
    },
    async stop() {
      clearInterval(this.watch);
      const server = this.server;
      this.server = null;
      if (server) await server.close();
    },
  };
  // Managing iPads: only from the PC's own screen, with the admin PIN entered there.
  const pcAdmin = (ctx) => (ctx?.screen || 'local') === 'local' && isAdmin('local');
  const remoteStatus = () => {
    const names = remote.names || localNames();
    return { success: true, enabled: !!config.remoteScreen?.enabled, running: !!remote.server, error: remote.error,
      host: names.dnsNames[0], ips: names.ips, setupUrls: [names.dnsNames[0], ...names.ips].map((h) => `http://${h}:${HTTP_PORT}/`),
      screens: registry.list() };
  };
  modeHandlers.remoteScreenStatus = async (_a, ctx) => (pcAdmin(ctx) ? remoteStatus() : { success: false, error: 'admin_capability_required' });
  modeHandlers.setRemoteScreen = async (a, ctx) => {
    if (!pcAdmin(ctx)) return { success: false, error: 'admin_capability_required' };
    const enabled = a.enabled === true;
    try {
      await saveConfig({ remoteScreen: { ...(config.remoteScreen || {}), enabled } });
      if (enabled) await remote.start(); else await remote.stop();
    } catch (error) {
      remote.error = error?.code || (error instanceof Error ? error.message : 'start_failed');
      noteError(`ipad screen: ${remote.error}`);
    }
    return remoteStatus();
  };
  modeHandlers.startRemotePairing = async (_a, ctx) => {
    if (!pcAdmin(ctx)) return { success: false, error: 'admin_capability_required' };
    if (!remote.server) return { success: false, error: 'not_running' };
    const { code, expiresAt } = pairings.start();
    return { success: true, code, expiresAt, pairUrls: remote.server.urls.pair(code) };
  };
  modeHandlers.revokeRemoteScreen = async (a, ctx) => {
    if (!pcAdmin(ctx)) return { success: false, error: 'admin_capability_required' };
    return { success: await registry.revoke(String(a.id || '')) };
  };

  const handlers = { ...deviceHandlers, ...modeHandlers, ...printerHandlers };
  const groups = {
    PhotoboothDevice: [...Object.keys(deviceHandlers), ...Object.keys(modeHandlers)],
    PhotoboothPrinter: Object.keys(printerHandlers),
  };

  setInterval(() => { printService.flushUnreported().catch(() => {}); }, 30_000);
  printService.flushUnreported().catch(() => {});

  // One router for every screen: the PC's own browser (loopback, screen 'local') and paired
  // iPads (remote-screen.mjs, screen = their id). The screen decides whose admin PIN session counts.
  const route = async (req, res, screen) => {
    const { pathname } = new URL(req.url, 'http://localhost');

    if (pathname === '/__bridge.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(clientScript({
        endpoint: '/__bridge/call', kioskId: config.kioskId, packageId: config.packageId, groups, header: 'x-pb-bridge',
        statusEndpoint: '/__agent/status', mode: config.mode, reportStatus: true,
      }));
    }

    if (pathname === '/__agent/status') {
      return json(res, 200, { version: currentVersion, channel: config.updateChannel || 'stable', mode: config.mode,
        ...(updater ? updater.status() : { pending: null, lastError: null }) });
    }

    if (pathname === '/__bridge/call') {
      // Loopback host + custom header: other web pages cannot drive the agent.
      if (req.method !== 'POST' || req.headers['x-pb-bridge'] !== '1') return json(res, 403, { error: 'forbidden' });
      let payload;
      try { payload = JSON.parse(await readBody(req, 30 * 1024 * 1024) || '{}'); } catch { return json(res, 400, { error: 'invalid_json' }); }
      // Background calls from the welcome page are not a customer using the kiosk (keeps updates possible).
      if (!['reportPageStatus', 'themeLatest', 'themeFetch', 'printPhoneJobs', 'printPostcards'].includes(payload.method)) activity.at = Date.now();
      const handler = Object.hasOwn(handlers, payload.method) ? handlers[payload.method] : null;
      if (!handler) return json(res, 400, { error: 'unknown_method' });
      try { return json(res, 200, await handler(payload.args || {}, { screen })); } catch { return json(res, 200, { error: 'agent_error' }); }
    }

    // Free-event mode only: silent print without an entitlement. Never in redeem mode.
    if (pathname === '/api/printers' && req.method === 'GET') {
      return json(res, 200, await listPrinters());
    }
    if (config.mode === 'event' && pathname === '/api/direct-print' && req.method === 'POST') {
      try {
        const body = JSON.parse(await readBody(req, 30 * 1024 * 1024) || '{}');
        const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(body.image || '');
        if (!match) return json(res, 400, { success: false, error: 'invalid_image' });
        const copies = Math.min(10, Math.max(1, parseInt(body.copies, 10) || 1));
        const slip = decodeSlip(body.slip);
        const result = await printImage({ bytes: Buffer.from(match[2], 'base64'), ext: match[1] === 'jpeg' ? 'jpg' : 'png',
          printerName: String(body.printerName || config.printerName || ''), copies, paperMode: String(body.paperMode || ''), ...(slip ? { slip } : {}) });
        return json(res, 200, { success: true, printer: result.printer, copies });
      } catch (error) {
        noteError(`direct print: ${error instanceof Error ? error.message : 'failed'}`);
        return json(res, 500, { success: false, error: error instanceof Error ? error.message : 'print_failed' });
      }
    }
    if (pathname.startsWith('/api/')) return json(res, 403, { error: 'direct_print_disabled' });

    if (req.method !== 'GET') return json(res, 405, { error: 'method_not_allowed' });
    if (pathname.endsWith('.html')) {
      activity.at = Date.now();
      activity.page = pathname;
      // Inject the bridge before any page script runs.
      try {
        // With postcards on, the welcome page is the menu; with them off it is the page the booth always had.
        const page = pathname === '/home.html' && config.postcard?.enabled ? '/home-menu.html' : pathname;
        const file = join(WEB_ROOT, normalize(decodeURIComponent(page)).replace(/^[/\\]+/, ''));
        if (!file.startsWith(WEB_ROOT + sep)) throw new Error('outside');
        const html = dress(await readFile(file, 'utf8'), pathname, config.screenTheme).replace(/<head([^>]*)>/i, '<head$1><script src="/__bridge.js"></script>');
        res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' });
        return res.end(html);
      } catch {
        return json(res, 404, { error: 'not_found' });
      }
    }
    return serveStatic(req, res);
  };
  const server = createServer((req, res) => (hostAllowed(req) ? route(req, res, 'local') : json(res, 403, { error: 'forbidden' })));

  const port = Number(config.port) || DEFAULT_PORT;
  server.listen(port, '127.0.0.1', () => {
    console.log(`Photobooth agent on http://localhost:${port}/home.html (mode: ${config.mode}, kiosk: ${config.kioskId})`);
  });
  if (config.remoteScreen?.enabled) remote.start().catch((error) => noteError(`ipad screen: ${error.message}`));
  // A booth must not go dark between customers.
  keepAwake({ log: (line) => console.log(`[power] ${line}`) });

  createHeartbeat({
    send: (payload) => internal.heartbeat(payload),
    log: (line) => console.log(`[heartbeat] ${line}`),
    snapshot: async () => {
      const health = await printerHealth(config.printerName || '').catch(() => ({ name: config.printerName || '', state: 'unknown', detail: 'check_failed' }));
      const updateError = updater ? updater.status().lastError : null;
      return {
        kioskId: config.kioskId, version: currentVersion, channel: isValidChannel(config.updateChannel) ? config.updateChannel : 'stable',
        mode: config.mode, page: activity.page || '', startedAt,
        printerName: health.name, printerState: health.state, printerDetail: health.detail,
        paperRemaining: runtime.paper,
        lastError: runtime.lastError || (updateError ? `update: ${updateError}` : null), lastErrorAt: runtime.lastErrorAt,
      };
    },
  }).start();
}

const config = await loadConfig();
if (config) {
  ensureResetShortcut();
  await runKiosk(config);
} else {
  await runSetup();
}
