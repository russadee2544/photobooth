// Tries the whole postcard system on this computer: real pages, real booth program, real database rules, no real cloud.
//   npx vite build && node tools/local-cloud/run.mjs [--fresh] [--paper]
// Booth: http://127.0.0.1:8790/home.html   Phones on the same Wi-Fi: address printed below.
// Cards come out as PDF files in tools/local-cloud/data/printed. --paper = use the printer chosen in admin instead.
import { spawn } from 'node:child_process';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { extname, join, normalize, sep } from 'node:path';
import { openCloud, listen } from './cloud.mjs';
import { protect } from '../../agent/dpapi.mjs';

const ROOT = join(import.meta.dirname, '..', '..'), SECOND = process.argv.includes('--second'), DATA = join(import.meta.dirname, SECOND ? 'data2' : 'data'), WEB = join(DATA, 'web'), AGENT = join(DATA, 'agent');
const PORT = SECOND ? 4321 : 4320, BOOTH = SECOND ? 8791 : 8790, REAL = 'https://zualrdvvlcoexqrbedhl.supabase.co';
const CODES = { K7M2X: 1, B8K3Y: 1, D4N9P: 1, X2C4K: 1, A3H7P: 1, C5X9A: 1, H6R5T: 2, W3E7Q: null }     // 1 = postcard, others = receipt;
const TEST_PIN = '2580';      // admin PIN of this test booth only
const ip = Object.values(networkInterfaces()).flat().find((n) => n.family === 'IPv4' && !n.internal && /^(192\.168|10)\./.test(n.address))?.address ?? '127.0.0.1';
const origin = `http://${ip}:${PORT}`;
if (process.argv.includes('--fresh')) await rm(DATA, { recursive: true, force: true });
await rm(WEB, { recursive: true, force: true }); await mkdir(AGENT, { recursive: true });
await cp(join(ROOT, 'dist-next'), WEB, { recursive: true });
for (const f of await readdir(WEB, { recursive: true })) {          // no page may reach the real cloud from here
  if (!/\.(html|js|mjs)$/.test(f)) continue;
  const text = await readFile(join(WEB, f), 'utf8'); if (text.includes(REAL)) await writeFile(join(WEB, f), text.replaceAll(REAL, origin));
}
const cloud = await openCloud({ dir: DATA, origin });
const config = join(AGENT, 'config.json');
if (cloud.fresh || !existsSync(config)) {
  const booth = await cloud.seedBooth({ codes: CODES });
  await cloud.rpc('enroll_kiosk_admin_pin', { p_kiosk_id: booth.kiosk, p_pin: TEST_PIN });
  await writeFile(config, JSON.stringify({ kioskId: booth.kiosk, packageId: booth.pack, mode: 'redeem', printerName: 'POS-80', port: BOOTH, publishableKey: 'local', credentialDpapi: await protect(booth.credential) }));
}
const saved = JSON.parse(await readFile(config, 'utf8'));
await writeFile(config, JSON.stringify({ ...saved, supabaseUrl: origin, postcard: { ...saved.postcard, siteUrl: origin } }, null, 2));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.json': 'application/json' };
await listen(async (req, res) => {
  try {
    if (await cloud.handle(req, res)) return;
    let rel = normalize(decodeURIComponent(new URL(req.url, origin).pathname)); if (rel.endsWith(sep)) rel += 'index.html';
    const file = join(WEB, rel); if (!file.startsWith(WEB + sep) || !/^\\(postcard|card|assets|a6|qrcode\.min\.js)/.test(rel)) throw 0;
    const body = await readFile(file); res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' }); res.end(body);
  } catch { if (!res.headersSent) res.writeHead(404); res.end(); }
}, PORT, '0.0.0.0');
setInterval(() => fetch(`${origin}/functions/v1/postcard`, { method: 'POST', headers: { 'x-card-op': 'clean' } }).catch(() => {}), 60_000);   // stands in for the cloud's schedule
const agent = spawn(process.execPath, [join(ROOT, 'agent', 'server.mjs')], { stdio: 'inherit',
  env: { ...process.env, PB_AGENT_DATA: AGENT, PB_AGENT_WEB: WEB, ...(process.argv.includes('--paper') ? {} : { PB_POSTCARD_TO_DIR: join(DATA, 'printed') }) } });
agent.on('exit', (code) => process.exit(code ?? 1)); for (const s of ['SIGINT', 'SIGTERM', 'exit']) process.on(s, () => { agent.kill(); if (s !== 'exit') process.exit(); });
console.log(`Booth   http://127.0.0.1:${BOOTH}/home.html\nPhones  ${origin}/postcard/\nAdmin   PIN ${TEST_PIN} (tap the shop name 5 times)\nCodes   ${Object.entries(CODES).map(([c, n]) => `${c} (${n === 1 ? 'postcard' : 'receipt ' + (n ?? 'unlimited')})`).join('  ')}`);
