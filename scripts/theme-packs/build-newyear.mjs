// Builds the New Year pack (80 mm receipts, one photo, 9:16) from the owner's Canva design "#2026":
//   phototop     photo on top, open space below for stickers (and the customer's own words)
//   photobottom  open space on top, photo below
//   double       one photo twice: behind a torn paper edge, and in front inside a white border
//   Inputs (Canva exports 1080 x 1920, scripts/theme-packs/newyear-src/):
//     paper-phototop.png, paper-photobottom.png, paper-double.png   papers without the sample photos
//     double-border.png    tape strips and white border (transparent)
//     double-mask-src.png  the torn-edge shape alone (its outline is the mask)
//   Output: public/theme-packs/newyear/*.png, public/theme-packs/newyear-80mm.json
// Usage: node scripts/theme-packs/build-newyear.mjs
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..', '..');
const src = join(import.meta.dirname, 'newyear-src');
const outDir = join(root, 'public', 'theme-packs', 'newyear');
mkdirSync(outDir, { recursive: true });

const W = 576, H = 1024, K = W / 1080;
const r = (v) => Math.round(v * K);
const FRONT = { x: r(160.88), y: r(450.81), width: r(758.24), height: r(970.12) };   // white-bordered photo
const BACK = { x: 0, y: 0, width: W, height: r(1102) };                               // torn-edge background copy

const q = (p) => p.replace(/'/g, "''");
const calls = [
  ...['phototop', 'photobottom', 'double'].map((n) =>
    `[NewYearTheme]::Paper('${q(join(src, `paper-${n}.png`))}', '${q(join(outDir, `${n}-paper.png`))}', ${W}, ${H})`),
  `[NewYearTheme]::DoubleOver('${q(join(src, 'double-mask-src.png'))}', '${q(join(src, 'double-border.png'))}', '${q(join(outDir, 'double-over.png'))}', ${W}, ${H}, ${BACK.x}, ${BACK.y}, ${BACK.width}, ${BACK.height}, ${FRONT.x}, ${FRONT.y}, ${FRONT.width}, ${FRONT.height})`,
];
execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
  `$ErrorActionPreference='Stop'; Add-Type -ReferencedAssemblies System.Drawing -Path '${q(join(import.meta.dirname, 'newyear-render.cs'))}'; ${calls.join('; ')}`], { stdio: 'inherit' });

const ASSET = (name) => `/theme-packs/newyear/${name}`;
const slot = (index, box, extra = {}) => ({ index, ...box, rotation: 0, zIndex: index, focusX: 0.5, focusY: 0.42, shape: 'rectangle', ...extra });
// The customer's own words (typed on their phone) go in the open space.
const message = (y, height) => ({ id: 'message', name: 'Customer message', type: 'text', placement: 'front', x: 40, y, width: W - 80, height,
  rotation: 0, zIndex: 50, opacity: 1, visible: true, text: '{message}', fontFamily: 'Prompt', fontWeight: 500, fontSize: 40,
  color: '#111111', align: 'center', lineHeight: 1.35, autoFit: true });

function template(id, name, layoutId, slots, artboard) {
  return {
    schemaVersion: 1,
    templateId: `custom_pack_newyear_80_${id}`,
    layoutId,
    name,
    type: 'thermal80',
    orientation: 'portrait',
    enabled: true,
    isCustom: true,
    canvas: {
      width: W, height: H, dpi: 203, backgroundColor: '#FFFFFF',
      backgroundImage: ASSET(`${id}-paper.png`), backgroundFitMode: 'stretch',
      safeMargin: { top: 0, bottom: 0, left: 0, right: 0 },
      bleedMargin: { top: 0, bottom: 0, left: 0, right: 0 },
    },
    overlay: { url: '', zIndex: 100, fitMode: 'cover' },
    artboard,
    slots,
    decorate: { stickers: 'newyear' },
    printSettings: { printTwoPerPage: false, paperSize: '80mm' },
  };
}

const templates = [
  template('phototop', 'ความทรงจำปีนี้ · รูปด้านบน', '1_1x1', [slot(1, { x: 0, y: 0, width: W, height: H / 2 })], [message(600, 300)]),
  template('photobottom', 'ความทรงจำปีนี้ · รูปด้านล่าง', '1_1x1', [slot(1, { x: 0, y: H / 2, width: W, height: H / 2 })], [message(110, 330)]),
  template('double', 'ความทรงจำปีนี้ · รูปซ้อน', '1_3x4', [
    slot(1, BACK, { zIndex: 1, copyOf: 1 }),
    slot(2, FRONT, { zIndex: 2 }),
  ], [
    { id: 'border', name: 'Torn edge, tape and border', type: 'image', url: ASSET('double-over.png'), placement: 'front',
      x: 0, y: 0, width: W, height: H, rotation: 0, zIndex: 40, opacity: 1, visible: true },
    message(790, 150),
  ]),
];
writeFileSync(join(root, 'public', 'theme-packs', 'newyear-80mm.json'),
  JSON.stringify({ packId: 'newyear-80mm', version: 4, name: 'New Year (80mm)', templates }, null, 2) + '\n');
console.log('new year:', templates.map((t) => `${t.name} ${t.canvas.width}x${t.canvas.height}`).join(' | '));
