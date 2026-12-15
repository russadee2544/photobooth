// Sticker / text editor over a picture, for the phone page (phone/index.html).
// Items are kept in the frame's own units (template canvas), like the kiosk's decorate page, so a picture
// carried over from the kiosk keeps its stickers where the customer left them.
//   const ed = new DecorEditor({ stage, width, height, onChange })
//   ed.add({ url, w, h, size })            sticker image (size = share of the frame width)
//   ed.addText(text, { font, color })      words rendered to an image item (re-editable)
//   ed.items / ed.load(items) / ed.clear() / ed.compose(baseImage, outWidth) -> canvas
(function (global) {
    'use strict';
    const MAX_ITEMS = 40;

    function textImage(text, { font = 'Sriracha', color = '#111111', weight = 400 } = {}) {
        const lines = String(text).split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 4);
        const size = 96, lineH = size * 1.35, pad = 18;
        const c = document.createElement('canvas');
        const ctx = c.getContext('2d');
        ctx.font = `${weight} ${size}px "${font}", "Prompt", sans-serif`;
        const w = Math.ceil(Math.max(...lines.map((l) => ctx.measureText(l).width), 10)) + pad * 2;
        c.width = w; c.height = Math.ceil(lines.length * lineH + pad * 2);
        ctx.font = `${weight} ${size}px "${font}", "Prompt", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        // white edge so the words stay readable on a photo
        ctx.lineJoin = 'round';
        ctx.lineWidth = 16;
        ctx.strokeStyle = '#ffffff';
        lines.forEach((l, i) => ctx.strokeText(l, w / 2, pad + lineH * (i + 0.5)));
        ctx.fillStyle = color;
        lines.forEach((l, i) => ctx.fillText(l, w / 2, pad + lineH * (i + 0.5)));
        return { url: c.toDataURL('image/png'), w: c.width, h: c.height };
    }

    class DecorEditor {
        constructor({ stage, width, height, onChange }) {
            this.stage = stage;
            this.W = width;
            this.H = height;
            this.items = [];
            this.selected = -1;
            this.onChange = onChange || (() => {});
            this.gesture = false;
            stage.style.touchAction = 'none';
            stage.addEventListener('pointerdown', (e) => {
                if (e.target === stage || e.target.classList.contains('base')) this.select(-1);
            });
        }
        load(items) { this.items = (items || []).slice(0, MAX_ITEMS).map((i) => ({ ...i })); this.selected = -1; this.draw(); }
        clear() { this.items = []; this.selected = -1; this.draw(); this.onChange(); }
        add({ url, w = 1, h = 1, size = 0.38, text = null, font = null }) {
            if (this.items.length >= MAX_ITEMS) return;
            const width = this.W * Math.min(0.9, Math.max(0.1, size));
            const height = width * (h / w);
            const n = this.items.length % 5;
            this.items.push({ url, text, font, x: (this.W - width) / 2 + n * this.W * 0.03, y: (this.H - height) / 2 + n * this.H * 0.02, width, height, rotation: 0 });
            this.selected = this.items.length - 1;
            this.draw();
            this.onChange();
        }
        addText(text, opts = {}) {
            const t = String(text || '').trim();
            if (!t) return;
            const img = textImage(t, opts);
            this.add({ ...img, size: Math.min(0.8, 0.12 + 0.03 * Math.max(...t.split('\n').map((l) => l.length))), text: t, font: opts.font || 'Sriracha' });
        }
        // Replace the selected text item's words, keeping its place.
        editText(text, opts = {}) {
            const it = this.items[this.selected];
            if (!it || !it.text) return false;
            const t = String(text || '').trim();
            if (!t) return false;
            const img = textImage(t, opts);
            const cx = it.x + it.width / 2, cy = it.y + it.height / 2;
            it.url = img.url; it.text = t; it.font = opts.font || it.font;
            it.height = it.width * (img.h / img.w);
            it.x = cx - it.width / 2; it.y = cy - it.height / 2;
            this.draw();
            this.onChange();
            return true;
        }
        selectedItem() { return this.items[this.selected] || null; }
        select(i) {
            if (this.selected === i) return;
            this.selected = i;
            this.stage.querySelectorAll('.stk').forEach((el, j) => el.classList.toggle('sel', j === i));
            this.onChange();
        }
        remove(i) { this.items.splice(i, 1); this.selected = -1; this.draw(); this.onChange(); }

        draw() {
            this.stage.querySelectorAll('.stk').forEach((el) => el.remove());
            this.items.forEach((s, i) => {
                const el = document.createElement('div');
                el.className = 'stk' + (i === this.selected ? ' sel' : '');
                el.style.zIndex = String(10 + i);
                const img = document.createElement('img');
                img.src = s.url;
                img.alt = '';
                el.appendChild(img);
                const del = this.handle('del', 'close');
                del.addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); this.remove(i); });
                const turn = this.handle('turn', 'open_in_full');
                turn.addEventListener('pointerdown', (e) => this.startTurn(e, i));
                el.append(del, turn);
                el.addEventListener('pointerdown', (e) => this.startMove(e, i, el));
                this.place(el, s);
                this.stage.appendChild(el);
            });
        }
        handle(kind, icon) {
            const h = document.createElement('div');
            h.className = 'h ' + kind;
            h.innerHTML = `<span class="material-symbols-outlined">${icon}</span>`;
            return h;
        }
        place(el, s) {
            el.style.left = (s.x / this.W * 100) + '%';
            el.style.top = (s.y / this.H * 100) + '%';
            el.style.width = (s.width / this.W * 100) + '%';
            el.style.height = (s.height / this.H * 100) + '%';
            el.style.transform = `rotate(${s.rotation || 0}deg)`;
        }
        unit() { return this.W / this.stage.getBoundingClientRect().width; }

        startMove(e, i, el) {
            if (e.target.closest('.h') || this.gesture) return;
            e.preventDefault();
            if (i !== this.items.length - 1) {          // touched one comes to the front
                this.items.push(this.items.splice(i, 1)[0]);
                this.selected = this.items.length - 1;
                this.draw();
                return this.startMove(e, this.selected, this.stage.querySelectorAll('.stk')[this.selected]);
            }
            this.select(i);
            this.gesture = true;
            const s = this.items[i];
            const pointers = new Map([[e.pointerId, { x: e.clientX, y: e.clientY }]]);
            let start = { s: { ...s }, pointers: new Map(pointers) };
            const u = this.unit();
            const restart = () => { start = { s: { ...this.items[i] }, pointers: new Map(pointers) }; };
            const move = (ev) => {
                if (!pointers.has(ev.pointerId)) return;
                pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
                const ids = [...pointers.keys()];
                if (ids.length === 1) {
                    const p0 = start.pointers.get(ids[0]), p = pointers.get(ids[0]);
                    if (!p0) return;
                    s.x = start.s.x + (p.x - p0.x) * u;
                    s.y = start.s.y + (p.y - p0.y) * u;
                } else {
                    const [a, b] = ids;
                    const a0 = start.pointers.get(a), b0 = start.pointers.get(b), a1 = pointers.get(a), b1 = pointers.get(b);
                    if (!a0 || !b0) return;
                    const d0 = Math.hypot(b0.x - a0.x, b0.y - a0.y) || 1, d1 = Math.hypot(b1.x - a1.x, b1.y - a1.y);
                    this.scaleAround(s, start.s, d1 / d0);
                    s.rotation = start.s.rotation + (Math.atan2(b1.y - a1.y, b1.x - a1.x) - Math.atan2(b0.y - a0.y, b0.x - a0.x)) * 180 / Math.PI;
                }
                this.place(el, s);
            };
            const down = (ev) => { if (ev.target.closest('.h')) return; pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY }); restart(); };
            const up = (ev) => {
                pointers.delete(ev.pointerId);
                if (pointers.size) { restart(); return; }
                window.removeEventListener('pointermove', move);
                window.removeEventListener('pointerup', up);
                window.removeEventListener('pointercancel', up);
                el.removeEventListener('pointerdown', down);
                this.gesture = false;
                this.keepInside(s);
                this.place(el, s);
                this.onChange();
            };
            window.addEventListener('pointermove', move);
            window.addEventListener('pointerup', up);
            window.addEventListener('pointercancel', up);
            el.addEventListener('pointerdown', down);
        }
        startTurn(e, i) {
            e.stopPropagation();
            e.preventDefault();
            this.select(i);
            const el = this.stage.querySelectorAll('.stk')[i];
            const s = this.items[i];
            const box = el.getBoundingClientRect();
            const cx = box.left + box.width / 2, cy = box.top + box.height / 2;
            const start = { s: { ...s }, d: Math.hypot(e.clientX - cx, e.clientY - cy) || 1, r: Math.atan2(e.clientY - cy, e.clientX - cx) };
            const move = (ev) => {
                this.scaleAround(s, start.s, Math.hypot(ev.clientX - cx, ev.clientY - cy) / start.d);
                s.rotation = start.s.rotation + (Math.atan2(ev.clientY - cy, ev.clientX - cx) - start.r) * 180 / Math.PI;
                this.place(el, s);
            };
            const up = () => {
                window.removeEventListener('pointermove', move);
                window.removeEventListener('pointerup', up);
                window.removeEventListener('pointercancel', up);
                this.keepInside(s);
                this.place(el, s);
                this.onChange();
            };
            window.addEventListener('pointermove', move);
            window.addEventListener('pointerup', up);
            window.addEventListener('pointercancel', up);
        }
        scaleAround(s, from, k) {
            const width = Math.min(this.W * 1.2, Math.max(this.W * 0.06, from.width * k));
            const height = width * (from.height / from.width);
            const cx = from.x + from.width / 2, cy = from.y + from.height / 2;
            s.width = width; s.height = height; s.x = cx - width / 2; s.y = cy - height / 2;
        }
        keepInside(s) {
            s.x = Math.min(this.W - s.width * 0.25, Math.max(-s.width * 0.75, s.x));
            s.y = Math.min(this.H - s.height * 0.25, Math.max(-s.height * 0.75, s.y));
            s.rotation = ((s.rotation % 360) + 540) % 360 - 180;
        }

        // The finished picture: the base image with every item drawn the way the stage shows it.
        async compose(base, outWidth) {
            const k = outWidth / this.W;
            const c = document.createElement('canvas');
            c.width = Math.round(outWidth);
            c.height = Math.round(this.H * k);
            const ctx = c.getContext('2d');
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, c.width, c.height);
            ctx.drawImage(base, 0, 0, c.width, c.height);
            for (const s of this.items) {
                const img = await new Promise((resolve) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => resolve(i); i.onerror = () => resolve(null); i.src = s.url; });
                if (!img) continue;
                const w = s.width * k, h = s.height * k;
                ctx.save();
                ctx.translate(s.x * k + w / 2, s.y * k + h / 2);
                ctx.rotate(((s.rotation || 0) * Math.PI) / 180);
                ctx.drawImage(img, -w / 2, -h / 2, w, h);
                ctx.restore();
            }
            return c;
        }
    }

    global.DecorEditor = DecorEditor;
})(typeof window !== 'undefined' ? window : globalThis);
