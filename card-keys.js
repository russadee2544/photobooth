// The booth's own on-screen keyboard for the postcard message. There is no input field anywhere, so neither the
// browser nor Windows opens its own keyboard. What does not fit in the card's 3 lines cannot be typed.
import { MAX_TEXT, fitMessage } from './a6-draw.js';

// Kedmanee, the layout on Thai phones and computers. Each row: normal keys, then the same keys with shift.
const TH = [['ๅ/-ภถุึคตจขช', '+๑๒๓๔ู฿๕๖๗๘๙'], ['ๆไำพะัีรนยบล', '๐"ฎฑธํ๊ณฯญฐ,'], ['ฟหกดเ้่าสวง', 'ฤฆฏโฌ็๋ษศซ.'], ['ผปแอิืทมใฝ', '()ฉฮฺ์?ฒฬฦ']];
const EN = [['1234567890', '1234567890'], ['qwertyuiop', 'QWERTYUIOP'], ['asdfghjkl', 'ASDFGHJKL'], ['zxcvbnm', 'ZXCVBNM']];
const NUM = [['1234567890', '1234567890'], ['-/:;()฿&@"', '-/:;()฿&@"'], ['.,?!\'+=%#~', '.,?!\'+=%#~'], ['♥★☺♪☀☾', '♥★☺♪☀☾']];
const MARK = /[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/, HOLDS_MARK = /[\u0E01-\u0E2E\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/;
const graphemes = new Intl.Segmenter('th', { granularity: 'grapheme' });

export function insertKey(text, at, key) {      // a vowel or tone mark needs a letter to sit on, and only one of each
  const before = text.slice(0, at);
  if ((MARK.test(key) || key === 'ำ') && (!HOLDS_MARK.test(before.at(-1) ?? '') || before.at(-1) === key)) return null;
  if (key === ' ' && (!before || /\s$/.test(before))) return null;
  return before + key + text.slice(at);
}

const CSS = `
.kb{position:fixed;inset:0;z-index:50;display:flex;flex-direction:column;gap:.6em;padding:.8em;background:var(--paper);color:var(--ink);touch-action:none;animation:kb-up .22s ease-out}
@keyframes kb-up{from{transform:translateY(100%)}}
.kb .kb-top{display:flex;align-items:center;justify-content:space-between;gap:1em;font-weight:700;font-size:1.15em}
.kb .kb-top button{min-height:2.7em;padding:0 1.2em;background:var(--card);border:2px solid var(--ink);border-radius:99px;font-size:.85em}
.kb .kb-prev{flex:1;min-height:0;position:relative}.kb .kb-prev canvas{position:absolute;inset:0;margin:auto;max-width:100%;max-height:100%;box-shadow:0 8px 20px #0003}
.kb>div:nth-child(3){width:100%;max-width:41em;margin:auto}.kb .kb-box{position:relative;background:#fff;border:3px solid var(--ink);border-radius:1em;padding:.4em 1em .3em}.kb .kb-box.full{border-color:var(--red);animation:kb-no .25s}
@keyframes kb-no{25%{transform:translateX(-.4em)}75%{transform:translateX(.4em)}}
.kb .kb-line{font:400 2em/1.6 Sriracha,Prompt,sans-serif;height:1.6em;white-space:pre;color:#1f489f;border-bottom:1px dashed #cfc7b8}
.kb .kb-line:last-child{border:0}.kb .kb-hint{color:#8a806d}
.kb .kb-caret{display:inline-block;width:3px;height:1.15em;margin:0 -1.5px;vertical-align:-.2em;background:var(--red);animation:kb-blink 1s steps(2,jump-none) infinite}@keyframes kb-blink{to{opacity:0}}
.kb .kb-left{text-align:right;font-weight:600;min-height:1.5em}.kb .kb-left.full{color:#a3170d}
.kb .kb-keys{display:grid;gap:.38em}.kb .kb-row{display:flex;gap:.32em;justify-content:center}
.kb .kb-row button{flex:1 1 0;min-width:0;height:3.1em;padding:0;display:grid;place-items:center;background:var(--card);border:2px solid var(--ink);border-radius:.55em;box-shadow:0 .14em 0 var(--ink);font:500 1em/1 Prompt,sans-serif}
/* Letters in a looped Thai font (Leelawadee UI is on every Windows, for when the internet is down).
   As on a real keyboard: the letter you get now is large at the bottom right, the shift one small and pale at the top left. */
.kb .kb-row button.ch{position:relative;font:600 1.5em/1 Sarabun,'Leelawadee UI',Prompt,sans-serif;height:2.0667em}
.kb .kb-row .k,.kb .kb-row .alt{position:absolute;display:grid;line-height:1.2}
.kb .kb-row .k{right:.3em;bottom:.2em}.kb .kb-row .alt{left:.42em;top:.14em;font-size:.54em;font-weight:400;opacity:.55}
.kb .kb-row button.one .k{position:static}
/* a vowel or tone mark sits on a pale letter: the pale one is drawn over the dark one */
.kb .kb-row .mark>*,.kb .kb-row .mark::after{grid-area:1/1}.kb .kb-row .mark::after{content:'อ';color:#d3cbbb;-webkit-text-stroke:.05em #d3cbbb}
.kb .kb-row button.ic{font-size:1.6em;height:1.9375em;border-radius:.344em;box-shadow:0 .0875em 0 var(--ink)}
.kb .kb-row button:active,.kb .kb-row button.on{background:var(--ink);color:#fff}.kb .kb-row .w2{flex-grow:1.6}.kb .kb-row .space{flex-grow:4}
.kb .kb-row .go{flex-grow:2.4;background:var(--red);color:#fff;font-weight:700}
.kb .kb-ask{position:absolute;inset:0;display:grid;place-content:center;justify-items:center;gap:1em;background:#f3eee4f2;font-size:1.6em;font-weight:700}
.kb .kb-ask button{min-height:3em;padding:0 2em;background:var(--red);color:#fff;border:3px solid var(--ink);border-radius:1em}
@media(max-height:700px){.kb .kb-prev{display:none}.kb{justify-content:space-between}.kb .kb-line{font-size:1.4em}.kb .kb-row button{height:2.4em}.kb .kb-row button.ic{height:1.5em}.kb .kb-row button.ch{height:1.6em}.kb .kb-row .k{bottom:0;right:.5em}.kb .kb-row .alt{top:.1em}}
@media(prefers-reduced-motion:reduce){.kb,.kb .kb-box.full{animation:none}}`;

/** Opens the keyboard. preview(text) -> canvas of the card. done(text) or cancel() is called once. */
export function openKeys({ text = '', insert = null, preview, done, cancel }) {
  if (!document.getElementById('kb-css')) document.head.append(Object.assign(document.createElement('style'), { id: 'kb-css', textContent: CSS }));
  const root = document.createElement('div'); root.className = 'kb'; root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', 'พิมพ์ข้อความ');
  root.innerHTML = '<div class="kb-top"><span>พิมพ์ข้อความ</span><button type="button" data-act="cancel">ยกเลิก</button></div><div class="kb-prev"><canvas width="1240" height="898"></canvas></div><div><div class="kb-box"></div><div class="kb-left" role="status"></div></div><div class="kb-keys"></div>';
  const $ = (s) => root.querySelector(s), box = $('.kb-box'), left = $('.kb-left'), keys = $('.kb-keys');
  let at = text.length, page = 'th', shift = false, drawTimer = 0, run = 0, repeat = 0, quiet = 0, open = true;

  const button = (label, act, cls = '') => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.dataset[act.length > 1 && act !== '\n' ? 'act' : 'key'] = act; b.className = cls; return b; };
  const layout = () => {
    const set = { th: TH, en: EN, num: NUM }[page];
    keys.replaceChildren(...set.map((pair, i) => {
      const row = document.createElement('div'); row.className = 'kb-row';
      const face = (k, cls) => { const f = document.createElement('span'), s = document.createElement('span'), m = MARK.test(k); f.className = cls + (m ? ' mark' : ''); s.textContent = m ? 'อ' + k : k; f.append(s); return f; };
      const other = [...pair[shift ? 0 : 1]], two = page === 'th';      // English capitals and signs need no second letter on the key
      const chars = [...pair[shift ? 1 : 0]].map((k, n) => { const b = button('', k, two ? 'ch' : 'ch one'); b.setAttribute('aria-label', k); b.append(...(two ? [face(other[n], 'alt')] : []), face(k, 'k')); return b; });
      const last = i === set.length - 1, up = button('⇧', 'shift', 'w2 ic' + (shift ? ' on' : '')); up.setAttribute('aria-label', 'ยกแคร่');
      const del = button('⌫', 'del', 'w2 ic'); del.setAttribute('aria-label', 'ลบ');
      row.append(...(last && page !== 'num' ? [up] : []), ...chars, ...(last ? [del] : [])); return row;
    }), Object.assign(document.createElement('div'), { className: 'kb-row' }));
    const enter = button('↵', '\n', 'w2 ic'); enter.setAttribute('aria-label', 'ขึ้นบรรทัดใหม่');
    keys.lastChild.append(...(page === 'num' ? [button('กขค', 'th', 'w2'), button('ABC', 'en', 'w2')] : [button('123 ♥', 'num', 'w2'), page === 'th' ? button('ABC', 'en', 'w2') : button('กขค', 'th', 'w2')]), button('เว้นวรรค', ' ', 'space'), enter, button('เสร็จแล้ว', 'done', 'go'));
  };
  const render = () => {
    const lines = fitMessage(text, insert)?.lines ?? [{ text, start: 0 }], caret = document.createElement('i'); caret.className = 'kb-caret'; let put = false;
    const at_ = lines.findLastIndex((l) => l.start <= at);
    box.replaceChildren(...[0, 1, 2].map((n) => {
      const row = document.createElement('div'), l = lines[n]; row.className = 'kb-line'; row.dataset.n = n;
      if (!text && n === 0) { row.append(caret); const h = document.createElement('span'); h.className = 'kb-hint'; h.textContent = 'แตะตัวอักษรด้านล่างเพื่อพิมพ์'; row.append(h); return row; }
      if (!l) return row;
      for (const { segment, index } of graphemes.segment(l.text)) { const i = l.start + index; if (n === at_ && !put && i >= at) { row.append(caret); put = true; } const s = document.createElement('span'); s.textContent = segment; s.dataset.i = i; s.dataset.end = i + segment.length; row.append(s); }
      if (n === at_ && !put) { row.append(caret); put = true; }
      return row;
    }));
    clearTimeout(drawTimer); drawTimer = setTimeout(async () => { const me = ++run, c = await preview(text); if (!open || me !== run) return; const p = $('canvas'); p.getContext('2d').drawImage(c, 0, c.height - p.height, p.width, p.height, 0, 0, p.width, p.height); }, 180);
  };
  const say = (full) => { left.classList.toggle('full', !!full); left.textContent = full || `เหลืออีก ${MAX_TEXT - text.length} ตัวอักษร · ไม่เกิน 3 บรรทัด`; };
  const no = () => { box.classList.remove('full'); void box.offsetWidth; box.classList.add('full'); setTimeout(() => box.classList.remove('full'), 400); say('เต็มแล้ว ลบบางคำก่อนถ้าอยากพิมพ์เพิ่ม'); };
  const type = (key) => {
    const next = insertKey(text, at, key); if (next === null) return;
    if (next.length > MAX_TEXT || !fitMessage(next, insert)) return no();
    text = next; at += key.length; render(); say(); if (shift) { shift = false; layout(); }
  };
  const del = () => { if (!at) return; text = text.slice(0, at - 1) + text.slice(at); at--; render(); say(); };      // one mark at a time, as Thai typists expect
  const close = (then) => { open = false; stopRepeat(); clearTimeout(drawTimer); clearTimeout(quiet); removeEventListener('keydown', onKey); root.remove(); then?.(); };
  const stopRepeat = () => { clearTimeout(repeat); repeat = 0; };
  const act = (a) => {
    if (a === 'done') return close(() => done(text.trim()));
    if (a === 'cancel') return close(cancel);
    if (a === 'del') { del(); const again = () => { del(); repeat = setTimeout(again, 80); }; stopRepeat(); repeat = setTimeout(again, 450); return; }
    if (a === 'shift') shift = !shift; else if (a !== 'stay') { page = a; shift = false; }
    layout();
  };
  const onKey = (e) => { if (e.ctrlKey || e.altKey || e.metaKey) return; if (e.key === 'Backspace') del(); else if (e.key === 'Enter') type('\n'); else if (e.key === 'Escape') act('cancel'); else if ([...e.key].length === 1) type(e.key); else return; e.preventDefault(); awake(); };
  // The booth returns to its first page after 90 quiet seconds; ask first, so a message is not lost while thinking.
  const awake = () => { root.querySelector('.kb-ask')?.remove(); clearTimeout(quiet); quiet = setTimeout(() => { const a = document.createElement('div'); a.className = 'kb-ask'; a.innerHTML = '<span>ยังพิมพ์อยู่ไหม</span><button type="button" data-act="stay">พิมพ์ต่อ</button>'; root.append(a); }, 60_000); };
  root.addEventListener('pointerdown', (e) => {
    const asked = !!root.querySelector('.kb-ask'); awake(); if (asked) return;
    const b = e.target.closest('button'), line = e.target.closest('.kb-line');
    if (b) { e.preventDefault(); if (b.dataset.act) act(b.dataset.act); else type(b.dataset.key); return; }
    if (line && text) {      // put the cursor where the finger is
      const spans = [...line.querySelectorAll('[data-i]')], s = spans.find((x) => e.clientX < x.getBoundingClientRect().right), all = [...box.querySelectorAll('[data-i]')];
      if (s) { const r = s.getBoundingClientRect(); at = e.clientX < r.x + r.width / 2 ? +s.dataset.i : +s.dataset.end; } else at = spans.length ? +spans.at(-1).dataset.end : +all.at(-1).dataset.end;
      render();
    }
  });
  for (const t of ['pointerup', 'pointercancel']) root.addEventListener(t, stopRepeat);
  root.addEventListener('contextmenu', (e) => e.preventDefault());
  addEventListener('keydown', onKey);
  layout(); render(); say(); awake(); document.body.append(root);
  return () => { if (open) close(); };
}
