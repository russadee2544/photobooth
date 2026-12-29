// Draws everything that prints on pre-cut A6 paper (105 x 148 mm) at 300 dpi. Coordinates are millimetres.
// Paper is cut by hand, so nothing that matters sits within 5 mm of an edge.
export const DPM = 300 / 25.4;
export const PROMPTS = ['ปีนี้ อยากขอบคุณ…', 'ปีหน้า ขอให้…', 'กำลังใจเล็ก ๆ ถึงใครสักคน'];
// From the owner's Canva postcard: photo on top, writing on the left, shop stamp and QR on the right.
// boxes: x, y, width, lines. top: first line below the heading. pitch: space between lines.
export const CARD = { slot: 105 / 72, w: 105, h: 148, top: 4.6, pitch: 6.9, head: 3, boxes: [[7, 86.4, 54, 2], [7, 105, 54, 2], [7, 123.6, 54, 2]] };
// The frames customers can choose. Add a design here (key = letters, digits, dashes) and it appears at the booth and on phones.
// insert: size in millimetres of the cut-out for the keychain, or null.
export const CARD_FRAMES = {
  classic: { name: 'โปสการ์ด', sub: 'รูปใหญ่ มีที่ให้เขียน', insert: null },
  'classic-keychain': { name: 'โปสการ์ด + พวงกุญแจ', sub: 'ตัดส่วนล่างใส่กรอบพวงกุญแจได้', insert: { w: 30, h: 40 } },
};
// A typed message is one text of at most 3 lines. Measured on the card: about 90 characters still fit at 3.8 mm, the
// smallest size that reads well. Short messages are drawn larger. x, width, first line, space between lines, largest size.
export const MAX_TEXT = 90;
const MESSAGE = { card: { x: 7, w: 54, y: 104.5, pitch: 13.5, size: 6 }, insert: { x: 5, w: 62, y: 85.8, pitch: 6.8, size: 4.6 } };
const words = new Intl.Segmenter('th', { granularity: 'word' }), letters = new Intl.Segmenter('th', { granularity: 'grapheme' });
const cover = (c, img, x, y, w, h) => { const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height, s = Math.max(w / iw, h / ih); c.drawImage(img, (iw - w / s) / 2, (ih - h / s) / 2, w / s, h / s, x, y, w, h); };
const pen = document.createElement('canvas').getContext('2d');
function wrap(text, width, size) {        // -> [{text, start}], breaking between Thai words
  pen.font = `400 ${size * 10}px ${HAND}`; const wide = (s) => pen.measureText(s.trimEnd()).width > width * 10;
  const lines = [{ text: '', start: 0 }];
  for (const { segment, index } of words.segment(text)) {
    if (segment === '\n') { lines.push({ text: '', start: index + 1 }); continue; }
    const parts = wide(segment) ? [...letters.segment(segment)].map((l) => [l.segment, index + l.index]) : [[segment, index]];
    for (const [s, i] of parts) { const l = lines.at(-1); if (l.text && wide(l.text + s)) lines.push({ text: s, start: i }); else l.text += s; }
  }
  return lines;
}
/** The largest size at which the message fits in 3 lines: {size, lines}, or null when it is too long. */
export function fitMessage(text, insert) {
  const m = insert ? MESSAGE.insert : MESSAGE.card;
  for (let size = m.size; size > 3.75; size -= .2) { const lines = wrap(text, m.w, size); if (lines.length <= 3) return { size, lines }; }
  return null;
}
/** Call once before fitMessage, so it measures with the real handwriting font. */
export const messageFont = () => document.fonts.load('400 20px Sriracha', 'กA2').catch(() => {});
function message(c, text, insert) {       // false = did not fit
  const m = insert ? MESSAGE.insert : MESSAGE.card, fit = fitMessage(text.trim(), insert);
  c.save(); c.strokeStyle = '#8f8768'; c.lineWidth = .25; c.setLineDash([.5, .5]);
  for (let k = 0; k < 3; k++) { c.beginPath(); c.moveTo(m.x, m.y + k * m.pitch + 1.4); c.lineTo(m.x + m.w, m.y + k * m.pitch + 1.4); c.stroke(); }
  c.restore();
  if (fit) { c.font = `400 ${fit.size}px ${HAND}`; c.fillStyle = PEN; c.textAlign = 'left'; fit.lines.forEach((l, k) => c.fillText(l.text.trimEnd(), m.x, m.y + k * m.pitch)); }
  return !!fit;
}
function qr(c, text, x, y, size) {
  const code = new QRCode(document.createElement('div'), { text, width: 64, height: 64, correctLevel: QRCode.CorrectLevel.M })._oQRCode, n = code.getModuleCount();
  const cell = Math.floor(size * DPM / (n + 8)), off = Math.round((size * DPM - cell * n) / 2), X = Math.round(x * DPM) + off, Y = Math.round(y * DPM) + off;
  c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = '#000'; for (let i = 0; i < n; i++) for (let k = 0; k < n; k++) if (code.isDark(i, k)) c.fillRect(X + k * cell, Y + i * cell, cell, cell); c.restore();
}
const HAND = 'Sriracha, Prompt, sans-serif', SERIF = '"Gilda Display", Georgia, serif', OLIVE = '#4C5338', PEN = '#1f489f';
let logo; const loadLogo = () => (logo ??= new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => { logo = null; ok(null); }; i.src = '/a6/logo-block.svg'; }));
function paper(c, x, y, w, h) {      // warm paper with a fine, always identical grain
  c.fillStyle = '#f6f3ea'; c.fillRect(x, y, w, h);
  const g = document.createElement('canvas'); g.width = Math.round(w * 6); g.height = Math.round(h * 6); const q = g.getContext('2d'), img = q.createImageData(g.width, g.height); let s = 7;
  for (let i = 0; i < img.data.length; i += 4) { s = (s * 1103515245 + 12345) & 0x7fffffff; img.data[i] = 110; img.data[i + 1] = 95; img.data[i + 2] = 60; img.data[i + 3] = (s >> 16) % 15; }
  q.putImageData(img, 0, 0); c.drawImage(g, x, y, w, h);
}
function stamp(c, x, y, logoW, img) { // perforated white edge, the shop's logo block untouched inside
  const edge = 1.8, lw = logoW, lh = logoW * 127.68 / 99.36, w = lw + 2 * edge, h = lh + 2 * edge, nx = 10, ny = 12;
  const s = document.createElement('canvas'); s.width = Math.ceil(w * DPM); s.height = Math.ceil(h * DPM); const q = s.getContext('2d'); q.scale(DPM, DPM);
  q.fillStyle = '#fff'; q.fillRect(0, 0, w, h); q.globalCompositeOperation = 'destination-out';
  const hole = (a, b) => { q.beginPath(); q.arc(a, b, .58, 0, 7); q.fill(); };
  for (let i = 0; i <= nx; i++) { hole(i * w / nx, 0); hole(i * w / nx, h); } for (let i = 0; i <= ny; i++) { hole(0, i * h / ny); hole(w, i * h / ny); }
  q.globalCompositeOperation = 'source-over'; if (img) q.drawImage(img, edge, edge, lw, lh); else { q.fillStyle = '#535831'; q.fillRect(edge, edge, lw, lh); }
  c.save(); c.shadowColor = '#3a352455'; c.shadowBlur = .9 * DPM; c.shadowOffsetY = .3 * DPM; c.drawImage(s, x, y, w, h); c.restore();
}
function postmark(c, x, y, rad) {
  c.save(); c.translate(x, y); c.rotate(-.16); c.strokeStyle = c.fillStyle = PEN; c.globalAlpha = .88; c.lineWidth = .32;
  for (const q of [rad, rad - 2.9]) { c.beginPath(); c.arc(0, 0, q, 0, 7); c.stroke(); }
  const ring = (s, mid, flip) => { // Thai vowels and tone marks stay with their letter
    const parts = [...new Intl.Segmenter('th', { granularity: 'grapheme' }).segment(s)].map((p) => p.segment), base = rad - (flip ? .85 : 2.1), widths = parts.map((p) => c.measureText(p).width + .12), total = widths.reduce((a, b) => a + b, 0);
    let at = -total / 2; parts.forEach((p, i) => { const a = (at + widths[i] / 2) / base; at += widths[i]; c.save(); c.rotate(flip ? mid - a : mid + a); c.translate(0, flip ? base : -base); c.fillText(p, 0, 0); c.restore(); });
  };
  c.textAlign = 'center'; c.font = '600 1.75px Prompt'; ring('ณ บ้านใหม่ ไออุ่น', 0, false); ring('ตะโหมด พัทลุง', 0, true);
  const n = new Date(); c.font = '700 2.5px Prompt'; c.fillText(`${n.getDate()}.${n.getMonth() + 1}`, 0, .1); c.font = '600 1.9px Prompt'; c.fillText(String(n.getFullYear() + 543), 0, 2.5);
  c.restore();
}
/** handwrite: empty lines with the shop's prompts, to fill in with a pen. Otherwise text is printed. Returns {canvas, overflow: text did not fit} */
export async function renderCard({ insert, photo, text: typed = '', handwrite, qrUrl, qrLabel = 'สแกนดูความทรงจำ' }) {
  const d = CARD, canvas = document.createElement('canvas'); let overflow = false;
  canvas.width = Math.round(d.w * DPM); canvas.height = Math.round(d.h * DPM);
  await Promise.all(['600 20px Prompt', '800 20px "Prompt"', '400 20px Prompt', '500 20px "Prompt"', '600 20px "Prompt"', '700 20px Prompt', '400 20px Sriracha', '400 20px "Gilda Display"'].map((f) => document.fonts.load(f, 'กA2').catch(() => {})));
  const c = canvas.getContext('2d'); c.scale(DPM, DPM); c.textBaseline = 'alphabetic';
  const text = (s, x, y, font, color, align = 'left') => { c.font = font; c.fillStyle = color; c.textAlign = align; c.fillText(s, x, y); };
  paper(c, 0, 0, d.w, d.h); cover(c, photo, 0, 0, 105, 72);
  if (insert) {
    // Millimetres. Keep both sides separate so either can be trimmed without folding thick paper.
    const { w, h } = insert, y = 143 - h, gap = 2, back = 5 + w + gap;
    const date = new Intl.DateTimeFormat('th-TH', {day:'numeric',month:'short',year:'numeric',timeZone:'Asia/Bangkok'}).format(new Date());
    const label = (s,x,cy,width,size=2.6,color=OLIVE) => {
      c.font = '600 '+size+'px Prompt'; c.fillStyle=color; c.textAlign='center'; c.fillText(s,x,cy,width);
    };
    const code = (x,cy,side) => {
      c.fillStyle='#fff'; c.fillRect(x-side/2,cy-side/2,side,side);
      qr(c,qrUrl,x-side/2,cy-side/2,side);
    };
    const cut = (x) => {
      c.save(); c.lineWidth=.15; c.strokeStyle='#827d6d'; c.setLineDash([1,.8]);
      c.strokeRect(x,y,w,h); c.restore();
    };
    label('POSTCARD   /   '+date,36,77,60,2.8);
    const pitch = (y-82.5)/3;
    if(!handwrite) overflow=!message(c,typed,insert);
    else ['ปีนี้อยากจำ','ปีหน้าอยากลอง','ฝากถึงตัวเอง'].forEach((title,i)=>{
      const base=79+(i+1)*pitch;
      c.textAlign='left'; c.fillStyle=OLIVE; c.font='500 2.7px Prompt'; c.fillText(title,5,base-1);
      const start=6+c.measureText(title).width;
      c.fillStyle='#a69e85'; c.fillRect(start,base,67-start,.13);
    });
    if(qrUrl){
      const side=Math.min(26,y-79);
      code(85,72.5+side/2,side);
      label(qrLabel,85,75.9+side,29,2.5);
    }else stamp(c,76,75,14,await loadLogo());
    c.fillStyle='#fff'; c.fillRect(5,y,w,h); c.fillRect(back,y,w,h);
    // Fit the entire group portrait instead of cutting off people at the edges.
    const ratio=photo.width/photo.height;
    const pw=Math.min(w-2,(h-11)*ratio), ph=pw/ratio;
    c.drawImage(photo,5+(w-pw)/2,y+(h-ph)/2-1,pw,ph);
    label('A MOMENT TO KEEP',5+w/2,y+4,w-3,1.9);
    label(date,5+w/2,y+h-3,w-3,2.3,PEN);
    if(qrUrl){
      const side=Math.min(28,w-2,h-7);
      code(back+w/2,y+h/2-1.8,side);
      label(qrLabel,back+w/2,y+h-2.6,w-3,2.35);
    }else{
      label('อย่าลืมคนที่',back+w/2,y+h/2-1,w-4,3);
      label('คุณอยากเป็น',back+w/2,y+h/2+4,w-4,3);
    }
    c.save(); c.strokeStyle='#827d6d'; c.lineWidth=.15; c.setLineDash([1,.8]);
    c.beginPath(); c.moveTo(0,y); c.lineTo(105,y); c.stroke(); c.restore();
    cut(5);cut(back);
    const right=(back+w+100)/2, span=98-back-w;
    stamp(c,right-8,y+1,12,await loadLogo()); postmark(c,right-6,y+16,6);
    label('ตัดตามเส้นประ',right,137,span);
    label('ประกบหลังชนกัน',right,142,span,2.35);
    return {canvas,overflow};
  }
  text('POSTCARD', 48, 83, `400 7.4px ${SERIF}`, '#2B2A1C', 'center');
  c.fillStyle = '#2B2A1C'; c.fillRect(65, 90, .75, 52); c.fillRect(66.3, 90, .2, 52);
  stamp(c, 80.4, 75.6, 15, await loadLogo()); postmark(c, 77, 102.6, 7.6);
  c.save(); c.strokeStyle = PEN; c.globalAlpha = .75; c.lineWidth = .35; for (let k = 0; k < 4; k++) { c.beginPath(); for (let x = 85.4; x <= 99; x += .3) c.lineTo(x, 101.6 + k * 1.7 + .45 * Math.sin((x - 85.4) * 1.5)); c.stroke(); } c.restore();
  if (qrUrl) {
    c.fillStyle = '#fff'; c.beginPath(); c.roundRect(71.5, 111.6, 26, 26, 1.6); c.fill(); c.strokeStyle = OLIVE; c.lineWidth = .3; c.stroke();
    qr(c, qrUrl, 72, 112.1, 25); text(qrLabel, 84.5, 141.6, '600 2.75px Prompt', OLIVE, 'center');
  }
  const { top, pitch, head } = d;
  if (!handwrite) overflow = !message(c, typed, null);
  else d.boxes.forEach(([x, y, w, n], i) => {
    text(PROMPTS[i], x, y + 3.8, `600 ${head}px Prompt`, OLIVE);
    c.strokeStyle = '#8f8768'; c.lineWidth = .25;
    for (let k = 1; k <= n; k++) { c.beginPath(); c.moveTo(x, y + top + k * pitch); c.lineTo(x + w, y + top + k * pitch); c.setLineDash([.5, .5]); c.stroke(); c.setLineDash([]); }
  });
  return { canvas, overflow };
}

// ---- sticker sheets: the same photo grid on every sheet, a different frame layer around it
export const SHEETS = { 4: { cols: 2, rows: 2 }, 6: { cols: 2, rows: 3 }, 9: { cols: 3, rows: 3 } };
const M = 6, GAP = 3, FOOT = 13, W = 105, H = 148;
export const cellSize = (n) => ({ w: (W - 2 * M - (SHEETS[n].cols - 1) * GAP) / SHEETS[n].cols, h: (H - 2 * M - FOOT - (SHEETS[n].rows - 1) * GAP) / SHEETS[n].rows });
const scatter = (c, step, fn) => { for (let y = 0, k = 0; y <= H + step; y += step, k++) for (let x = (k % 2) * step / 2; x <= W + step; x += step) { c.save(); c.translate(x, y); fn(c, k); c.restore(); } };
const heart = (c, s) => { c.beginPath(); c.moveTo(0, s); c.bezierCurveTo(-s * 1.7, -s * .2, -s * .8, -s * 1.3, 0, -s * .4); c.bezierCurveTo(s * .8, -s * 1.3, s * 1.7, -s * .2, 0, s); c.fill(); };
const star = (c, s) => { c.beginPath(); for (let i = 0; i < 10; i++) { const q = i % 2 ? s * .45 : s, a = i * Math.PI / 5; c.lineTo(q * Math.sin(a), -q * Math.cos(a)); } c.fill(); };
export const FRAMES = {
  dots: { name: 'จุดแดง', bg: '#d7362b', ink: '#fff', draw: (c) => { c.fillStyle = '#fff'; scatter(c, 7, () => { c.beginPath(); c.arc(0, 0, 1.1, 0, 7); c.fill(); }); } },
  hearts: { name: 'หัวใจ', bg: '#ffd3dc', ink: '#b3243f', draw: (c) => { c.fillStyle = '#ee6b86'; scatter(c, 10, () => heart(c, 1.9)); } },
  night: { name: 'ดาวกลางคืน', bg: '#1c2a52', ink: '#ffe08a', draw: (c) => { c.fillStyle = '#ffe08a'; scatter(c, 11, (_, k) => star(c, k % 2 ? 1.2 : 2)); } },
  check: { name: 'ตาราง', bg: '#fbf8f2', ink: '#141210', draw: (c) => { c.fillStyle = '#e3d2b3'; for (let y = 0; y < H / 6; y++) for (let x = y % 2; x < W / 6; x += 2) c.fillRect(x * 6, y * 6, 6, 6); } },
  plain: { name: 'ขาวเรียบ', bg: '#ffffff', ink: '#141210', draw: () => {} },
};
/** photos: chosen pictures in order; they repeat until every cell is filled */
export async function renderSheet({ n, frame, photos }) {
  await document.fonts.load('600 20px Prompt', 'ก').catch(() => {});
  const f = FRAMES[frame], { cols } = SHEETS[n], z = cellSize(n), canvas = document.createElement('canvas');
  canvas.width = Math.round(W * DPM); canvas.height = Math.round(H * DPM);
  const c = canvas.getContext('2d'); c.scale(DPM, DPM); c.fillStyle = f.bg; c.fillRect(0, 0, W, H); f.draw(c);
  for (let i = 0; i < n; i++) {
    const x = M + (i % cols) * (z.w + GAP), y = M + Math.floor(i / cols) * (z.h + GAP);
    c.fillStyle = '#fff'; c.beginPath(); c.roundRect(x - .8, y - .8, z.w + 1.6, z.h + 1.6, 3.4); c.fill();
    c.save(); c.beginPath(); c.roundRect(x, y, z.w, z.h, 2.8); c.clip(); cover(c, photos[i % photos.length], x, y, z.w, z.h); c.restore();
  }
  const d = new Date(), stamp = `MEMORIES  ${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()}`;
  c.font = '600 4.2px Prompt'; const tw = c.measureText(stamp).width + 9;
  c.fillStyle = f.bg; c.beginPath(); c.roundRect((W - tw) / 2, H - M - 9, tw, 8, 4); c.fill();
  c.fillStyle = f.ink; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(stamp, W / 2, H - M - 4.8);
  return canvas;
}
