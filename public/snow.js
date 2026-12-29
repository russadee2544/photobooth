// Seasonal snow for the kiosk: light falling snow over the page and a snow cap on buttons and cards.
// Self-contained: include with <script src="/snow.js" defer></script>.
// Off when localStorage kiosk_snow === 'off', outside the season window, or when the screen asks for less motion.
(function () {
    'use strict';
    const now = new Date();
    const month = now.getMonth() + 1, day = now.getDate();
    const inSeason = month === 12 || (month === 1 && day <= 15);
    const themed = !!document.documentElement.dataset.theme;      // a screen theme keeps its own background under the snow
    let forced = null;
    try { forced = localStorage.getItem('kiosk_snow'); } catch (e) { /* storage blocked */ }
    if (forced === 'off' || (!inSeason && forced !== 'on')) return;
    const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    // ---- Snow caps -------------------------------------------------------
    const CAP_SELECTORS = ['.film-cta', '.btn-primary', '.btn-modern', '.selection-card'];
    const style = document.createElement('style');
    style.textContent = `
        .snow-capped { position: relative; overflow: visible !important; isolation: isolate; }
        .snow-cap {
            position: absolute; top: -15px; height: 34px; pointer-events: none; z-index: 5;
            filter: drop-shadow(0 3px 3px rgba(40,50,60,.18));
        }
        .snow-cap svg { display: block; overflow: visible; }
        #snowfall-canvas { position: fixed; inset: 0; width: 100vw; height: 100vh; pointer-events: none; z-index: 150; }
        /* Muted winter blue behind light pages so the white snow shows (season only). */
        html.snow-bg, body.snow-bg { background: #9DB2C6 !important; background-image: none !important; }
        body.snow-bg .bg-gradient-starter { display: none !important; }
        body.snow-bg .bg-gradient-to-t.from-gray-50 {
            background-image: linear-gradient(to top, #9DB2C6 0%, rgba(157,178,198,.9) 50%, rgba(157,178,198,0) 100%) !important;
        }
        body.snow-bg .text-gray-400 { color: #4F5D6C !important; }
        body.snow-bg .text-gray-300 { color: #66778A !important; }
    `;
    document.head.appendChild(style);

    // A puffy snow cap drawn at the element's real width: a band of round lumps on top,
    // a few short drips over the front edge, white with a cool shade underneath.
    function capSvg(seed, W) {
        const r = mulberry32(seed);
        const H = 34, base = 20;
        const parts = [];
        parts.push(`<rect x="0" y="${base - 7}" width="${W}" height="11" rx="5.5"/>`);
        let x = 6;
        while (x < W - 6) {
            const t = x / W;
            const taper = Math.min(1, Math.min(t, 1 - t) * 6);
            const rad = (6 + r() * 7) * (0.55 + 0.45 * taper);
            parts.push(`<circle cx="${x.toFixed(1)}" cy="${(base - 4 - rad * 0.35).toFixed(1)}" r="${rad.toFixed(1)}"/>`);
            x += rad * (1.1 + r() * 0.5);
        }
        const nd = Math.max(2, Math.round(W / 90));
        for (let i = 0; i < nd; i++) {
            const dx = W * (0.12 + 0.76 * (i + 0.3 + r() * 0.4) / nd);
            const len = 5 + r() * 7, w = 3 + r() * 2.5;
            parts.push(`<rect x="${(dx - w / 2).toFixed(1)}" y="${base}" width="${w.toFixed(1)}" height="${len.toFixed(1)}" rx="${(w / 2).toFixed(1)}"/>`);
        }
        const id = 'sg' + seed;
        return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true">
            <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stop-color="#FFFFFF"/><stop offset=".62" stop-color="#FBFDFF"/><stop offset="1" stop-color="#DCE5EE"/>
            </linearGradient></defs>
            <g fill="url(#${id})" stroke="rgba(140,155,172,.55)" stroke-width="2" paint-order="stroke">${parts.join('')}</g>
            <g fill="url(#${id})">${parts.join('')}</g>
        </svg>`;
    }

    function mulberry32(a) {
        return function () {
            a |= 0; a = a + 0x6D2B79F5 | 0;
            let t = Math.imul(a ^ a >>> 15, 1 | a);
            t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
            return ((t ^ t >>> 14) >>> 0) / 4294967296;
        };
    }

    let capSeed = 11;
    // Build or rebuild the cap at the element's current size (fonts and entry animations change it).
    function drawCap(el) {
        const W = el.offsetWidth;
        const cap = el.querySelector(':scope > .snow-cap');
        if (!cap) return;
        if (W < 60) { cap.innerHTML = ''; return; }
        if (cap.dataset.w === String(W)) return;
        cap.dataset.w = String(W);
        // Keep the cap inside rounded corners (pill buttons have big radii).
        const radius = Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, el.offsetHeight / 2);
        const inset = Math.round(Math.min(Math.max(radius * 0.6, 6), W * 0.18));
        cap.style.left = inset + 'px';
        cap.innerHTML = capSvg(Number(cap.dataset.seed), W - inset * 2);
    }
    const resizer = 'ResizeObserver' in window ? new ResizeObserver((entries) => entries.forEach((e) => drawCap(e.target))) : null;
    function capElement(el) {
        if (el.dataset.snowCap || el.closest('#admin-modal, .admin-panel')) return;
        el.dataset.snowCap = '1';
        el.classList.add('snow-capped');
        const cap = document.createElement('span');
        cap.className = 'snow-cap';
        cap.dataset.seed = String(capSeed++);
        el.appendChild(cap);
        drawCap(el);
        if (resizer) resizer.observe(el);
    }
    function capAll(root) {
        CAP_SELECTORS.forEach((sel) => {
            if (root.matches && root.matches(sel)) capElement(root);
            if (root.querySelectorAll) root.querySelectorAll(sel).forEach(capElement);
        });
    }

    // ---- Falling snow ----------------------------------------------------
    function startSnowfall() {
        if (reduceMotion) return;
        const canvas = document.createElement('canvas');
        canvas.id = 'snowfall-canvas';
        canvas.setAttribute('aria-hidden', 'true');
        document.body.appendChild(canvas);
        const ctx = canvas.getContext('2d');
        const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
        let w = 0, h = 0, flakes = [];
        const rand = mulberry32(2026);

        function makeFlake(anyY) {
            const size = 1.6 + rand() * rand() * 4;
            return {
                x: rand() * w, y: anyY ? rand() * h : -10,
                r: size, vy: 0.25 + size * 0.18 + rand() * 0.2,
                sway: 0.4 + rand() * 0.8, phase: rand() * Math.PI * 2, alpha: 0.65 + rand() * 0.35
            };
        }
        function resize() {
            w = window.innerWidth; h = window.innerHeight;
            canvas.width = w * dpr; canvas.height = h * dpr;
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            const target = Math.round(Math.min(90, (w * h) / 16000));
            while (flakes.length < target) flakes.push(makeFlake(true));
            flakes.length = target;
        }
        resize();
        window.addEventListener('resize', resize);

        let last = performance.now();
        function frame(t) {
            const dt = Math.min(3, (t - last) / 16.67);
            last = t;
            ctx.clearRect(0, 0, w, h);
            for (const f of flakes) {
                f.phase += 0.012 * dt;
                f.y += f.vy * dt;
                f.x += Math.sin(f.phase) * f.sway * 0.35 * dt;
                if (f.y > h + 8) Object.assign(f, makeFlake(false));
                if (f.x < -8) f.x = w + 8; else if (f.x > w + 8) f.x = -8;
                // White flake with a faint grey rim so it still reads on the light kiosk pages.
                ctx.beginPath();
                ctx.arc(f.x, f.y, f.r + 1, 0, Math.PI * 2);
                ctx.fillStyle = themed ? `rgba(110,98,62,${0.38 * f.alpha})` : `rgba(110,120,132,${0.32 * f.alpha})`;
                ctx.fill();
                ctx.beginPath();
                ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
                ctx.fillStyle = `rgba(255,255,255,${f.alpha})`;
                ctx.fill();
            }
            if (!document.hidden) requestAnimationFrame(frame);
        }
        document.addEventListener('visibilitychange', () => {
            if (!document.hidden) { last = performance.now(); requestAnimationFrame(frame); }
        });
        requestAnimationFrame(frame);
    }

    // Only pages with a light background get the blue; dark pages (camera, retake) stay as they are.
    function tintBackground() {
        if (themed) return;
        const m = getComputedStyle(document.body).backgroundColor.match(/\d+/g);
        if (!m) return;
        const [r, g, b] = m.map(Number);
        if (0.299 * r + 0.587 * g + 0.114 * b < 200) return;
        document.documentElement.classList.add('snow-bg');
        document.body.classList.add('snow-bg');
    }

    function init() {
        tintBackground();
        capAll(document.body);
        new MutationObserver((list) => {
            for (const m of list) m.addedNodes.forEach((n) => { if (n.nodeType === 1) capAll(n); });
        }).observe(document.body, { childList: true, subtree: true });
        startSnowfall();
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
