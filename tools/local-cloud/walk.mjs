// Walks through the system like customers do: a booth screen and a phone at the same time, in a hidden Chrome with a pretend camera.
//   node tools/local-cloud/run.mjs --fresh [--second]   (in another window; --second = a separate booth, so both parts can run at once)
//   node tools/local-cloud/walk.mjs <folder with photo.jpg clip.mp4 long.mp4; screenshots go there> [2]
// 2 = second part on the --second booth: leaving, staff, QR page, switches.
import { spawn } from 'node:child_process';
import { mkdtemp, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
const DIR = resolve(process.argv[2]), PART2 = process.argv[3] === '2', BOOTH = `http://127.0.0.1:${PART2 ? 8791 : 8790}`, HOME = BOOTH + '/home.html', DEBUG = PART2 ? 9378 : 9377, PRINTED = join(import.meta.dirname, PART2 ? 'data2' : 'data', 'printed');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', `--remote-debugging-port=${DEBUG}`, `--user-data-dir=${await mkdtemp(join(tmpdir(), 'walk-'))}`, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=user-gesture-required', '--no-first-run', 'about:blank'], { stdio: 'ignore' });
let info; for (let i = 0; i < 50 && !info; i++) { await wait(200); info = await fetch(`http://127.0.0.1:${DEBUG}/json/version`).then((r) => r.json()).catch(() => null); }
const ws = new WebSocket(info.webSocketDebuggerUrl); await new Promise((r) => { ws.onopen = r; });
let id = 0; const pending = new Map(), problems = [];
ws.onmessage = ({ data }) => { const m = JSON.parse(data); if (m.id) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.no(new Error(m.error.message)) : p.ok(m.result); } else if (m.method === 'Runtime.exceptionThrown') problems.push(m.params.exceptionDetails.exception?.description?.slice(0, 200) ?? m.params.exceptionDetails.text); };
const send = (method, params = {}, sessionId) => new Promise((ok, no) => { pending.set(++id, { ok, no }); ws.send(JSON.stringify({ id, method, params, sessionId })); });
async function screen(w, h, mobile) {
  const { browserContextId } = await send('Target.createBrowserContext'), { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true }), s = (m, p) => send(m, p, sessionId);
  await Promise.all([s('Page.enable'), s('Runtime.enable'), s('DOM.enable'), s('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile })]);
  const js = async (expression) => { const r = await s('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'js'); return r.result.value; };
  const text = () => js('document.body?.innerText ?? ""').catch(() => '');
  const until = async (want, ms = 12000) => { const t = Date.now(); while (Date.now() - t < ms) { if (typeof want === 'string' ? (await text()).includes(want) : await want().catch(() => false)) return; await wait(150); } await shot('FAILED'); throw new Error(`never saw: ${want}\n--- screen:\n${(await text()).slice(0, 500)}`); };
  const shot = async (name) => { const r = await s('Page.captureScreenshot', { format: 'jpeg', quality: 80 }); await writeFile(join(DIR, name + '.jpg'), Buffer.from(r.data, 'base64')); };
  // Presses the visible, enabled button holding this text, at its real place on the screen.
  const tap = async (label, sel = 'button,label,input,a') => {
    const find = `(()=>{const e=[...document.querySelectorAll(${JSON.stringify(sel)})].find(e=>(e.innerText||e.value||'').includes(${JSON.stringify(label)})&&e.offsetParent&&!e.disabled&&!e.closest('[inert]'));if(!e)return null;e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`;
    let at; await until(async () => (at = await js(find))); await wait(120); at = await js(find);
    for (const type of ['mousePressed', 'mouseReleased']) await s('Input.dispatchMouseEvent', { type, x: at[0], y: at[1], button: 'left', clickCount: 1 });
  };
  const press = async (sel) => { const at = await js(`(()=>{const r=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`); for (const type of ['mousePressed', 'mouseReleased']) await s('Input.dispatchMouseEvent', { type, x: at[0], y: at[1], button: 'left', clickCount: 1 }); };
  const file = async (n, f) => { const { root } = await s('DOM.getDocument', { depth: 0 }), { nodeIds } = await s('DOM.querySelectorAll', { nodeId: root.nodeId, selector: 'input[type=file]' }); await s('DOM.setFileInputFiles', { nodeId: nodeIds[n], files: [join(DIR, f)] }); };
  return { js, text, until, shot, tap, press, file, open: (url) => s('Page.navigate', { url }) };
}
let ok = 0; const check = (name, good, extra = '') => { console.log(good ? '  ok  ' : '  FAIL', name, good ? '' : extra); if (good) ok++; else process.exitCode = 1; };
const pdfs = async () => (await readdir(PRINTED).catch(() => [])).filter((f) => !f.startsWith('test')).length;
const started = Date.now(), before = await pdfs();
const booth = await screen(1080, 1440, false), phone = await screen(390, 844, true);
async function code(c) {
  await booth.open(HOME); await booth.until('โปสการ์ด'); await wait(500);
  await booth.tap('โปสการ์ด', '.menu-card'); await booth.until(() => booth.js(`/buy|payment/.test(location.pathname)`)); await wait(300); if (await booth.js(`location.pathname==='/buy.html'`)) await booth.tap('มีรหัส Redeem'); await booth.until(() => booth.js(`location.pathname==='/payment.html'&&!!document.getElementById('code-input')`));
  await booth.js(`(()=>{const i=document.getElementById('code-input');i.value='${c}';i.dispatchEvent(new Event('input',{bubbles:true}));})()`); await wait(200); await booth.js('handleRedeem()');
}
const begin = async () => { await booth.until(() => booth.js(`!!document.getElementById('start-btn')?.offsetParent`)); await booth.js(`document.getElementById('start-btn').click()`); await booth.until(() => booth.js(`location.pathname==='/a6.html'`)); };
const admin = (method, args = {}) => fetch(BOOTH + '/__bridge/call', { method: 'POST', headers: { 'x-pb-bridge': '1', 'content-type': 'application/json' }, body: JSON.stringify({ method, args }) }).then((r) => r.json());
const board = async () => (await admin('getPostcardAdmin')).board.tickets;
async function phoneCard(link) {          // the shortest way through the phone page, up to the last button
  await phone.open('about:blank'); await phone.open(link); await phone.until('เลือกรูปบนการ์ด'); await phone.file(1, 'photo.jpg'); await phone.until(() => phone.js(`!document.querySelector('#n').disabled`)); await phone.tap('ต่อไป'); await phone.until('เลือกแบบการ์ด'); await phone.tap('ต่อไป'); await phone.until('ฝากคลิป'); await phone.tap('ข้าม'); await phone.until('อยากเขียน'); await phone.js(`document.querySelector('#pen').click()`); await phone.tap('ดูตัวอย่าง'); await phone.until('ตรวจก่อน');
}
const toPhone = async () => { await booth.tap('ทำบนมือถือ'); await booth.tap('ต่อไป'); await booth.until('บัตรคิว'); return booth.js(`document.querySelector('.phoneqr .code').title`); };
async function part2() {
  await booth.open(HOME); await booth.until('โปสการ์ด');
  console.log('Leaving half way');
  await code('D4N9P'); await begin(); await booth.tap('ทำที่ตู้นี้'); await booth.tap('ต่อไป'); await booth.until('เลือกแบบโปสการ์ด'); await booth.until(() => booth.js(`!document.getElementById('next').disabled`)); check('card is held while making it', (await board()).some((t) => t.status === 'open'));
  await booth.tap('ย้อนกลับ'); await booth.until('ทำโปสการ์ดที่ไหน'); await booth.tap('ย้อนกลับ'); await booth.until(() => booth.js(`location.pathname==='/home.html'`)); await wait(600); check('leaving gives the print back', !(await board()).length, JSON.stringify(await board()));
  console.log('Staff cancels a waiting card, customer starts again');
  await code('D4N9P'); await begin(); const link = await toPhone(), cloud = new URL(link).origin; await phoneCard(link); await phone.tap('ส่งไปพิมพ์ที่ตู้'); await phone.until('คิวถัดไปคือคุณ');
  await booth.open(BOOTH + '/admin.html'); await booth.until(() => booth.js(`document.getElementById('postcard-board')?.innerText.includes('รอพิมพ์')`)); await booth.js(`document.getElementById('postcard-card').scrollIntoView()`); await booth.shot('30-admin-queue'); await booth.js(`document.getElementById('rc-1-section').scrollIntoView()`); await booth.js(`document.getElementById('rc-1-make').value=3`); await booth.tap('สร้างโค้ด', '#rc-1-section button'); await booth.until(() => booth.js(`document.getElementById('rc-1-available').innerText==='3'||[...document.querySelectorAll('#rc-1-grid div')].filter(e=>/^[0-9A-Z]{5}$/.test(e.innerText)).length===3`)); check('admin makes postcard codes', true); await wait(400); await booth.shot('33-admin-codes'); await booth.js(`document.getElementById('postcard-card').scrollIntoView()`);
  await booth.tap('ยกเลิก คืนสิทธิ์'); await phone.until('ยกเลิกคิวนี้แล้ว'); check('phone is told and the right is given back', true);
  console.log('QR on the card');
  await code('D4N9P'); await begin(); await phoneCard(await toPhone()); await phone.tap('ส่งไปพิมพ์ที่ตู้'); await phone.until('คิวถัดไปคือคุณ'); await booth.tap('กลับหน้าแรก'); await phone.until('พิมพ์เสร็จแล้ว', 30000);
  const card = await phone.js(`fetch('${cloud}/functions/v1/postcard',{method:'POST',headers:{'content-type':'application/json','x-card-op':'view','x-card-token':localStorage.getItem('pb_postcard_token')},body:'{}'}).then(r=>r.json()).then(v=>v.cardId)`);
  await phone.open(`${cloud}/card/#${card}`); await phone.until('ความทรงจำของคุณ'); await phone.until(() => phone.js(`document.querySelector('img')?.naturalWidth>0`)); check('the QR page shows the picture', true); await phone.shot('31-viewer');
  await phone.open('about:blank'); await phone.open(`${cloud}/card/#${'0'.repeat(24)}`); await phone.until('ไม่พบไฟล์'); check('a wrong QR shows nothing', true);
  console.log('Staff print a replacement');
  const printedBefore = await pdfs(); await booth.open('about:blank'); await booth.open(BOOTH + '/admin.html'); await booth.until(() => booth.js(`document.getElementById('postcard-board')?.innerText.includes('พิมพ์แล้ววันนี้')`));
  await booth.tap('ดูการ์ดใน 1 ชั่วโมงล่าสุด'); await booth.until(() => booth.js(`document.querySelector('.postcard-old img')?.naturalWidth===1240`)); await booth.js(`document.getElementById('postcard-history').scrollIntoView({block:'end'})`); await wait(400); await booth.shot('36-admin-replace');
  await booth.tap('พิมพ์ทดแทน', '.postcard-old button'); await wait(400); check('one press only asks', await pdfs() === printedBefore); await booth.tap('ยืนยันพิมพ์คิว', '.postcard-old button');
  await booth.until(async () => await pdfs() === printedBefore + 1, 30000); await booth.until(async () => { await booth.js('loadPostcardHistory()'); return (await booth.text()).includes('ทดแทนแล้ว 1 ครั้ง'); }, 20000); check('replacement printed from the admin page', true);
  console.log('Codes and prices');
  await code('H6R5T'); await booth.until('รหัสนี้ใช้กับรูปใบเสร็จ'); await booth.shot('34-receipt-code'); await booth.tap('ไปถ่ายรูปใบเสร็จ'); await booth.until(() => booth.js(`location.pathname==='/layout.html'&&typeof Session!=='undefined'&&!!window.PhotoboothDevice`)); check('receipt code entered under postcard: led to the receipt photo', true);
  await booth.js(`PhotoboothDevice.pausePrintPass({passId:Session.authorization.passId,sessionToken:Session.authorization.sessionToken})`);
  await booth.open(BOOTH + '/buy.html?item=postcard'); await booth.until('โปสการ์ด A6 1 ใบ'); await wait(400); check('postcard price: 19 baht, only choice', (await booth.js(`document.querySelectorAll('.offer-card').length`)) === 1 && (await booth.text()).includes('19')); await booth.shot('35-price');
  await booth.open(BOOTH + '/buy.html'); await booth.until('พิมพ์ 5 ครั้ง'); check('receipt prices as before', (await booth.js(`document.querySelectorAll('.offer-card').length`)) === 3);
  console.log('Two printers');
  await admin('setPrinterName', { printerName: 'POS-80' }); check('the same machine for both is refused', (await admin('setPrinterName', { printerName: 'Brother MFC-J2340DW Printer' })).error === 'same_printer' && (await admin('setPostcard', { printerName: 'POS-80' })).error === 'same_printer');
  await booth.open(BOOTH + '/admin.html'); await booth.until(() => booth.js(`typeof window.postcardSample==='function'&&!!window.PhotoboothPrinter`));
  const seen = new Set(await readdir(PRINTED).catch(() => [])); const sent = await booth.js(`(async()=>{const c=document.createElement('canvas');c.width=576;c.height=800;const [a,b]=await Promise.all([PhotoboothPrinter.testPrint({dataUrl:c.toDataURL('image/png'),paperMode:'thermal80',printerName:'Brother MFC-J2340DW'}),PhotoboothPrinter.testPostcard({dataUrl:await postcardSample()})]);return JSON.stringify([a,b])})()`);
  const out = (await readdir(PRINTED)).filter((f) => !seen.has(f)).sort(); check('sent together: the receipt to POS-80, the postcard to its own printer', out.length === 2 && /^receipt-.*-POS-80\.png$/.test(out[0]) && /^test-.*\.pdf$/.test(out[1]), sent + out);
  await booth.js(`(async()=>{await loadPostcard();document.getElementById('postcard-card').scrollIntoView();document.querySelectorAll('[id*=pin]').forEach(e=>{if(getComputedStyle(e).position==='fixed')e.remove()})})()`); await wait(500); await booth.shot('37-two-printers');
  console.log('Switches');
  await admin('setPostcard', { phone: false }); await code('B8K3Y'); await begin(); await booth.until('เลือกแบบโปสการ์ด'); await booth.until(() => booth.js(`!document.getElementById('next').disabled`)); check('phones off: goes straight to the booth', !(await booth.text()).includes('มือถือ')); await booth.tap('ย้อนกลับ'); await wait(500);
  await admin('setPostcard', { enabled: false }); await booth.open('about:blank'); await booth.open(HOME); await booth.until(() => booth.js(`document.readyState==='complete'&&location.pathname==='/home.html'`)); await wait(500); check('postcards off: the old welcome page', !(await booth.js(`!!document.querySelector('.menu-card')`))); await booth.shot('32-home-off');
}
try {
  if (!(await admin('adminVerifyPin', { pin: '2580' })).valid || !(await admin('setPostcard', { printerName: 'Brother MFC-J2340DW', enabled: true, phone: true })).success) throw new Error('admin did not open');
  if (PART2) await part2(); else {
  await booth.open(HOME); await booth.until('โปสการ์ด'); await wait(1500); await booth.shot('01-home');
  console.log('Phone card');
  await code('B8K3Y'); await booth.until('B8K3Y').catch(() => {}); await begin(); await booth.until('ทำบนมือถือ'); await wait(800); await booth.shot('02-where');
  await booth.tap('ทำบนมือถือ'); await booth.tap('ต่อไป'); await booth.until('บัตรคิว'); await wait(500); await booth.shot('03-phone-qr');
  const link = await booth.js(`document.querySelector('.phoneqr .code').title`); check('QR holds the phone link', /\/postcard\/#[0-9a-f]{64}$/.test(link), link);
  await phone.open(link); await phone.until('เลือกรูปบนการ์ด'); await wait(500); await phone.file(1, 'photo.jpg'); await phone.until(() => phone.js(`!document.querySelector('#n').disabled`)); await phone.shot('10-phone-photo');
  await phone.tap('ต่อไป'); await phone.until('เลือกแบบการ์ด'); await wait(1500); await phone.tap('พวงกุญแจ'); await wait(200); await phone.shot('11-phone-frame');
  await phone.tap('ต่อไป'); await phone.until('ฝากคลิป'); await phone.file(1, 'long.mp4'); await phone.until('ต้องไม่เกิน 15'); check('20-second clip refused', true);
  await phone.file(1, 'clip.mp4'); await phone.until('เอาคลิปออก'); await wait(600); await phone.shot('12-phone-clip');
  await phone.tap('ต่อไป'); await phone.until('อยากเขียน'); await phone.js(`document.querySelector('#t').value='ก\\n'.repeat(5)`); await phone.tap('ดูตัวอย่าง'); await phone.until('ข้อความเกิน 3 บรรทัด'); check('phone: a 4th line is refused', true); await phone.js(`document.querySelector('#noqr').click();document.querySelector('#t').value='ขอบคุณพ่อกับแม่ ขอให้ยิ้มแบบนี้ทุกวัน'`);
  await phone.tap('ดูตัวอย่าง'); await phone.until('กลับไปเอาคลิปออก'); check('phone: a clip cannot go on a card without QR', true); await phone.shot('13-phone-words'); await phone.js(`document.querySelector('#noqr').click()`);
  await phone.tap('ดูตัวอย่าง'); await phone.until('ตรวจก่อนส่งพิมพ์'); await phone.until(() => phone.js(`!document.querySelector('#n').disabled`)); await wait(400); await phone.shot('14-phone-check');
  console.log('Booth card while the phone card waits');
  await booth.tap('กลับหน้าแรก'); await code('K7M2X'); await begin(); await booth.until('ทำที่ตู้นี้');
  await phone.tap('ส่งไปพิมพ์ที่ตู้'); await phone.until('คิวถัดไปคือคุณ'); await wait(6500); check('phone card waits while the booth is used', (await phone.text()).includes('ถัดไป') && await pdfs() === before); await phone.shot('15-phone-waiting');
  await booth.tap('ต่อไป'); await booth.until('เลือกแบบโปสการ์ด'); await booth.until(() => booth.js(`!document.getElementById('next').disabled&&[...document.querySelectorAll('.pick img')].every(i=>i.src)`)); await wait(400); await booth.shot('04-frame');
  await booth.tap('ต่อไป'); await booth.tap('อัดวิดีโอ'); await wait(200); await booth.shot('05-kind'); await booth.tap('ต่อไป'); await booth.tap('เริ่มอัด'); await wait(6500); await booth.tap('หยุดอัด'); await booth.tap('ใช้อันนี้');
  await booth.until('ชอบรูปไหน'); await wait(300); await booth.shot('06-choose'); await booth.tap('ต่อไป'); await booth.until('อยากเขียนอะไรถึงใคร'); await booth.until(() => booth.js(`!document.getElementById('next').disabled`));
  await booth.tap('พิมพ์ข้อความ'); await booth.until(() => booth.js(`!!document.querySelector('.kb')`)); check('no input field, so no Windows or browser keyboard', await booth.js(`!document.querySelector('.kb input,.kb textarea,.kb [contenteditable]')&&!/INPUT|TEXTAREA/.test(document.activeElement.tagName)`));
  const read = () => booth.js(`[...document.querySelectorAll('.kb-line [data-i]')].map(e=>e.textContent).join('')`);
  const key = async (k) => { for (let i = 0; i < 2; i++) { if (await booth.js(`[...document.querySelectorAll('.kb [data-key]')].some(b=>b.dataset.key===${JSON.stringify(k)})`)) break; await booth.press('.kb [data-act=shift]'); } await booth.press(`.kb [data-key=${JSON.stringify(k)}]`); };
  await wait(400); await key('่'); for (const k of 'ขอบคุณที่ยิ้มให้กัน') await key(k); check('typed on the booth keyboard, a loose tone mark is ignored', (await read()) === 'ขอบคุณที่ยิ้มให้กัน', await read());
  await booth.press('.kb [data-act=del]'); check('delete takes one letter', (await read()) === 'ขอบคุณที่ยิ้มให้กั', await read()); await key('น'); await wait(900); await booth.shot('40-keyboard'); await booth.press('.kb [data-act=shift]'); await wait(100); await booth.shot('41-keyboard-shift'); await booth.press('.kb [data-act=num]'); await wait(100); await booth.shot('42-keyboard-num'); await booth.press('.kb [data-act=th]');
  await booth.js(`for(let i=0;i<14;i++)for(const k of 'รักนะ ')dispatchEvent(new KeyboardEvent('keydown',{key:k}))`); const long = await read(); check('stops at 90 letters or 3 lines', long.length > 60 && long.length <= 90 && await booth.js(`document.querySelectorAll('.kb-line').length===3&&document.querySelector('.kb-left').innerText.includes('เต็มแล้ว')`), long); await wait(900); await booth.shot('43-keyboard-full');
  await booth.press('.kb [data-act=done]'); await booth.until(() => booth.js(`!document.querySelector('.kb')&&!document.getElementById('next').disabled&&document.querySelector('[data-k=type]').getAttribute('aria-pressed')==='true'`)); check('the message is on the card and can be changed again', (await booth.text()).includes('แตะเพื่อแก้ข้อความ'));
  check('booth: QR on without a tick', await booth.js(`document.querySelector('.choice input').checked===false`)); await booth.js(`document.querySelector('.choice input').click()`); await wait(1200);
  await booth.tap('พิมพ์เลย'); await booth.until('คลิปจะไม่ถูกเก็บ'); check('booth warns: clip without QR', true); await booth.js(`document.querySelector('.choice input').click()`); await wait(1200); await booth.shot('07-words');
  await booth.js(`(()=>{const b=document.getElementById('next')})()`); await booth.tap('พิมพ์เลย'); await booth.until('รับโปสการ์ดได้เลย', 60000); await wait(400); await booth.shot('08-done');
  check('booth card printed first', await pdfs() === before + 1); check('phone card still waiting', !(await phone.text()).includes('พิมพ์เสร็จ'));
  await booth.tap('กลับหน้าแรก'); await phone.until('พิมพ์เสร็จแล้ว', 45000); check('phone card printed once the booth was free', await pdfs() === before + 2); await phone.shot('16-phone-done'); await booth.until('พิมพ์เสร็จแล้ว รับได้เลย', 12000); await booth.shot('09-home-banner');
  console.log('One code = one card');
  await code('K7M2X'); await wait(2500); check('used-up code is refused', !(await booth.js(`!!document.getElementById('start-btn')?.offsetParent`))); await booth.shot('20-used-code');
  }
} catch (e) { console.log('STOPPED', e.message); process.exitCode = 1; }
if (problems.length) console.log('page errors:', [...new Set(problems)].join('\n'));
console.log(`${ok} checks ok, ${Math.round((Date.now() - started) / 1000)} s`);
await send('Browser.close').catch(() => {}); setTimeout(() => process.exit(), 300);
