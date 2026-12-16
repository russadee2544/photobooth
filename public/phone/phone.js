// Phone page for sticker frames: the picture the customer carried over from the kiosk (QR, 30 minutes).
// They move or add stickers, write their own words, then save it or send it to the kiosk, which prints it
// (one free print) when it is idle. Talks only to the phone-print function with the link's token.
(function () {
    'use strict';
    const SUPABASE_URL = 'https://zualrdvvlcoexqrbedhl.supabase.co';
    const FN = `${SUPABASE_URL}/functions/v1/phone-print`;
    const OUT_WIDTH = 864;                       // what the kiosk sent; the printer needs 576 of it
    const FONTS = [['Sriracha', 'ลายมือ'], ['Mali', 'น่ารัก'], ['Itim', 'กลม'], ['Prompt', 'เรียบ']];
    const $ = (id) => document.getElementById(id);
    const token = (location.hash || '').slice(1);
    const demo = token === 'demo' && /^(localhost|127\.0\.0\.1)$/.test(location.hostname);

    let editor = null, base = null, font = FONTS[0][0], sent = false;

    function call(kind, body, contentType = 'application/json') {
        return fetch(FN, { method: 'POST', headers: { 'content-type': contentType, 'x-phone-token': token, 'x-phone-kind': kind }, body: body ?? '{}' })
            .then(async (r) => ({ ok: r.ok, data: await r.json().catch(() => ({})) }));
    }
    function gone(title, text) {
        $('loading').hidden = true; $('app').hidden = true; $('gone').hidden = false;
        $('gone-title').textContent = title; $('gone-text').textContent = text;
    }
    function loadImage(src) {
        return new Promise((resolve, reject) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => resolve(i); i.onerror = reject; i.src = src; });
    }

    async function start() {
        if (!demo && !/^[0-9a-f]{64}$/.test(token)) return gone('ลิงก์ไม่ถูกต้อง', 'กรุณาสแกน QR ที่ตู้อีกครั้ง');
        let info;
        if (demo) {
            info = { status: 'open', base: '/theme-packs/newyear/double-paper.png', expiresAt: new Date(Date.now() + 1800_000).toISOString(),
                decor: { canvas: { width: 576, height: 1024 }, stickers: [], stickerSet: 'newyear' } };
        } else {
            const r = await call('open').catch(() => ({ ok: false, data: {} }));
            if (!r.ok) return gone('ลิงก์ไม่ถูกต้อง', 'กรุณาสแกน QR ที่ตู้อีกครั้ง');
            info = r.data;
        }
        if (info.status === 'expired') return gone('ลิงก์นี้หมดอายุแล้ว', 'ลิงก์ใช้ได้ 30 นาทีหลังกดที่ตู้');
        if (info.status !== 'open') {
            showApp(false);
            return watchStatus(info.status);
        }
        if (!info.base) return gone('รูปยังมาไม่ถึง', 'รอสักครู่แล้วโหลดหน้านี้ใหม่');
        try { base = await loadImage(info.base); } catch (_) { return gone('โหลดรูปไม่สำเร็จ', 'ตรวจสอบอินเทอร์เน็ตแล้วลองใหม่'); }
        const canvas = (info.decor && info.decor.canvas) || { width: base.naturalWidth, height: base.naturalHeight };
        const t = new Date(info.expiresAt);
        $('expiry').textContent = `ใช้ได้ถึง ${t.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} น.`;

        $('base').src = base.src;
        editor = new DecorEditor({ stage: $('stage'), width: canvas.width, height: canvas.height, onChange: syncTextPanel });
        fitStage(canvas);
        window.addEventListener('resize', () => fitStage(canvas));
        editor.load((info.decor.stickers || []).map((s) => ({ ...s })));
        await buildTray(info.decor.stickerSet || 'newyear');
        buildFonts();
        showApp(true);
    }

    function showApp(editing) {
        $('loading').hidden = true;
        $('app').hidden = false;
        $('stage').parentElement.hidden = !editing;
        document.querySelector('.note').hidden = !editing;
        $('tabs').hidden = !editing; $('tray').hidden = !editing;
        if (!editing) { $('save').hidden = true; $('print').hidden = true; $('print-note').hidden = true; }
    }

    function fitStage(canvas) {
        const maxW = Math.min(document.body.clientWidth - 32, 528);
        const maxH = window.innerHeight * 0.58;
        const w = Math.min(maxW, maxH * canvas.width / canvas.height);
        $('stage').style.width = w + 'px';
        $('stage').style.height = (w * canvas.height / canvas.width) + 'px';
    }

    // ---- trays: sticker groups from the frame's set, plus a "write" tab ---------------------------------
    async function buildTray(set) {
        let groups = [];
        try {
            const res = await fetch(`/stickers/${set}/stickers.json`, { cache: 'no-cache' });
            if (res.ok) groups = ((await res.json()).groups || []).filter((g) => g && Array.isArray(g.items) && g.items.length);
        } catch (_) { /* text still works */ }
        const tabs = [{ id: 'write', label: 'พิมพ์ข้อความเอง' }, ...groups.map((g) => ({ id: g.id, label: g.label || g.id, group: g }))];
        $('tabs').replaceChildren(...tabs.map((t, i) => {
            const b = document.createElement('button');
            b.type = 'button'; b.className = 'tab' + (i === 0 ? ' on' : ''); b.textContent = t.label;
            b.onclick = () => { $('tabs').querySelectorAll('.tab').forEach((x) => x.classList.toggle('on', x === b)); showTab(set, t); };
            return b;
        }));
        showTab(set, tabs[0]);
    }
    function showTab(set, tab) {
        $('text-panel').hidden = tab.id !== 'write';
        $('tray').hidden = tab.id === 'write';
        if (tab.id === 'write') { syncTextPanel(); return; }
        $('tray').replaceChildren(...tab.group.items.map((item) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'item' + ((item.w || 1) / (item.h || 1) > 1.6 ? ' wide' : '');
            const img = document.createElement('img');
            img.src = `/stickers/${set}/${item.file}`; img.alt = item.label || '';
            b.appendChild(img);
            b.onclick = () => editor.add({ url: `/stickers/${set}/${item.file}`, w: item.w || 1, h: item.h || 1, size: item.size });
            return b;
        }));
    }
    function buildFonts() {
        $('fonts').replaceChildren(...FONTS.map(([name, label]) => {
            const b = document.createElement('button');
            b.type = 'button'; b.className = 'font' + (name === font ? ' on' : ''); b.textContent = label;
            b.style.fontFamily = `'${name}', 'Prompt'`;
            b.onclick = () => { font = name; $('fonts').querySelectorAll('.font').forEach((x) => x.classList.toggle('on', x === b)); $('text').style.fontFamily = `'${name}', 'Prompt'`; };
            return b;
        }));
        $('text').style.fontFamily = `'${font}', 'Prompt'`;
        $('text-add').onclick = async () => {
            const words = $('text').value;
            if (!words.trim()) return;
            try { await document.fonts.load(`96px "${font}"`, words); } catch (_) {}
            const it = editor && editor.selectedItem();
            if (!(it && it.text && editor.editText(words, { font }))) editor.addText(words, { font });
            $('text').value = '';
            syncTextPanel();
        };
    }
    // With a text item selected, the box edits it; otherwise it adds new words.
    function syncTextPanel() {
        const it = editor && editor.selectedItem();
        const editing = !!(it && it.text);
        $('text-add').lastElementChild.textContent = editing ? 'แก้ข้อความที่เลือก' : 'วางข้อความ';
        if (editing && document.activeElement !== $('text')) $('text').value = it.text;
    }

    // ---- save / send ------------------------------------------------------------------------------
    async function finished() {
        editor.select(-1);
        return editor.compose(base, Math.min(OUT_WIDTH, base.naturalWidth || OUT_WIDTH));
    }
    $('save').onclick = async () => {
        const canvas = await finished();
        const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
        const file = new File([blob], 'memories-2026.png', { type: 'image/png' });
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
            try { await navigator.share({ files: [file] }); return; } catch (_) { /* fall back to a download */ }
        }
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob); a.download = file.name; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    };
    $('print').onclick = async () => {
        if (sent) return;
        $('print').disabled = true;
        const canvas = await finished();
        const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
        if (demo) { sent = true; return watchStatus('queued'); }
        const r = await call('print', blob, 'image/png').catch(() => ({ ok: false, data: {} }));
        if (!r.ok) {
            $('print').disabled = false;
            const why = r.data.error === 'expired' ? 'ลิงก์หมดอายุแล้ว' : r.data.error === 'link_used' ? 'สั่งพิมพ์ไปแล้ว' : 'ส่งไม่สำเร็จ ลองอีกครั้ง';
            return status('ส่งไปตู้ไม่ได้', why);
        }
        sent = true;
        watchStatus('queued');
    };

    function status(title, text) { $('status').hidden = false; $('status-title').textContent = title; $('status-text').textContent = text; }
    function watchStatus(s) {
        $('print').disabled = true;
        $('print-note').hidden = true;
        const show = (st) => {
            if (st === 'queued') status('ส่งไปที่ตู้แล้ว', 'ตู้จะพิมพ์ให้ทันทีที่ว่าง รับรูปที่ตู้ได้เลย');
            else if (st === 'printing') status('กำลังพิมพ์…', 'รับรูปที่ตู้ได้เลย');
            else if (st === 'printed') status('พิมพ์เสร็จแล้ว', 'รับรูปที่ตู้ได้เลย ขอบคุณค่ะ');
            else if (st === 'failed') status('พิมพ์ไม่สำเร็จ', 'กรุณาแจ้งพนักงานที่ตู้');
        };
        show(s);
        if (demo || s === 'printed' || s === 'failed') return;
        const timer = setInterval(async () => {
            const r = await call('status').catch(() => null);
            const st = r && r.data && r.data.status;
            if (!st) return;
            show(st);
            if (st === 'printed' || st === 'failed') clearInterval(timer);
        }, 5000);
    }

    start();
})();
