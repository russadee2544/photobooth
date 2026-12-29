/* ============================================================
   RETRO_SNAP — Shared JavaScript
   ============================================================ */

// Demo/prototype code paths (localhost ?demo=1, demo admin PIN, fake camera) are
// disabled in production builds: vite.config.mjs flips this to false unless
// PB_ALLOW_DEMO=1 is set at build time.
const PB_DEMO_BUILD = true;

const SUPABASE_URL = 'https://zualrdvvlcoexqrbedhl.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inp1YWxyZHZ2bGNvZXhxcmJlZGhsIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQ1MTYwMjMsImV4cCI6MjEwMDA5MjAyM30.1JgXhpQccIOxgFgvx_G7cBlnCkSiWQhEihUAd8xCyV8';
const SUPABASE_BUCKET = 'photobooth';

const Session = {
    set(key, val) {
        if (typeof window !== 'undefined') {
            window['_pb_mem_' + key] = val;
        }
        try {
            localStorage.setItem('pb_' + key, JSON.stringify(val));
        } catch (e) {
            console.warn('localStorage setItem failed for pb_' + key + ':', e);
        }
    },
    get(key) {
        try {
            const val = localStorage.getItem('pb_' + key);
            if (val) return JSON.parse(val);
        } catch (e) {}
        if (typeof window !== 'undefined' && window['_pb_mem_' + key] !== undefined) {
            return window['_pb_mem_' + key];
        }
        return null;
    },
    clear() {
        if (typeof window !== 'undefined') {
            Object.keys(window).forEach(k => {
                if (k.startsWith('_pb_mem_')) delete window[k];
            });
        }
        // Session data = everything NOT prefixed kiosk_/pb_lang/pb_camera_id.
        // Preserve ALL kiosk_* (operating mode, paper, printer config, branding, custom themes)
        // so admin settings survive idle-timeouts and new sessions.
        const keep = {};
        Object.keys(localStorage).forEach(k => {
            if (k.startsWith('kiosk_') || k === 'pb_lang' || k === 'pb_camera_id') {
                keep[k] = localStorage.getItem(k);
            }
        });
        localStorage.clear();
        Object.entries(keep).forEach(([k, v]) => localStorage.setItem(k, v));
    }
};

// Home menu: which item the customer chose travels in ?item= through the redeem/buy pages.
const MENU_PAGES = { receipt: 'layout.html', postcard: 'a6.html?make=postcard', sticker: 'a6.html?make=sticker' };
const menuItem = () => { const item = new URLSearchParams(location.search).get('item'); return Object.hasOwn(MENU_PAGES, item) ? item : 'receipt'; };
const menuPage = () => MENU_PAGES[menuItem()];                       // where a paid or redeemed customer goes next
// A code opens only what it was sold for: print limit 1 = one postcard, all others = receipt photos.
const passItem = (pass) => (pass?.printLimit === 1 ? 'postcard' : 'receipt');
const menuLink = (page, item = menuItem()) => (item === 'receipt' ? page : `${page}?item=${item}`);

const Kiosk = {
    get mode() {
        const stored = localStorage.getItem('kiosk_mode') || 'event';
        return stored === 'normal' ? 'redeem' : stored;
    },
    set mode(v) { localStorage.setItem('kiosk_mode', v === 'normal' ? 'redeem' : v); },
    get eventName() { return localStorage.getItem('kiosk_event_name') || ''; },
    set eventName(v) { localStorage.setItem('kiosk_event_name', v); },
    get eventKeepFinalAssets() { return localStorage.getItem('kiosk_event_keep_assets') !== 'false'; },
    set eventKeepFinalAssets(v) { localStorage.setItem('kiosk_event_keep_assets', v ? 'true' : 'false'); },
    get paperMode() { return localStorage.getItem('kiosk_paper_mode') || 'photo4x6_dual'; },
    set paperMode(v) { localStorage.setItem('kiosk_paper_mode', v); },
    get boothKind() { return localStorage.getItem('kiosk_booth_kind') || 'receipt'; },
    set boothKind(v) { localStorage.setItem('kiosk_booth_kind', v); },
    get filterEnabled() { return localStorage.getItem('kiosk_filter_enabled') !== 'false'; },
    set filterEnabled(v) { localStorage.setItem('kiosk_filter_enabled', v ? 'true' : 'false'); },
    // Live camera lenses (see LENS_PRESETS). Each one can be switched off in admin; 'normal' is always on.
    get lensesEnabled() {
        let off = [];
        try { off = JSON.parse(localStorage.getItem('kiosk_lenses_off') || '[]'); } catch (_) {}
        return LENS_PRESETS.filter(l => l.id === 'normal' || !off.includes(l.id));
    },
    setLensEnabled(id, on) {
        let off = [];
        try { off = JSON.parse(localStorage.getItem('kiosk_lenses_off') || '[]'); } catch (_) {}
        off = off.filter(x => x !== id);
        if (!on && id !== 'normal') off.push(id);
        localStorage.setItem('kiosk_lenses_off', JSON.stringify(off));
    },
    get qrEnabled() { return localStorage.getItem('kiosk_qr_enabled') !== 'false'; },
    set qrEnabled(v) { localStorage.setItem('kiosk_qr_enabled', v ? 'true' : 'false'); },
    // Redeem mode: offer PromptPay purchase alongside code entry (default on).
    get promptPayEnabled() { return localStorage.getItem('kiosk_promptpay_enabled') !== 'false'; },
    set promptPayEnabled(v) { localStorage.setItem('kiosk_promptpay_enabled', v ? 'true' : 'false'); },
    // Home screen line asking customers to see the counter or staff (default off, one kiosk at a time).
    get homeNoticeEnabled() { return localStorage.getItem('kiosk_home_notice_enabled') === 'true'; },
    set homeNoticeEnabled(v) { localStorage.setItem('kiosk_home_notice_enabled', v ? 'true' : 'false'); },
    // GIF download (default on). Effective only while download QR is on too.
    // Phone photo studio (default on): the photo QR opens a page where the customer picks a look and saves.
    get studioEnabled() { return localStorage.getItem('kiosk_studio_enabled') !== 'false' && !!this.studioUrl; },
    set studioEnabled(v) { localStorage.setItem('kiosk_studio_enabled', v ? 'true' : 'false'); },
    // Every booth uses the studio on the main site unless admin sets another address.
    get studioUrl() { return (localStorage.getItem('kiosk_studio_url') || 'https://photobooth-tau-one.vercel.app/studio').trim().replace(/\/+$/, ''); },
    set studioUrl(v) { localStorage.setItem('kiosk_studio_url', String(v || '').trim()); },
    // Receipt paper: the customer may pick a slip with the download QR printed under the photo (default offered).
    // The download-QR slip after the photo: off on every kiosk (owner, 2026-12-16: print the photo only); admin can turn it on.
    get receiptQrEnabled() { return localStorage.getItem('kiosk_receipt_qr_slip') === 'true'; },
    set receiptQrEnabled(v) { localStorage.setItem('kiosk_receipt_qr_slip', v ? 'true' : 'false'); },
    get gifEnabled() { return localStorage.getItem('kiosk_gif_enabled') !== 'false'; },
    set gifEnabled(v) { localStorage.setItem('kiosk_gif_enabled', v ? 'true' : 'false'); },
    get kioskId() { return localStorage.getItem('kiosk_id') || ''; },
    set kioskId(v) { localStorage.setItem('kiosk_id', String(v || '').trim()); },
    get packageId() { return localStorage.getItem('kiosk_package_id') || ''; },
    set packageId(v) { localStorage.setItem('kiosk_package_id', String(v || '').trim()); },
    get priceThb() { return Number(localStorage.getItem('kiosk_price_thb') || '10'); },
    set priceThb(v) { localStorage.setItem('kiosk_price_thb', String(Math.max(0, Number(v) || 0))); },
    get copiesPerSet() { return 2; },
    getTargetTemplateType(paperMode = this.paperMode) {
        if (paperMode === 'photo4x6_postcard') return '4x6';
        if (paperMode === 'photo4x6_dual' || paperMode === 'photo2x6_single') return '2x6';
        if (paperMode.startsWith('thermal')) return paperMode;
        if (paperMode === 'photo5x7') return 'photo5x7';
        return '2x6';
    },
    isTemplateCompatible(template, paperMode = this.paperMode) {
        const engine = typeof window !== 'undefined' ? window.PhotoTemplateEngine : null;
        if (engine && typeof engine.isTemplateCompatibleWithPaperMode === 'function') {
            return engine.isTemplateCompatibleWithPaperMode(template, paperMode);
        }

        const type = String(template && template.type || '');
        if (paperMode === 'photo4x6_dual' || paperMode === 'photo2x6_single') return type === '2x6';
        if (paperMode === 'photo4x6_postcard') return type === '4x6';
        if (paperMode === 'photo5x7') return type === 'photo5x7';
        if (String(paperMode).startsWith('thermal')) return type === paperMode;
        return false;
    },
    getStandardLayoutsForMode(paperMode = this.paperMode) {
        if (paperMode === 'photo4x6_postcard') {
            return [
                { layoutId: '1_1x1', name: '1 รูป (1:1 จัตุรัส)', count: 1, ratio: '1:1' },
                { layoutId: '1_3x4', name: '1 รูป (3:4 แนวตั้ง)', count: 1, ratio: '3:4' },
                { layoutId: '1_4x3', name: '1 รูป (4:3 แนวนอน)', count: 1, ratio: '4:3' },
                { layoutId: '2_1x1', name: '2 รูป (1:1 จัตุรัส)', count: 2, ratio: '1:1' },
                { layoutId: '2_3x4', name: '2 รูป (3:4 แนวตั้ง)', count: 2, ratio: '3:4' },
                { layoutId: '3_1x1', name: '3 รูป (1:1 Strip)', count: 3, ratio: '1:1' },
                { layoutId: '3_3x4', name: '3 รูป (3:4 แนวตั้ง)', count: 3, ratio: '3:4' },
                { layoutId: '3_4x3', name: '3 รูป (4:3 แนวนอน)', count: 3, ratio: '4:3' },
                { layoutId: '4_1x1', name: '4 รูป (1:1 Grid 2:2)', count: 4, ratio: '1:1' },
                { layoutId: '4_3x4', name: '4 รูป (3:4 Grid 2:2)', count: 4, ratio: '3:4' }
            ];
        } else if (paperMode.startsWith('thermal')) {
            return [
                { layoutId: '1_1x1', name: 'ใบเสร็จ 1 รูป (1:1)', count: 1, ratio: '1:1' },
                { layoutId: '2_1x1', name: 'ใบเสร็จ 2 รูป (1:1 แนวตั้ง)', count: 2, ratio: '1:1' },
                { layoutId: '2_3x4', name: 'ใบเสร็จ 2 รูป (3:4 แนวตั้ง)', count: 2, ratio: '3:4' },
                { layoutId: '3_1x1', name: 'ใบเสร็จ 3 รูป (1:1 แนวตั้ง)', count: 3, ratio: '1:1' },
                { layoutId: '3_3x4', name: 'ใบเสร็จ 3 รูป (3:4 แนวตั้ง)', count: 3, ratio: '3:4' },
                { layoutId: '3_16x9', name: 'ใบเสร็จ 3 รูป (16:9)', count: 3, ratio: '16:9' },
                { layoutId: '4_1x1', name: 'ใบเสร็จ 4 รูป (ตาราง 2×2)', count: 4, ratio: '1:1' },
                { layoutId: '4_3x4', name: 'ใบเสร็จ 4 รูป (3:4 แนวตั้ง)', count: 4, ratio: '3:4' }
            ];
        } else if (paperMode === 'photo5x7') {
            return [
                { layoutId: '1_3x4', name: '1 รูป (3:4 Photo Card)', count: 1, ratio: '3:4' },
                { layoutId: '2_1x1', name: '2 รูป (1:1 จัตุรัส)', count: 2, ratio: '1:1' },
                { layoutId: '3_1x1', name: '3 รูป (1:1 แนวตั้ง)', count: 3, ratio: '1:1' },
                { layoutId: '4_1x1', name: '4 รูป (1:1 Grid 2:2)', count: 4, ratio: '1:1' },
                { layoutId: '4_3x4', name: '4 รูป (3:4 Grid 2:2)', count: 4, ratio: '3:4' }
            ];
        } else {
            // 2x6 strip (photo4x6_dual, photo2x6_single)
            return [
                { layoutId: '2_1x1', name: '2 รูป (1:1 Strip)', count: 2, ratio: '1:1' },
                { layoutId: '3_1x1', name: '3 รูป (1:1 Strip แนะนำ)', count: 3, ratio: '1:1' },
                { layoutId: '3_3x4', name: '3 รูป (3:4 Strip)', count: 3, ratio: '3:4' },
                { layoutId: '3_16x9', name: '3 รูป (16:9 Strip)', count: 3, ratio: '16:9' },
                { layoutId: '4_1x1', name: '4 รูป (1:1 คลาสสิก)', count: 4, ratio: '1:1' },
                { layoutId: '4_3x4', name: '4 รูป (3:4 Strip)', count: 4, ratio: '3:4' }
            ];
        }
    },
    getAllowedLayouts(paperMode = this.paperMode) {
        try {
            const raw = localStorage.getItem('kiosk_allowed_layouts_' + paperMode);
            if (raw) {
                const list = JSON.parse(raw);
                if (Array.isArray(list) && list.length > 0) return list;
            }
        } catch (e) {}
        return null;
    },
    setAllowedLayouts(paperMode, layoutIds) {
        if (!Array.isArray(layoutIds) || layoutIds.length === 0) {
            localStorage.removeItem('kiosk_allowed_layouts_' + paperMode);
        } else {
            localStorage.setItem('kiosk_allowed_layouts_' + paperMode, JSON.stringify(layoutIds));
        }
    }
};

['sessionId', 'layout', 'layoutTemplateId', 'templateSchemaId', 'photos', 'raw_photos', 'template', 'result', 'dithered', 'colorCloudUrl', 'ditheredCloudUrl', 'filter', 'authorization', 'printJobId', 'renderMetrics', 'gifEnabled', 'gifTicket', 'gifStatus', 'gifResult'].forEach(key => {
    Object.defineProperty(Session, key, {
        get: function() { return this.get(key); },
        set: function(v) { this.set(key, v); }
    });
});

// ============================================================
// JSON TEMPLATE CATALOG
// One schema drives layout selection, capture count, previews and printing.
// The catalog is local-first so configured events keep working offline.
// ============================================================
const TEMPLATE_CATALOG_KEY = 'kiosk_template_catalog_v1';

// Official themes: the theme library published by the main kiosk. Kept apart from the kiosk's own
// themes so a new publish never touches what a kiosk made itself. Read-only here; a kiosk can hide
// an official theme or copy it to make its own version.
const OFFICIAL_THEME_KEYS = { catalog: 'kiosk_official_templates', customThemes: 'kiosk_official_custom_themes' };
const OFFICIAL_HIDDEN_KEY = 'kiosk_official_hidden';
const OfficialThemes = {
    list(field) {
        try {
            const value = JSON.parse(localStorage.getItem(OFFICIAL_THEME_KEYS[field]) || '[]');
            return Array.isArray(value) ? value.filter(item => item && typeof item === 'object') : [];
        } catch (_) { return []; }
    },
    ids(field) {
        return new Set(this.list(field).map(item => (field === 'catalog' ? item.templateId : item.id)).filter(Boolean));
    },
    hidden() {
        try {
            const value = JSON.parse(localStorage.getItem(OFFICIAL_HIDDEN_KEY) || '[]');
            return new Set(Array.isArray(value) ? value : []);
        } catch (_) { return new Set(); }
    },
    setHidden(id, hide) {
        const set = this.hidden();
        if (hide) set.add(id); else set.delete(id);
        localStorage.setItem(OFFICIAL_HIDDEN_KEY, JSON.stringify([...set]));
    },
    isTemplate(id) { return !!id && this.ids('catalog').has(id); },
    clear() {
        Object.values(OFFICIAL_THEME_KEYS).forEach(key => localStorage.removeItem(key));
    }
};
if (typeof window !== 'undefined') window.OfficialThemes = OfficialThemes;

const TemplateCatalog = {
    // Presets, then this kiosk's own templates, then the official library (official wins on the same id;
    // official ones hidden on this kiosk are left out unless includeHidden).
    load(options = {}) {
        const engine = window.PhotoTemplateEngine;
        if (!engine) return [];
        let stored = [];
        try {
            stored = JSON.parse(localStorage.getItem(TEMPLATE_CATALOG_KEY) || '[]');
        } catch (error) {
            console.warn('Template catalog could not be parsed; defaults will be used.', error);
        }
        const byId = new Map();
        engine.createDefaultTemplates().forEach(template => byId.set(template.templateId, template));
        if (Array.isArray(stored)) {
            stored.forEach(template => {
                const normalized = engine.normalizeTemplate(template);
                byId.set(normalized.templateId, normalized);
            });
        }
        const hidden = options.includeHidden ? new Set() : OfficialThemes.hidden();
        this.loadOfficial().forEach(template => {
            if (hidden.has(template.templateId)) byId.delete(template.templateId);
            else byId.set(template.templateId, template);
        });
        return Array.from(byId.values());
    },
    loadOfficial() {
        const engine = window.PhotoTemplateEngine;
        if (!engine) return [];
        return OfficialThemes.list('catalog').map(template => Object.assign(engine.normalizeTemplate(template), { official: true }));
    },
    isOfficial(templateId) { return OfficialThemes.isTemplate(templateId); },
    loadStored() {
        let stored = [];
        try {
            stored = JSON.parse(localStorage.getItem(TEMPLATE_CATALOG_KEY) || '[]');
        } catch (error) {
            console.warn('Template catalog could not be parsed.', error);
        }
        return Array.isArray(stored) ? stored : [];
    },
    // This kiosk's own templates only (never the official library).
    loadCustom() {
        const engine = window.PhotoTemplateEngine;
        const stored = this.loadStored();
        const officialIds = OfficialThemes.ids('catalog');
        return stored
            .map(t => engine ? engine.normalizeTemplate(t) : t)
            .filter(t => t.isCustom || (t.templateId && t.templateId.startsWith('custom_')))
            .filter(t => !officialIds.has(t.templateId));
    },
    loadPresets() {
        const engine = window.PhotoTemplateEngine;
        return engine ? engine.createDefaultTemplates() : [];
    },
    save(templates) {
        const engine = window.PhotoTemplateEngine;
        if (!engine) throw new Error('Template engine is unavailable.');
        // Official templates are never written into this kiosk's own store.
        const officialIds = OfficialThemes.ids('catalog');
        const normalized = (Array.isArray(templates) ? templates : [])
            .filter(template => template && !template.official && !officialIds.has(template.templateId))
            .map(template => engine.normalizeTemplate(template));
        localStorage.setItem(TEMPLATE_CATALOG_KEY, JSON.stringify(normalized));
        return normalized;
    },
    upsert(template) {
        const engine = window.PhotoTemplateEngine;
        if (!engine) throw new Error('Template engine is unavailable.');
        const value = engine.normalizeTemplate(template);
        const catalog = this.load();
        const index = catalog.findIndex(item => item.templateId === value.templateId);
        if (index >= 0) catalog[index] = value;
        else catalog.push(value);
        this.save(catalog);
        return value;
    },
    remove(templateId) {
        if (this.isOfficial(templateId)) return this.load();  // the library is read-only on this kiosk
        const remaining = this.load().filter(template => template.templateId !== templateId);
        this.save(remaining);
        return remaining;
    },
    find(templateId) {
        return this.load().find(template => template.templateId === templateId) || null;
    },
    forLayout(layoutId, paperMode = Kiosk.paperMode) {
        const templates = this.load().filter(template =>
            template.enabled &&
            template.layoutId === layoutId &&
            Kiosk.isTemplateCompatible(template, paperMode)
        );
        if (!templates.length) return null;
        return templates[0];
    },
    current(layoutId = Session.layout, paperMode = Kiosk.paperMode) {
        const selected = Session.templateSchemaId ? this.find(Session.templateSchemaId) : null;
        if (selected && selected.enabled && Kiosk.isTemplateCompatible(selected, paperMode)) return selected;
        return this.forLayout(layoutId || '3_1x1', paperMode);
    },
    requiredShots(layoutId = Session.layout) {
        const template = this.current(layoutId);
        if (template && template.slots.length) return window.PhotoTemplateEngine ? Math.max(1, PhotoTemplateEngine.shotCount(template)) : template.slots.length;
        const engine = window.PhotoTemplateEngine;
        return engine ? engine.parseLayout(layoutId).count : (parseInt(layoutId, 10) || 3);
    }
};
if (typeof window !== 'undefined') window.TemplateCatalog = TemplateCatalog;

// ============================================================
// UNIVERSAL THEME STORE
// Decouples visual style (background, stickers, overlay) from layout geometry.
// Allows designing a theme once and applying it to any paper format / layout.
// ============================================================
const UNIVERSAL_THEME_STORAGE_KEY = 'kiosk_universal_themes_v1';

const UniversalThemeStore = {
    load() {
        try {
            const stored = JSON.parse(localStorage.getItem(UNIVERSAL_THEME_STORAGE_KEY) || '[]');
            return Array.isArray(stored) ? stored : [];
        } catch (e) {
            console.warn('Failed to load universal themes', e);
            return [];
        }
    },
    save(themes) {
        const list = Array.isArray(themes) ? themes : [];
        localStorage.setItem(UNIVERSAL_THEME_STORAGE_KEY, JSON.stringify(list));
        return list;
    },
    find(themeId) {
        return this.load().find(t => t.themeId === themeId) || null;
    },
    upsert(theme) {
        if (!theme || !theme.themeId) throw new Error('Invalid Universal Theme');
        const themes = this.load();
        const index = themes.findIndex(t => t.themeId === theme.themeId);
        theme.updatedAt = new Date().toISOString();
        if (index >= 0) {
            themes[index] = theme;
        } else {
            themes.unshift(theme);
        }
        this.save(themes);
        return theme;
    },
    remove(themeId) {
        const remaining = this.load().filter(t => t.themeId !== themeId);
        this.save(remaining);
        return remaining;
    },
    /**
     * Apply a Universal Theme to specific layouts or default set
     * @param {string} themeId
     * @param {Array<{ layoutId: string, presetKey: string }>} [targetLayouts]
     * @returns {Array<object>} Created templates
     */
    applyToLayouts(themeId, targetLayouts) {
        return this.applyToLayoutsWithReport(themeId, targetLayouts).templates;
    },
    /**
     * Same as applyToLayouts, plus the placement warnings for each layout
     * (frames skipped on another paper shape, stickers moved off photos, ...).
     * @returns {{ templates: Array<object>, warnings: Array<{ templateId: string, name: string, code: string, message: string }> }}
     */
    applyToLayoutsWithReport(themeId, targetLayouts) {
        const engine = window.PhotoTemplateEngine;
        if (!engine) throw new Error('PhotoTemplateEngine is unavailable');
        const uTheme = this.find(themeId);
        if (!uTheme) throw new Error(`Universal Theme "${themeId}" not found`);

        const presets = engine.createDefaultTemplates();
        let targets = [];

        if (Array.isArray(targetLayouts) && targetLayouts.length > 0) {
            targets = targetLayouts.map(tl => {
                const found = presets.find(p => p.layoutId === tl.layoutId && (p.type === tl.presetKey || (tl.presetKey.startsWith('4x6') && p.type === '4x6' && (tl.presetKey.includes('landscape') ? p.orientation === 'landscape' : p.orientation === 'portrait'))));
                if (found) return engine.clone(found);
                return engine.createTemplate(tl.layoutId, tl.presetKey);
            });
        } else {
            const standardLayouts = [
                { layoutId: '3_1x1', presetKey: '2x6' },
                { layoutId: '4_1x1', presetKey: '2x6' },
                { layoutId: '3_3x4', presetKey: '2x6' },
                { layoutId: '4_3x4', presetKey: '4x6-portrait' },
                { layoutId: '2_1x1', presetKey: '4x6-landscape' },
                { layoutId: '4_1x1', presetKey: '4x6-landscape' },
                { layoutId: '2_1x1', presetKey: 'thermal80' },
                { layoutId: '3_1x1', presetKey: 'thermal80' },
                { layoutId: '3_3x4', presetKey: 'photo5x7' }
            ];
            targets = standardLayouts.map(tl => engine.createTemplate(tl.layoutId, tl.presetKey));
        }

        const generatedTemplates = [];
        const warnings = [];
        targets.forEach(targetTpl => {
            const report = engine.applyUniversalThemeWithReport(uTheme, targetTpl);
            TemplateCatalog.upsert(report.template);
            generatedTemplates.push(report.template);
            report.warnings.forEach(w => warnings.push({ templateId: report.template.templateId, name: report.template.name, ...w }));
        });

        return { templates: generatedTemplates, warnings };
    }
};
if (typeof window !== 'undefined') window.UniversalThemeStore = UniversalThemeStore;

// ============================================================
// INDEXEDDB STORAGE for large payloads (photos, composed result)
// localStorage quota (~5MB) is too small for 4 base64 photos +
// the composed strip + dithered PNG. Big payloads live in IDB.
// ============================================================
const PB_DB = (() => {
    const DB_NAME = 'photobooth';
    const STORE = 'kv';
    let dbPromise = null;

    function open() {
        if (dbPromise) return dbPromise;
        dbPromise = new Promise((resolve, reject) => {
            if (!('indexedDB' in window)) { reject(new Error('IndexedDB not supported')); return; }
            const req = indexedDB.open(DB_NAME, 1);
            req.onupgradeneeded = () => {
                if (!req.result.objectStoreNames.contains(STORE)) {
                    req.result.createObjectStore(STORE);
                }
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
        return dbPromise;
    }

    async function set(key, val) {
        const db = await open();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(STORE, 'readwrite');
            tx.objectStore(STORE).put(val, key);
            tx.oncomplete = () => resolve(true);
            tx.onerror = () => reject(tx.error);
        });
    }

    async function get(key) {
        const db = await open();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(STORE, 'readonly');
            const req = tx.objectStore(STORE).get(key);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
    }

    async function del(key) {
        const db = await open();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(STORE, 'readwrite');
            tx.objectStore(STORE).delete(key);
            tx.oncomplete = () => resolve(true);
            tx.onerror = () => reject(tx.error);
        });
    }

    async function clear() {
        const db = await open();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(STORE, 'readwrite');
            tx.objectStore(STORE).clear();
            tx.oncomplete = () => resolve(true);
            tx.onerror = () => reject(tx.error);
        });
    }

    return { set, get, del, clear };
})();

// Async variants of Session for LARGE keys (photos / composed result).
// Primary: IndexedDB. Fallback: localStorage (for older cached sessions).
const SessionAsync = {
    // Large payloads that must NOT go through localStorage (quota)
    largeKeys: ['raw_photos', 'photos', 'result', 'dithered'],
    async set(key, val) {
        window['_pb_mem_' + key] = val;
        if (this.largeKeys.includes(key)) {
            await PB_DB.set(key, val).catch(e => console.warn('IDB set failed for', key, e));
            try { localStorage.setItem('pb_' + key, JSON.stringify(val)); }
            catch (e) { /* quota exceeded - IDB is the source of truth */ }
        } else {
            Session.set(key, val);
        }
    },
    async get(key) {
        if (this.largeKeys.includes(key)) {
            try {
                const idbVal = await PB_DB.get(key);
                if (idbVal !== undefined) { window['_pb_mem_' + key] = idbVal; return idbVal; }
            } catch (e) { console.warn('IDB get failed for', key, e); }
            const lsVal = Session.get(key);
            if (lsVal) return lsVal;
            return window['_pb_mem_' + key] !== undefined ? window['_pb_mem_' + key] : null;
        }
        return Session.get(key);
    },
    async remove(key) {
        if (typeof window !== 'undefined') delete window['_pb_mem_' + key];
        await PB_DB.del(key).catch(() => {});
        try { localStorage.removeItem('pb_' + key); } catch (e) {}
    },
    async clear() {
        await PB_DB.clear().catch(() => {});
        Session.clear();
    }
};

// ============================================================
// FINAL-ASSET RETENTION
// Production assets are handed only to the native bridge method whose contract
// is device-local encrypted storage (externalUpload is always false here).
// Browser IndexedDB retention exists only behind localhost ?demo=1.
// ============================================================
function isLocalPrototypeDemo() {
    if (!PB_DEMO_BUILD) return false;
    const host = String(location.hostname || '').toLowerCase();
    if (host !== 'localhost' && host !== '127.0.0.1') return false;
    // Bare localhost has no device bridge, so nothing real can run: use the
    // local demo (matches the local admin PIN). With a bridge, opt in via ?demo=1.
    if (!window.PhotoboothDevice) return true;
    if (new URLSearchParams(location.search).get('demo') === '1') {
        sessionStorage.setItem('pb_demo_mode', '1');
    }
    return sessionStorage.getItem('pb_demo_mode') === '1';
}

const PB_DEMO_ARCHIVE = (() => {
    const DB_NAME = 'photobooth_demo_archive';
    const STORE = 'final_assets';
    let dbPromise = null;

    function open() {
        if (dbPromise) return dbPromise;
        dbPromise = new Promise((resolve, reject) => {
            const request = indexedDB.open(DB_NAME, 1);
            request.onupgradeneeded = () => {
                if (!request.result.objectStoreNames.contains(STORE)) {
                    request.result.createObjectStore(STORE, { keyPath: 'id' });
                }
            };
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
        return dbPromise;
    }

    async function put(record) {
        const db = await open();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(STORE, 'readwrite');
            tx.objectStore(STORE).put(record);
            tx.oncomplete = () => resolve(true);
            tx.onerror = () => reject(tx.error);
        });
    }

    async function purgeExpired(now = Date.now()) {
        const db = await open();
        return new Promise((resolve, reject) => {
            let deleted = 0;
            const tx = db.transaction(STORE, 'readwrite');
            const request = tx.objectStore(STORE).openCursor();
            request.onsuccess = () => {
                const cursor = request.result;
                if (!cursor) return;
                const purgeAt = new Date(cursor.value.purgeAfter || 0).getTime();
                if (purgeAt > 0 && purgeAt <= now) {
                    cursor.delete();
                    deleted += 1;
                }
                cursor.continue();
            };
            tx.oncomplete = () => resolve(deleted);
            tx.onerror = () => reject(tx.error);
        });
    }

    async function listMetadata() {
        const db = await open();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(STORE, 'readonly');
            const request = tx.objectStore(STORE).getAll();
            request.onsuccess = () => resolve((request.result || []).map(record => ({
                id: record.id,
                mode: record.mode,
                eventName: record.eventName,
                state: record.state,
                createdAt: record.createdAt,
                purgeAfter: record.purgeAfter
            })));
            request.onerror = () => reject(request.error);
        });
    }

    return { put, purgeExpired, listMetadata };
})();

async function retainCurrentFinalAssets({ printJobId = null } = {}) {
    const mode = Kiosk.mode;
    if (mode === 'event' && !Kiosk.eventKeepFinalAssets) {
        adminAuditLocal('asset.retention_skipped', { mode, reason: 'event_setting_disabled' });
        return { status: 'skipped' };
    }

    const colorDataUrl = (await SessionAsync.get('result')) || Session.result;
    const printDataUrl = (await SessionAsync.get('dithered')) || Session.dithered || colorDataUrl;
    if (!colorDataUrl || !printDataUrl) return { status: 'missing_assets' };

    const now = Date.now();
    const record = {
        id: Session.sessionId || crypto.randomUUID(),
        kioskId: Kiosk.kioskId,
        printJobId,
        mode,
        eventName: mode === 'event' ? Kiosk.eventName : null,
        state: mode === 'event' ? 'pending_event_export' : 'retained_until_purge',
        createdAt: new Date(now).toISOString(),
        purgeAfter: new Date(now + (mode === 'redeem' ? 24 * 60 * 60 * 1000 : 30 * 24 * 60 * 60 * 1000)).toISOString(),
        colorDataUrl,
        printDataUrl
    };

    const bridge = window.PhotoboothDevice;
    if (bridge && typeof bridge.storeFinalAssetsLocally === 'function') {
        try {
            const result = await bridge.storeFinalAssetsLocally({
                ...record,
                externalUpload: false,
                rawPhotosIncluded: false
            });
            if (result && result.success) {
                adminAuditLocal('asset.retained_locally', {
                    assetId: result.assetId || record.id,
                    mode,
                    purgeAfter: record.purgeAfter
                });
                return { status: 'retained', assetId: result.assetId || record.id };
            }
            return { status: 'unavailable', error: (result && result.error) || 'local_archive_failed' };
        } catch (e) {
            console.error('Native final-asset retention failed:', e);
            return { status: 'unavailable', error: 'local_archive_failed' };
        }
    }

    if (isLocalPrototypeDemo()) {
        await PB_DEMO_ARCHIVE.put(record);
        adminAuditLocal('demo_asset.retained', {
            assetId: record.id,
            mode,
            purgeAfter: record.purgeAfter
        });
        return { status: 'retained_demo', assetId: record.id };
    }

    adminAuditLocal('asset.retention_unavailable', { mode, reason: 'native_bridge_missing' });
    return { status: 'unavailable', error: 'native_bridge_missing' };
}

async function purgeExpiredFinalAssets() {
    const bridge = window.PhotoboothDevice;
    if (bridge && typeof bridge.purgeExpiredFinalAssets === 'function') {
        try {
            return await bridge.purgeExpiredFinalAssets({ kioskId: Kiosk.kioskId });
        } catch (e) {
            console.error('Native asset purge failed:', e);
            return { success: false, error: 'native_purge_failed' };
        }
    }
    if (isLocalPrototypeDemo()) {
        const deleted = await PB_DEMO_ARCHIVE.purgeExpired();
        return { success: true, deleted, demo: true };
    }
    return { success: false, error: 'native_bridge_missing' };
}

async function getFinalAssetRetentionStatus() {
    const bridge = window.PhotoboothDevice;
    if (bridge && typeof bridge.finalAssetRetentionStatus === 'function') {
        return bridge.finalAssetRetentionStatus({ kioskId: Kiosk.kioskId });
    }
    if (isLocalPrototypeDemo()) {
        const records = await PB_DEMO_ARCHIVE.listMetadata();
        return { success: true, records, demo: true };
    }
    return { success: false, records: [], error: 'native_bridge_missing' };
}

const i18n = {
    "en": {
        "title": "Photo Booth",
        "cam_error": "Camera Error",
        "retake_btn": "Retake",
        "btn_process": "Process",
        "proc_title": "Processing Photos",
        "proc_desc": "Applying high-quality filters...",
        "print_title": "Your photos are ready.",
        "print_desc": "Scan the QR code to save photos to your phone, or print now.",
        "print_color": "Premium Color",
        "print_retro": "Retro Edition",
        "btn_finish": "Finish",
        "btn_print": "Print Photo",
        "uploading": "Uploading to Cloud...",
        "brand": "MEMORIES",
        "home_subtitle": "Photo booth. Solo is great, squad is better.",
        "home_price": "Starting at {price}",
        "home_notice": "To use this booth, please contact the counter or staff",
        "home_start": "Tap here to start",
        "home_menu_ask": "What would you like to make today?",
        "home_menu_receipt": "Receipt photo", "home_menu_receipt_sub": "Shoot and print on receipt paper",
        "home_menu_postcard": "Memory postcard", "home_menu_postcard_sub": "Your photo with a note to keep",
        "home_menu_sticker": "Sticker photo", "home_menu_sticker_sub": "Small photos to decorate and stick anywhere",
        "btn_back": "BACK",
        "layout_title": "Choose Your Layout",
        "layout_desc": "Select a frame style that matches your mood.",
        "layout_1": "1 Frame",
        "layout_2": "2 Frames",
        "layout_3": "3 Frames",
        "layout_4": "4 Frames",
        "btn_continue": "Continue",
        "btn_cancel": "CANCEL",
        "tpl_title": "Choose Frame",
        "tpl_desc": "Select a frame style that matches your mood.",
        "tpl_start": "Start shooting",
        "tpl_light": "Classic Y2K",
        "tpl_light_sub": "Minimalist Monochrome",
        "tpl_dark": "Retro Ticket",
        "tpl_dark_sub": "Receipt Style",
        "tpl_mint": "Web Browser",
        "tpl_mint_sub": "Mac OS Window",
        "tpl_blue": "Music Player",
        "tpl_blue_sub": "Retro MP3",
        "tpl_exhibition": "Exhibition",
        "tpl_exhibition_sub": "Ticket Style"
    },
    "th": {
        "title": "โฟโต้บูธ",
        "cam_error": "กล้องมีปัญหา",
        "retake_btn": "ถ่ายใหม่",
        "btn_process": "ประมวลผล",
        "proc_title": "กำลังประมวลผลรูปภาพ",
        "proc_desc": "กำลังใส่ฟิลเตอร์คุณภาพสูง...",
        "print_title": "รูปภาพของคุณพร้อมแล้ว",
        "print_desc": "สแกน QR Code เพื่อดาวน์โหลดรูปภาพลงมือถือ หรือกดพิมพ์ได้ทันที",
        "print_color": "ภาพสีพรีเมียม",
        "print_retro": "ภาพเรโทร",
        "btn_finish": "เสร็จสิ้น",
        "btn_print": "พิมพ์รูป",
        "uploading": "กำลังอัปโหลด...",
        "brand": "MEMORIES",
        "home_subtitle": "ตู้ถ่ายรูป ถ่ายคนเดียวก็ได้ ถ่ายเป็นแก๊งยิ่งดี",
        "home_price": "เริ่มต้น {price}",
        "home_notice": "ต้องการใช้ตู้ กรุณาติดต่อเคาน์เตอร์หรือพนักงาน",
        "home_start": "แตะที่นี่เพื่อเริ่มถ่ายรูป",
        "home_menu_ask": "วันนี้อยากถ่ายแบบไหน แตะเลือกได้เลย",
        "home_menu_receipt": "ถ่ายรูปใบเสร็จ", "home_menu_receipt_sub": "ถ่ายแล้วพิมพ์ลงกระดาษใบเสร็จ",
        "home_menu_postcard": "โปสการ์ดความทรงจำ", "home_menu_postcard_sub": "รูปของคุณ พร้อมที่ให้เขียนถึงใครสักคน",
        "home_menu_sticker": "ถ่ายรูปตู้สติกเกอร์", "home_menu_sticker_sub": "รูปเล็กหลายใบ แต่งแล้วเอาไปแปะได้",
        "btn_back": "กลับ",
        "layout_title": "เลือกรูปแบบ",
        "layout_desc": "เลือกสไตล์กรอบที่เข้ากับอารมณ์ของคุณ",
        "layout_1": "1 รูป",
        "layout_2": "2 รูป",
        "layout_3": "3 รูป",
        "layout_4": "4 รูป",
        "btn_continue": "ดำเนินการต่อ",
        "btn_cancel": "ยกเลิก",
        "tpl_title": "เลือกกรอบรูป",
        "tpl_desc": "เลือกสไตล์กรอบที่เข้ากับอารมณ์ของคุณ",
        "tpl_start": "เริ่มถ่ายรูป",
        "tpl_light": "คลาสสิก Y2K",
        "tpl_light_sub": "มินิมอลขาวดำ",
        "tpl_dark": "เรโทรทิคเก็ต",
        "tpl_dark_sub": "สไตล์ใบเสร็จ",
        "tpl_mint": "เว็บเบราว์เซอร์",
        "tpl_mint_sub": "หน้าต่าง Mac OS",
        "tpl_blue": "เครื่องเล่นเพลง",
        "tpl_blue_sub": "เรโทร MP3",
        "tpl_exhibition": "นิทรรศการ",
        "tpl_exhibition_sub": "สไตล์ตั๋วงาน"
    }
};

function setLanguage(lang) {
    localStorage.setItem('pb_lang', lang);
    applyLanguage();
}

function getLanguage() {
    return localStorage.getItem('pb_lang') || 'th';
}

function applyLanguage() {
    const lang = getLanguage();
    const dict = i18n[lang] || i18n['th'];
    
    document.querySelectorAll('.lang-btn').forEach(btn => {
        if (btn.dataset.lang === lang) {
            btn.classList.add('text-gray-900', 'font-bold');
            btn.classList.remove('text-gray-400');
        } else {
            btn.classList.remove('text-gray-900', 'font-bold');
            btn.classList.add('text-gray-400');
        }
    });

    document.querySelectorAll('[data-i18n]').forEach(el => {
        const key = el.getAttribute('data-i18n');
        if (dict[key]) {
            if (el.children.length > 0) {
                for (let i = 0; i < el.childNodes.length; i++) {
                    if (el.childNodes[i].nodeType === 3 && el.childNodes[i].nodeValue.trim().length > 0) {
                        el.childNodes[i].nodeValue = dict[key] + ' ';
                        break;
                    }
                }
            } else {
                el.innerText = dict[key];
            }
        }
    });
}

// Call applyLanguage on load to ensure UI starts with correct language
if (typeof document !== 'undefined') {
    document.addEventListener('DOMContentLoaded', () => {
        applyLanguage();
        if ('serviceWorker' in navigator) {
            navigator.serviceWorker.register('/sw.js').catch(err => {
                console.warn('SW registration failed:', err);
            });
        }
    });
}


class IdleTimer {
    // Silent reset: after the idle time the customer's photos are cleared and the
    // kiosk returns to the start screen. There is no on-screen warning.
    constructor(timeoutMs, redirectUrl) {
        this.timeoutMs = Kiosk.mode === 'redeem' ? 90000 : Math.max(Number(timeoutMs) || 120000, 120000);
        this.redirectUrl = redirectUrl;
        this.timer = null;
        this._onActivity = this.reset.bind(this);
    }
    start() {
        ['pointerdown', 'mousemove', 'keydown'].forEach(evt => {
            document.addEventListener(evt, this._onActivity, { passive: true });
        });
        this.reset();
    }
    reset() {
        clearTimeout(this.timer);
        void touchPrintPass().catch(() => {});
        this.timer = setTimeout(async () => {
            await closePrintPassAndClearCustomer();
            window.location.replace(this.redirectUrl);
        }, this.timeoutMs);
    }
    stop() {
        clearTimeout(this.timer);
        ['pointerdown', 'mousemove', 'keydown'].forEach(evt => {
            document.removeEventListener(evt, this._onActivity);
        });
    }
}

// ============================================================
// ESC/POS PRINTER (WebUSB) - real printer output for thermal modes
// ============================================================
const ESC_POS = {
    // Printer dot widths per paper mode (common 58mm/80mm/100mm heads)
    dotWidth: { thermal58: 384, thermal80: 576, thermal100: 832 },
    // Max printable dots (head height) - keep conservative for roll printers
    maxHeightDots: 40000,

    // Convert a canvas (dithered B&W preferred) to a monochrome raster
    // scaled to target printer width. Returns { dotsPerLine, bytes, width, height }
    rasterize(canvas, targetWidth) {
        const srcW = canvas.width, srcH = canvas.height;
        const scale = targetWidth / srcW;
        const outW = Math.round(srcW * scale);
        const outH = Math.round(srcH * scale);
        // floor to byte boundary per line
        const paddedW = Math.ceil(outW / 8) * 8;

        const tmp = document.createElement('canvas');
        tmp.width = outW;
        tmp.height = outH;
        const ctx = tmp.getContext('2d');
        ctx.drawImage(canvas, 0, 0, outW, outH);
        const imgData = ctx.getImageData(0, 0, outW, outH);
        const d = imgData.data;

        const bytesPerLine = paddedW / 8;
        const data = new Uint8Array(outH * bytesPerLine);
        for (let y = 0; y < outH; y++) {
            for (let x = 0; x < outW; x++) {
                const lum = (d[(y * outW + x) * 4] * 0.299 +
                            d[(y * outW + x) * 4 + 1] * 0.587 +
                            d[(y * outW + x) * 4 + 2] * 0.114);
                // thermal printers burn the dot -> "dark pixel" = 0 bit
                if (lum < 128) {
                    const byteIdx = y * bytesPerLine + (x >> 3);
                    data[byteIdx] |= (0x80 >> (x & 7));
                }
            }
        }
        return { width: outW, height: outH, paddedW, bytesPerLine, data };
    },

    // Build full ESC/POS byte payload for raster bit image (GS v 0)
    buildPayload(canvas, paperMode, copies = 1) {
        const width = this.dotWidth[paperMode] || 384;
        const raster = this.rasterize(canvas, width);
        const bytesPerLine = raster.bytesPerLine;
        const xL = bytesPerLine & 0xFF, xH = (bytesPerLine >> 8) & 0xFF;
        const yL = raster.height & 0xFF, yH = (raster.height >> 8) & 0xFF;

        const header = [0x1D, 0x76, 0x30, 0x00, xL, xH, yL, yH];
        const chunk = new Uint8Array(header.length + raster.data.length);
        chunk.set(header, 0);
        chunk.set(raster.data, header.length);

        // Compose final payload: init + [raster + feed + cut] for each copy.
        // Each receipt is physically separated by the auto cutter.
        const init = [0x1B, 0x40];
        const feed = [0x1D, 0x64, 0x03];  // feed 3 dots... use GS L 3 lines
        const cut = [0x1D, 0x56, 0x41, 0x30]; // partial cut
        let totalLen = init.length + copies * (chunk.length + feed.length + cut.length);
        const out = new Uint8Array(totalLen);
        let off = 0;
        out.set(init, off); off += init.length;
        for (let i = 0; i < copies; i++) {
            out.set(chunk, off); off += chunk.length;
            out.set(feed, off); off += feed.length;
            out.set(cut, off); off += cut.length;
        }
        return out;
    }
};

const USBPrinter = {
    connected: null,
    endpoint: null,
    async connect(preferredDevice = null) {
        if (this.connected && this.connected.opened) return this.connected;
        if (!('usb' in navigator)) throw new Error('WebUSB not supported on this browser');
        
        let device = preferredDevice || this.connected;
        if (!device) {
            try {
                const pairedDevices = await navigator.usb.getDevices();
                if (pairedDevices && pairedDevices.length > 0) {
                    device = pairedDevices[0];
                }
            } catch (e) {
                console.warn('getDevices check failed:', e);
            }
        }
        if (!device) {
            device = await navigator.usb.requestDevice({ filters: [] });
        }
        if (!device.opened) {
            await device.open();
        }
        if (!device.configuration) {
            try { await device.selectConfiguration(1); } catch (e) {}
        }
        
        // Find first bulk OUT endpoint and claim interface
        let endpoint = null;
        for (const config of device.configurations || []) {
            for (const iface of config.interfaces || []) {
                if (iface.alternate) {
                    try { await device.selectAlternateInterface(iface.interfaceNumber, 0); } catch (e) {}
                }
                for (const ep of iface.endpoints || []) {
                    if (ep.direction === 'out' && ep.type === 'bulk') {
                        endpoint = ep.endpointNumber;
                        break;
                    }
                }
                if (endpoint) {
                    try {
                        await device.claimInterface(iface.interfaceNumber);
                    } catch (e) {
                        console.warn('claimInterface warning:', e);
                    }
                    break;
                }
            }
            if (endpoint) break;
        }
        if (!endpoint) throw new Error('No bulk OUT endpoint found on USB printer');
        this.connected = device;
        this.endpoint = endpoint;
        return device;
    },
    async send(bytes) {
        const device = this.connected || await this.connect();
        if (!device || !this.endpoint) throw new Error('USB Printer connection not established');
        const chunkSize = 4096;
        for (let offset = 0; offset < bytes.length; offset += chunkSize) {
            const chunk = bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length));
            await device.transferOut(this.endpoint, chunk);
        }
    },
    async disconnect() {
        if (this.connected) {
            try { await this.connected.close(); } catch (e) {}
        }
        this.connected = null;
        this.endpoint = null;
    }
};

// ============================================================
// BLUETOOTH (BLE) ESC/POS PRINTER - Web Bluetooth, Chrome on Android/PC over https
// Portable thermal printers expose a "serial" GATT service; we look for the first
// writable characteristic among the services these printers commonly use.
// Printers that only speak classic Bluetooth (SPP) are not reachable from a web page.
// ============================================================
const BLEPrinter = {
    SERVICES: [
        '000018f0-0000-1000-8000-00805f9b34fb', // most ESC/POS mini printers (char 2af1)
        'e7810a71-73ae-499d-8c15-faa9aef0c3f2', // Xprinter / Gprinter style
        '49535343-fe7d-4ae5-8fa9-9fafd205e455', // ISSC/Microchip transparent UART
        '0000ff00-0000-1000-8000-00805f9b34fb',
        '0000ffe0-0000-1000-8000-00805f9b34fb', // HM-10 style UART
        '0000fee7-0000-1000-8000-00805f9b34fb',
        '0000ae30-0000-1000-8000-00805f9b34fb', // "cat" style printers
        '0000af30-0000-1000-8000-00805f9b34fb',
        '0000ff80-0000-1000-8000-00805f9b34fb',
    ],
    device: null,
    characteristic: null,

    // Why Web Bluetooth is not usable here (null = usable)
    unsupportedReason() {
        if (typeof window === 'undefined') return 'no_window';
        if (!window.isSecureContext) return 'insecure';
        if (!('bluetooth' in navigator)) {
            const ua = navigator.userAgent || '';
            if (/Line\/|FBAN|FBAV|Instagram|; wv\)/i.test(ua)) return 'in_app';
            if (/SamsungBrowser/i.test(ua)) return 'samsung';
            if (/iPhone|iPad/i.test(ua)) return 'ios';
            return 'browser';
        }
        return null;
    },

    async _attach(device) {
        const server = device.gatt.connected ? device.gatt : await device.gatt.connect();
        let fallback = null;
        for (const service of await server.getPrimaryServices()) {
            let chars = [];
            try { chars = await service.getCharacteristics(); } catch (e) { continue; }
            for (const c of chars) {
                if (c.properties.writeWithoutResponse) { this.characteristic = c; break; }
                if (c.properties.write && !fallback) fallback = c;
            }
            if (this.characteristic) break;
        }
        if (!this.characteristic) this.characteristic = fallback;
        if (!this.characteristic) throw new Error('ble_no_writable_characteristic');
        this.device = device;
        device.addEventListener('gattserverdisconnected', () => { this.characteristic = null; }, { once: true });
        return device;
    },

    // interactive=true shows Chrome's device chooser (needs a tap). Without it we only reuse a printer
    // that was already allowed on this site (each kiosk page is a new document, so print pages reconnect here).
    async connect({ interactive = false } = {}) {
        if (this.device && this.characteristic && this.device.gatt.connected) return this.device;
        const reason = this.unsupportedReason();
        if (reason) throw new Error('ble_unsupported_' + reason);
        this.characteristic = null;
        if (!interactive) {
            const savedId = (JSON.parse(localStorage.getItem('kiosk_printer_config') || '{}')).bleDeviceId;
            const known = typeof navigator.bluetooth.getDevices === 'function' ? await navigator.bluetooth.getDevices() : [];
            const device = known.find((d) => d.id === savedId) || known[0];
            if (!device) throw new Error('ble_not_paired');
            return this._attach(device);
        }
        const device = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: this.SERVICES });
        await this._attach(device);
        const saved = JSON.parse(localStorage.getItem('kiosk_printer_config') || '{}');
        saved.conn = 'bluetooth';
        saved.deviceName = device.name || 'Bluetooth Printer';
        saved.bleDeviceId = device.id;
        localStorage.setItem('kiosk_printer_config', JSON.stringify(saved));
        return device;
    },

    // Small packets with a short pause: cheap printers have tiny buffers and drop data that arrives too fast.
    async send(bytes) {
        if (!this.characteristic) await this.connect();
        const c = this.characteristic;
        const noResponse = c.properties.writeWithoutResponse;
        const size = noResponse ? 180 : 240;
        for (let off = 0; off < bytes.length; off += size) {
            const part = bytes.subarray(off, Math.min(off + size, bytes.length));
            if (noResponse) {
                await c.writeValueWithoutResponse(part);
                await new Promise((r) => setTimeout(r, 8));
            } else {
                await c.writeValueWithResponse(part);
            }
        }
    },

    // ESC/POS for BLE printers: the image goes out in bands of 128 lines (one huge GS v 0 overflows small printers)
    // Scale to the print head and Floyd-Steinberg dither (photos thresholded at 50% turn into blobs)
    dither(canvas, width) {
        const height = Math.round(canvas.height * width / canvas.width);
        const out = document.createElement('canvas');
        out.width = width; out.height = height;
        const ctx = out.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, width, height);
        ctx.drawImage(canvas, 0, 0, width, height);
        const img = ctx.getImageData(0, 0, width, height), d = img.data;
        const lum = new Float32Array(width * height);
        for (let i = 0; i < lum.length; i++) lum[i] = d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114;
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                const i = y * width + x, v = lum[i] < 128 ? 0 : 255, err = lum[i] - v;
                lum[i] = v;
                if (x + 1 < width) lum[i + 1] += err * 7 / 16;
                if (y + 1 < height) {
                    if (x > 0) lum[i + width - 1] += err * 3 / 16;
                    lum[i + width] += err * 5 / 16;
                    if (x + 1 < width) lum[i + width + 1] += err / 16;
                }
            }
        }
        for (let i = 0; i < lum.length; i++) { d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = lum[i]; d[i * 4 + 3] = 255; }
        ctx.putImageData(img, 0, 0);
        return out;
    },

    buildPayload(canvas, paperMode, copies = 1) {
        const width = ESC_POS.dotWidth[paperMode] || 384;
        const raster = ESC_POS.rasterize(this.dither(canvas, width), width);
        const bpl = raster.bytesPerLine;
        const parts = [[0x1B, 0x40]];
        for (let i = 0; i < copies; i++) {
            for (let y = 0; y < raster.height; y += 128) {
                const h = Math.min(128, raster.height - y);
                parts.push([0x1D, 0x76, 0x30, 0x00, bpl & 0xFF, (bpl >> 8) & 0xFF, h & 0xFF, (h >> 8) & 0xFF]);
                parts.push(raster.data.subarray(y * bpl, (y + h) * bpl));
            }
            parts.push([0x1B, 0x64, 0x04, 0x1D, 0x56, 0x41, 0x30]); // feed 4 lines, partial cut (ignored by printers without a cutter)
        }
        const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
        let off = 0;
        for (const p of parts) { out.set(p, off); off += p.length; }
        return out;
    },

    async printDataUrl(dataUrl, paperMode, copies = 1) {
        const canvas = await dataUrlToCanvas(dataUrl);
        await this.connect();
        await this.send(this.buildPayload(canvas, paperMode, copies));
    },
};

// Hidden iframe System Print helper (Windows / macOS / Android print driver)
// When Chrome is launched with --kiosk-printing, window.print() sends directly
// to the default printer WITHOUT showing the print dialog.
function printCanvasViaSystemDialog(canvasOrDataUrl, paperMode = 'photo4x6_dual', copies = 1) {
    // On a kiosk with the agent, printing goes silently through it. The Windows print dialog must never open in front
    // of a customer, so if a flow still ends up here it fails instead of showing the dialog.
    if (typeof window !== 'undefined' && window.PhotoboothPrinter && typeof window.PhotoboothPrinter.printAuthorizedPass === 'function') {
        console.warn('[Print] system print dialog blocked on an agent kiosk');
        return Promise.resolve({ status: 'failed', transport: 'agent_dialog_blocked', silent: true });
    }
    return new Promise((resolve) => {
        let dataUrl = typeof canvasOrDataUrl === 'string' ? canvasOrDataUrl : canvasOrDataUrl.toDataURL('image/png');
        let iframe = document.getElementById('pb-silent-print-frame');
        if (!iframe) {
            iframe = document.createElement('iframe');
            iframe.id = 'pb-silent-print-frame';
            iframe.style.position = 'fixed';
            iframe.style.right = '0';
            iframe.style.bottom = '0';
            iframe.style.width = '0';
            iframe.style.height = '0';
            iframe.style.border = '0';
            iframe.style.opacity = '0';
            iframe.style.pointerEvents = 'none';
            document.body.appendChild(iframe);
        }

        let pageSize = '4in 6in';
        if (paperMode === 'photo4x6_postcard') pageSize = '4in 6in';
        else if (paperMode === 'photo2x6_single') pageSize = '2in 6in';
        else if (paperMode === 'photo5x7') pageSize = '5in 7in';
        else if (paperMode === 'thermal58') pageSize = '58mm auto';
        else if (paperMode === 'thermal80') pageSize = '80mm auto';
        else if (paperMode === 'thermal100') pageSize = '100mm auto';

        // Detect if Chrome is in kiosk-printing mode (silent print)
        const isKioskPrinting = window.matchMedia('print').matches === false
            && (navigator.userAgent.includes('Chrome') || navigator.userAgent.includes('Chromium'));
        console.log(`[Print] paperMode=${paperMode}, copies=${copies}, pageSize=${pageSize}, kioskPrintDetected=${isKioskPrinting}`);

        const doc = iframe.contentWindow.document;
        doc.open();
        let imagesHtml = '';
        for (let i = 0; i < copies; i++) {
            imagesHtml += `<div class="print-page"><img src="${dataUrl}" /></div>`;
        }

        // Use afterprint event to know when printing finishes (works in kiosk mode too)
        let resolved = false;
        const onDone = () => {
            if (resolved) return;
            resolved = true;
            console.log('[Print] afterprint fired — job sent to printer successfully');
            resolve({ status: 'completed', transport: 'system_print', silent: true });
        };

        // Listen for afterprint on the iframe window
        iframe.contentWindow.addEventListener('afterprint', onDone, { once: true });

        // Fallback timeout in case afterprint doesn't fire
        setTimeout(() => {
            if (!resolved) {
                console.log('[Print] fallback timeout — assuming print job was sent');
                resolved = true;
                resolve({ status: 'completed', transport: 'system_print', silent: false });
            }
        }, 4000);

        doc.write(`
            <!DOCTYPE html>
            <html>
            <head>
                <title>Photo Print</title>
                <style>
                    @page { size: ${pageSize}; margin: 0; }
                    html, body { margin: 0; padding: 0; background: white; }
                    .print-page { page-break-after: always; break-after: page; }
                    .print-page:last-child { page-break-after: avoid; break-after: avoid; }
                    img { width: 100%; height: auto; display: block; margin: 0; }
                </style>
            </head>
            <body>
                ${imagesHtml}
            </body>
            </html>
        `);
        doc.close();

        setTimeout(() => {
            try {
                iframe.contentWindow.focus();
                iframe.contentWindow.print();
            } catch (err) {
                console.warn('[Print] iframe print error:', err);
                window.focus();
                window.print();
            }
        }, 200);
    });
}

// Generate clean, high quality test ticket
function createTestPrintCanvas(paperMode = 'thermal80') {
    const isThermal = paperMode.startsWith('thermal');
    const width = paperMode === 'thermal58' ? 384 : (paperMode === 'thermal100' ? 832 : (isThermal ? 576 : 1200));
    const height = isThermal ? 720 : 1800;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);

    ctx.fillStyle = '#0A0A0A';
    ctx.textAlign = 'center';

    const cx = width / 2;
    if (isThermal) {
        ctx.font = 'bold 28px sans-serif';
        ctx.fillText('★ MEMORIES ★', cx, 60);
        ctx.font = '18px sans-serif';
        ctx.fillText('PHOTO BOOTH TEST PRINT', cx, 95);
        ctx.font = '14px monospace';
        ctx.fillText('--------------------------------', cx, 125);
        ctx.font = '15px sans-serif';
        ctx.fillText(`โหมด: ${paperMode.toUpperCase()}`, cx, 155);
        ctx.fillText(`ขนาด: ${width}px · DPI: 203`, cx, 185);
        ctx.fillText(`วันที่: ${new Date().toLocaleString('th-TH')}`, cx, 215);
        ctx.font = '14px monospace';
        ctx.fillText('--------------------------------', cx, 245);

        // Quality test pattern
        ctx.fillStyle = '#000000';
        ctx.fillRect(cx - 150, 265, 300, 30);
        ctx.fillStyle = '#777777';
        ctx.fillRect(cx - 150, 305, 300, 30);

        ctx.fillStyle = '#0A0A0A';
        ctx.font = 'bold 20px sans-serif';
        ctx.fillText('PRINTER STATUS: OK ✓', cx, 385);
        ctx.font = '13px sans-serif';
        ctx.fillText('เครื่องพิมพ์พร้อมใช้งานสำหรับลูกค้า', cx, 415);

        // Barcode
        const barcodeY = 460;
        const bars = [3,1,2,4,1,3,2,1,4,2,3,1,2,1,3,4,1,2,3,1,4,2,1,3,2,4,1,2,3,1,2,4,1,3,2];
        let bx = cx - 130;
        bars.forEach((w, i) => {
            if (i % 2 === 0) ctx.fillRect(bx, barcodeY, w * 1.5, 40);
            bx += w * 2.2;
        });
        ctx.font = '12px monospace';
        ctx.fillText('PB-TEST-SUCCESS-2026', cx, 525);

        // Cut line
        ctx.font = '13px sans-serif';
        ctx.fillText('✂ - - - - - - - - - - - - - - - -', cx, 580);
    } else {
        // High-res photo test pattern
        ctx.font = 'bold 64px sans-serif';
        ctx.fillText('★ MEMORIES PHOTO BOOTH ★', cx, 160);
        ctx.font = '36px sans-serif';
        ctx.fillText('PHOTO PRINTER CALIBRATION TEST', cx, 230);
        ctx.font = '28px monospace';
        ctx.fillText(`Mode: ${paperMode} · Canvas: ${width}x${height}px · 300 DPI`, cx, 290);
        ctx.fillText(`Date: ${new Date().toLocaleString('th-TH')}`, cx, 340);

        // Color test bands
        const colors = ['#FF4444', '#FFAA00', '#22C55E', '#38BDF8', '#8B5CF6', '#EC4899', '#000000', '#888888'];
        const bandW = (width - 200) / colors.length;
        colors.forEach((c, idx) => {
            ctx.fillStyle = c;
            ctx.fillRect(100 + idx * bandW, 400, bandW, 140);
        });

        ctx.fillStyle = '#0A0A0A';
        ctx.font = 'bold 44px sans-serif';
        ctx.fillText('PHOTO PRINTER READY ✓', cx, 640);
        ctx.font = '28px sans-serif';
        ctx.fillText('ระบบพร้อมพิมพ์ภาพคุณภาพสูง (Photo Grade HD)', cx, 700);
    }
    return canvas;
}

// Print the dithered result to a real thermal printer via WebUSB.
// Falls back to system print dialog if WebUSB is unavailable or denied.
async function printViaUSB(paperMode, copies = 1, customDataUrl = null) {
    if (!ESC_POS.dotWidth[paperMode]) {
        throw new Error('Paper mode not supported by ESC/POS: ' + paperMode);
    }
    const ditheredCanvas = await dataUrlToCanvas(customDataUrl || Session.result || Session.dithered || createTestPrintCanvas(paperMode).toDataURL('image/png'));
    const payload = ESC_POS.buildPayload(ditheredCanvas, paperMode, copies);
    await USBPrinter.connect();
    await USBPrinter.send(payload);
}

// Unified adapter used by Kiosk print page and Admin.
// slip: optional download-QR slip (makeQrSlip), printed and cut after the photo copies on receipt paper.
async function printReceiptSet({ dataUrl, paperMode = 'thermal80', jobId, copies = 2, slip = null }) {
    if (Kiosk.mode === 'redeem') {
        throw new Error('โหมดแพ็กเกจต้องพิมพ์ผ่านงานที่อนุมัติสิทธิ์แล้ว');
    }
    const copyCount = (typeof copies === 'number' && copies > 0) ? copies : 2;
    if (!dataUrl) throw new Error('Missing printable asset');

    const config = JSON.parse(localStorage.getItem('kiosk_printer_config') || '{}');
    const conn = config.conn || 'system';
    const selectedPrinter = config.systemPrinterName || '';

    // 1. Silent Direct Print via local backend API (ZERO DIALOG - Works in normal browser & kiosk!)
    try {
        const resp = await fetch('/api/direct-print', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                image: dataUrl,
                copies: copyCount,
                printerName: selectedPrinter,
                paperMode,
                ...(slip ? { slip } : {})
            })
        });
        if (resp.ok) {
            const resJson = await resp.json();
            if (resJson && resJson.success) {
                console.log(`[DirectPrint] Printed silently to ${resJson.printer} (${copyCount} copies)`);
                return { status: 'completed', copiesCompleted: copyCount, transport: 'direct_print', printer: resJson.printer };
            }
        }
    } catch (e) {
        console.warn('[DirectPrint] Local API not available, falling back to other transports:', e);
    }

    // 2. Production Native Bridge (Android / Kiosk App)
    if (window.PhotoboothPrinter && typeof window.PhotoboothPrinter.printReceiptSet === 'function') {
        const nativeResult = await window.PhotoboothPrinter.printReceiptSet({
            jobId,
            dataUrl,
            paperMode,
            copies: copyCount,
            cutEachCopy: true,
            ...(slip ? { slip } : {})
        });
        if (!nativeResult || !['completed', 'ambiguous', 'failed'].includes(nativeResult.status)) {
            return { status: 'ambiguous', error: 'invalid_native_response' };
        }
        return nativeResult;
    }

    // With the kiosk agent installed, printing is silent or it fails: never open the Windows
    // print dialog in front of a customer (the agent already tried the chosen printer above).
    if (window.PhotoboothPrinter && typeof window.PhotoboothPrinter.printAuthorizedPass === 'function') {
        return { status: 'failed', copiesCompleted: 0, transport: 'agent', error: 'agent_direct_print_failed' };
    }

    // 3a. Bluetooth (BLE) thermal printer straight from the browser
    if (conn === 'bluetooth' && paperMode.startsWith('thermal')) {
        try {
            await BLEPrinter.printDataUrl(dataUrl, paperMode, copyCount);
            return { status: 'completed', copiesCompleted: copyCount, transport: 'web_bluetooth' };
        } catch (error) {
            console.warn('Bluetooth print failed:', error);
            return { status: 'failed', copiesCompleted: 0, transport: 'web_bluetooth', error: error && error.message ? error.message : 'ble_failed' };
        }
    }

    // 3. Direct WebUSB for thermal printers
    if (conn === 'usb' && paperMode.startsWith('thermal')) {
        try {
            await printViaUSB(paperMode, copyCount, dataUrl);
            return { status: 'completed', copiesCompleted: copyCount, transport: 'webusb' };
        } catch (error) {
            console.warn('WebUSB failed, falling back to system print dialog:', error);
            try {
                await printCanvasViaSystemDialog(dataUrl, paperMode, copyCount);
                return { status: 'completed', copiesCompleted: copyCount, transport: 'system_print_fallback' };
            } catch (fallbackError) {
                return { status: 'ambiguous', error: error && error.message ? error.message : 'usb_and_fallback_failed' };
            }
        }
    }

    // 4. System Print / Photo printer / Windows driver
    try {
        await printCanvasViaSystemDialog(dataUrl, paperMode, copyCount);
        return { status: 'completed', copiesCompleted: copyCount, transport: 'system_print' };
    } catch (e) {
        console.error('System print error:', e);
        return { status: 'simulator', copiesCompleted: 0, transport: 'simulator' };
    }
}

function dataUrlToCanvas(dataUrl) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
            const c = document.createElement('canvas');
            c.width = img.width; c.height = img.height;
            c.getContext('2d').drawImage(img, 0, 0);
            resolve(c);
        };
        img.onerror = () => reject(new Error('Image load failed'));
        img.src = dataUrl;
    });
}

if (typeof window !== 'undefined') {
    window.USBPrinter = USBPrinter;
    window.BLEPrinter = BLEPrinter;
    window.printCanvasViaSystemDialog = printCanvasViaSystemDialog;
    window.createTestPrintCanvas = createTestPrintCanvas;
    window.printViaUSB = printViaUSB;
    window.printReceiptSet = printReceiptSet;
}

function floydSteinbergDither(imageData) {
    const { data, width, height } = imageData;
    const gray = new Float32Array(width * height);
    for (let i = 0; i < width * height; i++) {
        gray[i] = 0.299 * data[i*4] + 0.587 * data[i*4+1] + 0.114 * data[i*4+2];
    }
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const idx = y * width + x;
            const oldVal = gray[idx];
            const newVal = oldVal < 128 ? 0 : 255;
            gray[idx] = newVal;
            const err = oldVal - newVal;
            if (x + 1 < width) gray[idx + 1] += err * 7 / 16;
            if (x - 1 >= 0 && y + 1 < height) gray[idx + width - 1] += err * 3 / 16;
            if (y + 1 < height) gray[idx + width] += err * 5 / 16;
            if (x + 1 < width && y + 1 < height) gray[idx + width + 1] += err * 1 / 16;
        }
    }
    for (let i = 0; i < width * height; i++) {
        const v = Math.max(0, Math.min(255, gray[i]));
        data[i * 4] = v;
        data[i * 4 + 1] = v;
        data[i * 4 + 2] = v;
        data[i * 4 + 3] = 255;
    }
    return imageData;
}

// Run Floyd-Steinberg dithering off the main thread via a Web Worker.
// Falls back to synchronous processing when workers are unavailable.
let ditherWorker = null;
function ditherImageData(imageData) {
    return new Promise((resolve) => {
        if (ditherWorker === null && typeof Worker !== 'undefined') {
            try {
                ditherWorker = new Worker('/dither-worker.js');
            } catch (e) { ditherWorker = false; }
        }
        if (ditherWorker) {
            const buffer = imageData.data.buffer.slice(0);
            const w = imageData.width, h = imageData.height;
            ditherWorker.onmessage = (e) => {
                resolve(new ImageData(new Uint8ClampedArray(e.data.buffer), e.data.width, e.data.height));
            };
            ditherWorker.onerror = () => { ditherWorker = false; resolve(floydSteinbergDither(imageData)); };
            ditherWorker.postMessage({ width: w, height: h, buffer }, [buffer]);
        } else {
            resolve(floydSteinbergDither(imageData));
        }
    });
}

function getCoverCrop(image, targetWidth, targetHeight, focusX = 0.5, focusY = 0.42) {
    const imageWidth = image.naturalWidth || image.width;
    const imageHeight = image.naturalHeight || image.height;
    const imageRatio = imageWidth / imageHeight;
    const targetRatio = targetWidth / targetHeight;
    let width = imageWidth;
    let height = imageHeight;

    if (imageRatio > targetRatio) width = imageHeight * targetRatio;
    else height = imageWidth / targetRatio;

    const x = Math.max(0, Math.min(imageWidth - width, (imageWidth * focusX) - (width / 2)));
    const y = Math.max(0, Math.min(imageHeight - height, (imageHeight * focusY) - (height / 2)));
    return { x, y, width, height };
}

function composeStrip(photos, templateName, outputWidth = 600, customThemeObj = null, layoutStr = '3_1x1', layoutSize = null) {
    const photoCount = photos.length;
    const scale = outputWidth / 600;
    
    // Paper width = 80mm (8cm) = outputWidth (1200px at scale 2)
    // 1cm = 150px (at scale 2). So at scale 1, 1cm = 75px.
    // 5cm = 375px at scale 1 (750px at scale 2)
    // 2.5cm = 187.5px at scale 1 (375px at scale 2)
    let pt = 48 * scale; // compact header area
    let pb = 92 * scale; // footer / branding area
    let px = 24 * scale; // padding x (left/right)
    let ps = 16 * scale; // photo spacing

    // Admin-configured Layout Sizes (physical cm) are honored for the strip dimensions
    let forcedHeight = null;
    if (layoutSize && layoutSize.width_cm && layoutSize.height_cm) {
        const pxPerCm = outputWidth / layoutSize.width_cm;
        pt = 0.45 * pxPerCm;
        pb = 0.75 * pxPerCm;
        px = 0.32 * pxPerCm;
        ps = 0.21 * pxPerCm;
        // Thermal paper should end after its content. Only fixed photo media
        // needs to preserve the configured physical height.
        if (Kiosk.paperMode === 'photo2x6_single' || Kiosk.paperMode === 'photo5x7') {
            forcedHeight = Math.round(layoutSize.height_cm * pxPerCm);
        }
    }
    
    let bg = '#FFFFFF';
    let text = '#000000';
    let border = '#000000';

    if (customThemeObj) {
        if (customThemeObj.theme_type === 'text') {
            bg = customThemeObj.bg_color || '#FFFFFF';
            text = customThemeObj.text_color || '#000000';
        }
    } else if (templateName === 'dark') {
        bg = '#F9F9F9';
    } else if (templateName === 'mint') {
        px = 30 * scale; // a bit more padding inside window
    } else if (templateName === 'exhibition') {
        px = 30 * scale;
        ps = 20 * scale;
    }

    const availableWidth = outputWidth - px * 2;
    let photoWidth, photoHeight, totalHeight;
    let coords = [];

    let ratio = '1x1';
    let countStr = String(photoCount);
    if (layoutStr && layoutStr.includes('_')) {
        const parts = layoutStr.split('_');
        countStr = parts[0];
        ratio = parts[1];
    }
    const count = parseInt(countStr, 10) || photoCount;

    if (count === 1 || count === 2 || count === 3) {
        photoWidth = availableWidth;
        if (ratio === '16x9') {
            photoHeight = Math.round(photoWidth * (9/16));
        } else {
            photoHeight = Math.round(photoWidth * (4/3)); // 3:4
        }
        if (forcedHeight) {
            const availH = forcedHeight - pt - pb - (ps * (count - 1));
            if (photoHeight > 0 && availH / count < photoHeight) {
                photoHeight = Math.max(1, Math.floor(availH / count));
                photoWidth = ratio === '16x9' ? Math.round(photoHeight * (16/9)) : Math.round(photoHeight * (3/4));
            }
            totalHeight = forcedHeight;
        } else {
            totalHeight = pt + pb + (photoHeight * count) + (ps * (count - 1));
        }
        
        const centeredX = Math.round((outputWidth - photoWidth) / 2);
        for (let i = 0; i < count; i++) {
            coords.push({ x: centeredX, y: pt + i * (photoHeight + ps) });
        }
    } else if (count === 4) {
        photoWidth = availableWidth; // In dynamic roll, 4 photos stack full width or 2x2 grid
        if (ratio === '16x9') {
            photoHeight = Math.round(photoWidth * (9/16));
        } else {
            photoHeight = Math.round(photoWidth * (4/3)); // 3:4
        }
        if (forcedHeight) {
            const availH = forcedHeight - pt - pb - (ps * (count - 1));
            if (photoHeight > 0 && availH / count < photoHeight) {
                photoHeight = Math.max(1, Math.floor(availH / count));
                photoWidth = ratio === '16x9' ? Math.round(photoHeight * (16/9)) : Math.round(photoHeight * (3/4));
            }
            totalHeight = forcedHeight;
        } else {
            totalHeight = pt + pb + (photoHeight * count) + (ps * (count - 1));
        }

        const centeredX = Math.round((outputWidth - photoWidth) / 2);
        for (let i = 0; i < count; i++) {
            coords.push({ x: centeredX, y: pt + i * (photoHeight + ps) });
        }

        const gridX = Math.round((outputWidth - ((photoWidth * 2) + ps)) / 2);
        coords.push({ x: gridX, y: pt }); // Top-Left
        coords.push({ x: gridX + photoWidth + ps, y: pt }); // Top-Right
        coords.push({ x: gridX, y: pt + photoHeight + ps }); // Bottom-Left
        coords.push({ x: gridX + photoWidth + ps, y: pt + photoHeight + ps }); // Bottom-Right
    } else {
        photoWidth = availableWidth;
        photoHeight = photoWidth;
        if (forcedHeight) {
            const availH = forcedHeight - pt - pb - (ps * (count - 1));
            photoHeight = Math.max(1, Math.floor(availH / count));
            totalHeight = forcedHeight;
        } else {
            totalHeight = pt + pb + (photoHeight * count) + (ps * (count - 1));
        }
        for (let i = 0; i < count; i++) {
            coords.push({ x: px, y: pt + i * (photoHeight + ps) });
        }
    }

    const canvas = document.createElement('canvas');
    canvas.width = outputWidth;
    canvas.height = totalHeight;
    const ctx = canvas.getContext('2d');

    // Background
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, outputWidth, totalHeight);

    return new Promise((resolve) => {
        let loaded = 0;
        const images = [];

        if (photos.length === 0) {
            // Draw placeholder
            ctx.fillStyle = text;
            ctx.font = `500 ${18*scale}px "Inter", "Prompt", sans-serif`;
            ctx.textAlign = 'center';
            ctx.fillText('NO PHOTOS', outputWidth / 2, totalHeight / 2);
            resolve(canvas);
            return;
        }

        photos.forEach((src, i) => {
            const img = new Image();
            img.onload = () => {
                images[i] = img;
                checkLoaded();
            };
            img.onerror = () => {
                images[i] = null;
                checkLoaded();
            };
            
            function checkLoaded() {
                loaded++;
                if (loaded === photos.length) {
                    (async () => {
                    images.forEach((im, idx) => {
                        if (idx >= coords.length) return;
                        const { x, y } = coords[idx];
                        
                        if (!im) return;
                        
                        // Crop Image to fill photoWidth and photoHeight exactly (cover)
                        const crop = getCoverCrop(im, photoWidth, photoHeight);

                        // Photo
                        ctx.drawImage(im, crop.x, crop.y, crop.width, crop.height, x, y, photoWidth, photoHeight);
                        
                        // Thin inner black border around photo for graphic pop
                        ctx.strokeStyle = '#000000';
                        ctx.lineWidth = 1 * scale;
                        ctx.strokeRect(x, y, photoWidth, photoHeight);
                    });

                    // ==========================================
                    // DRAW TEMPLATE GRAPHICS
                    // ==========================================
                    
                    ctx.fillStyle = text;
                    ctx.textAlign = 'center';

                    if (templateName === 'light') {
                        // Classic Y2K text
                        ctx.font = `800 ${18*scale}px "Inter", "Prompt", sans-serif`;
                        const dateStr = new Date().toLocaleDateString('en-US', { year: 'numeric', month: '2-digit', day: '2-digit' }).replace(/\//g, '.');
                        ctx.font = `500 ${10*scale}px "Inter", "Prompt", sans-serif`;
                        ctx.fillStyle = '#666666';
                        ctx.fillText(dateStr, outputWidth / 2, totalHeight - pb / 2 + 16*scale);
                        
                        // Draw a tiny black border around the whole strip
                        ctx.strokeStyle = '#000000';
                        ctx.lineWidth = 2 * scale;
                        ctx.strokeRect(0, 0, outputWidth, totalHeight);
                    } 
                    else if (templateName === 'dark') {
                        // Retro Ticket (Receipt)
                        
                        // Top Box
                        ctx.fillStyle = '#000000';
                        ctx.fillRect(px, 20*scale, availableWidth, 44*scale);
                        ctx.fillStyle = '#FFFFFF';
                        ctx.font = `800 ${22*scale}px "Inter", "Prompt", sans-serif`;
                        
                        // Date above photos
                        ctx.fillStyle = '#000000';
                        ctx.font = `500 ${10*scale}px "Inter", "Prompt", sans-serif`;
                        ctx.textAlign = 'right';
                        const dateStr = new Date().toLocaleDateString('en-US', { year: 'numeric', month: '2-digit', day: '2-digit' }).replace(/\//g, '-');
                        ctx.fillText(dateStr, outputWidth - px, 20*scale + 44*scale + 16*scale);
                        ctx.textAlign = 'left';
                        ctx.fillText('TICKET NO. 001', px, 20*scale + 44*scale + 16*scale);
                        
                        // Dashed lines
                        ctx.strokeStyle = '#000000';
                        ctx.lineWidth = 1.5 * scale;
                        ctx.setLineDash([6*scale, 6*scale]);
                        ctx.beginPath();
                        ctx.moveTo(px, totalHeight - pb + 20*scale);
                        ctx.lineTo(outputWidth - px, totalHeight - pb + 20*scale);
                        ctx.stroke();
                        ctx.setLineDash([]);
                        
                        // Barcode at bottom
                        ctx.fillStyle = '#000000';
                        for(let bx = px; bx < outputWidth - px; bx += (Math.random() * 4 + 2) * scale) {
                            ctx.fillRect(bx, totalHeight - pb + 40*scale, (Math.random() * 3 + 1)*scale, 40*scale);
                        }

                        // Outer border
                        ctx.strokeStyle = '#000000';
                        ctx.lineWidth = 2 * scale;
                        ctx.strokeRect(0, 0, outputWidth, totalHeight);
                    }
                    else if (templateName === 'mint') {
                        // Web Browser
                        
                        // Outer border (Rounded)
                        ctx.strokeStyle = '#000000';
                        ctx.lineWidth = 3 * scale;
                        if (ctx.roundRect) {
                            ctx.beginPath();
                            ctx.roundRect(10*scale, 10*scale, outputWidth - 20*scale, totalHeight - 20*scale, 10*scale);
                            ctx.stroke();
                        } else {
                            ctx.strokeRect(10*scale, 10*scale, outputWidth - 20*scale, totalHeight - 20*scale); // fallback
                        }
                        
                        // Header line
                        ctx.beginPath();
                        ctx.moveTo(10*scale, 40*scale);
                        ctx.lineTo(outputWidth - 10*scale, 40*scale);
                        ctx.stroke();
                        
                        // 3 Dots
                        const dotColors = ['#000000', '#000000', '#000000']; // Monochrome Mac dots
                        dotColors.forEach((color, i) => {
                            ctx.fillStyle = '#FFFFFF'; // White fill
                            ctx.beginPath();
                            ctx.arc(25*scale + i*16*scale, 25*scale, 4.5*scale, 0, Math.PI*2);
                            ctx.fill();
                            ctx.strokeStyle = '#000000';
                            ctx.lineWidth = 1.5 * scale;
                            ctx.stroke();
                        });
                        
                        // URL
                        ctx.fillStyle = '#000000';
                        ctx.font = `600 ${10*scale}px "Inter", "Prompt", sans-serif`;
                        ctx.textAlign = 'center';
                        
                        // Footer text
                        ctx.font = `500 ${12*scale}px "Inter", "Prompt", sans-serif`;
                        ctx.fillText('captured moments.', outputWidth / 2, totalHeight - 22*scale);
                    }
                    else if (templateName === 'blue') {
                        // Music Player
                        
                        // Outer border
                        ctx.strokeStyle = '#000000';
                        ctx.lineWidth = 2 * scale;
                        ctx.strokeRect(0, 0, outputWidth, totalHeight);

                        // Header
                        ctx.fillStyle = '#000000';
                        ctx.font = `600 ${14*scale}px "Inter", "Prompt", sans-serif`;
                        ctx.textAlign = 'center';
                        ctx.fillText('NOW PLAYING', outputWidth / 2, 26*scale);
                        
                        // Footer UI
                        const footerY = totalHeight - pb + 20*scale;
                        
                        // Title
                        ctx.font = `800 ${18*scale}px "Inter", "Prompt", sans-serif`;
                        ctx.textAlign = 'left';
                        ctx.font = `400 ${12*scale}px "Inter", "Prompt", sans-serif`;
                        ctx.fillStyle = '#666666';
                        
                        // Heart icon (manual draw for perfect scaling)
                        ctx.fillStyle = '#000000';
                        const hSize = 14 * scale;
                        const hx = outputWidth - px - hSize/2;
                        const hy = footerY + 10*scale;
                        ctx.beginPath();
                        ctx.moveTo(hx, hy + hSize/4);
                        ctx.bezierCurveTo(hx, hy, hx - hSize/2, hy, hx - hSize/2, hy + hSize/4);
                        ctx.bezierCurveTo(hx - hSize/2, hy + hSize/2, hx, hy + hSize*3/4, hx, hy + hSize);
                        ctx.bezierCurveTo(hx, hy + hSize*3/4, hx + hSize/2, hy + hSize/2, hx + hSize/2, hy + hSize/4);
                        ctx.bezierCurveTo(hx + hSize/2, hy, hx, hy, hx, hy + hSize/4);
                        ctx.fill();
                        
                        // Progress bar
                        ctx.strokeStyle = '#E0E0E0';
                        ctx.lineWidth = 4 * scale;
                        ctx.lineCap = 'round';
                        ctx.beginPath();
                        ctx.moveTo(px, footerY + 50*scale);
                        ctx.lineTo(outputWidth - px, footerY + 50*scale);
                        ctx.stroke();
                        
                        ctx.strokeStyle = '#000000';
                        ctx.beginPath();
                        ctx.moveTo(px, footerY + 50*scale);
                        ctx.lineTo(px + (availableWidth * 0.3), footerY + 50*scale);
                        ctx.stroke();
                        
                        ctx.beginPath();
                        ctx.arc(px + (availableWidth * 0.3), footerY + 50*scale, 6*scale, 0, Math.PI*2);
                        ctx.fill();
                        
                        // Time text
                        ctx.fillStyle = '#000000';
                        ctx.font = `400 ${10*scale}px "Inter", "Prompt", sans-serif`;
                        ctx.textAlign = 'left';
                        ctx.fillText('0:58', px, footerY + 68*scale);
                        ctx.textAlign = 'right';
                        ctx.fillText('3:14', outputWidth - px, footerY + 68*scale);
                        
                        // Play controls (Manual drawing)
                        // Play/Pause (2 bars)
                        ctx.fillRect(outputWidth/2 - 4*scale, footerY + 52*scale, 3*scale, 14*scale);
                        ctx.fillRect(outputWidth/2 + 2*scale, footerY + 52*scale, 3*scale, 14*scale);

                        // Skip Back
                        ctx.beginPath();
                        ctx.moveTo(outputWidth/2 - 20*scale, footerY + 59*scale);
                        ctx.lineTo(outputWidth/2 - 30*scale, footerY + 52*scale);
                        ctx.lineTo(outputWidth/2 - 30*scale, footerY + 66*scale);
                        ctx.fill();
                        ctx.fillRect(outputWidth/2 - 32*scale, footerY + 52*scale, 2*scale, 14*scale);

                        // Skip Forward
                        ctx.beginPath();
                        ctx.moveTo(outputWidth/2 + 20*scale, footerY + 59*scale);
                        ctx.lineTo(outputWidth/2 + 30*scale, footerY + 52*scale);
                        ctx.lineTo(outputWidth/2 + 30*scale, footerY + 66*scale);
                        ctx.fill();
                        ctx.fillRect(outputWidth/2 + 32*scale, footerY + 52*scale, 2*scale, 14*scale);
                    }

                    
                    // ==========================================
                    // CUSTOM THEMES
                    // ==========================================
                    if (customThemeObj) {
                        if (customThemeObj.theme_type === 'text') {
                            ctx.fillStyle = text;
                            ctx.textAlign = 'center';
                            
                            // Header
                            if (customThemeObj.header_text) {
                                ctx.font = `700 ${20*scale}px "Inter", "Prompt", sans-serif`;
                                ctx.fillText(customThemeObj.header_text, outputWidth / 2, pt / 2 + 8*scale);
                            }
                            
                            // Footer
                            if (customThemeObj.footer_text) {
                                ctx.font = `600 ${16*scale}px "Inter", "Prompt", sans-serif`;
                                ctx.fillText(customThemeObj.footer_text, outputWidth / 2, totalHeight - pb / 2 + 6*scale);
                            }
                            
                            // Thin border
                            ctx.strokeStyle = '#000000';
                            ctx.lineWidth = 1 * scale;
                            ctx.strokeRect(0, 0, outputWidth, totalHeight);
                        }
                    }

                    // ==========================================
                    // THEME BRANDING (Overrides Top/Bottom text)
                    // ==========================================
                    const gBrand = JSON.parse(localStorage.getItem('kiosk_branding_' + templateName) || '{}');

                    const applyBrandingAndResolve = async () => {
                        // Helper for multiline text
                        const drawMultilineBrandingText = (ctx, text, areaX, areaY, areaWidth, areaHeight, options) => {
                            if (!text) return;
                            const { font = 'Inter', size = 24, color = '#000000', bold = false, italic = false, align = 'center', scale = 1 } = options;

                            const fontWeight = bold ? 'bold' : 'normal';
                            const fontStyle = italic ? 'italic' : 'normal';
                            const computedSize = Number(size) * scale;
                            const lineHeight = computedSize * 1.35;

                            ctx.font = `${fontStyle} ${fontWeight} ${computedSize}px "${font}", sans-serif`;
                            ctx.fillStyle = color;
                            ctx.textAlign = align;

                            const lines = text.split('\n');
                            const totalTextHeight = lines.length * lineHeight;
                            
                            let startY = areaY + (areaHeight - totalTextHeight) / 2 + (computedSize * 0.85);
                            let startX = areaX + areaWidth / 2;
                            if (align === 'left') {
                                startX = areaX + 40 * scale;
                            } else if (align === 'right') {
                                startX = areaX + areaWidth - (40 * scale);
                            }

                            lines.forEach((line, index) => {
                                ctx.fillText(line, startX, startY + (index * lineHeight));
                            });
                        };

                        // 1. Preload any needed Google Fonts
                        const fontsNeeded = new Set();
                        if (gBrand.header && gBrand.header.mode === 'text' && gBrand.header.text && gBrand.header.font) fontsNeeded.add(gBrand.header.font);
                        if (gBrand.footer && gBrand.footer.mode === 'text' && gBrand.footer.text && gBrand.footer.font) fontsNeeded.add(gBrand.footer.font);
                        
                        await Promise.all([...fontsNeeded].map(fontName => {
                            if (!fontName || fontName === 'Inter') return Promise.resolve();
                            const linkId = `gfont-${fontName}`;
                            if (!document.getElementById(linkId)) {
                                const link = document.createElement('link');
                                link.id = linkId;
                                link.rel = 'stylesheet';
                                link.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(fontName)}:ital,wght@0,400;0,700;1,400;1,700&display=swap`;
                                document.head.appendChild(link);
                            }
                            return document.fonts.load(`16px "${fontName}"`).catch(() => {});
                        }));

                        // 2. Draw header
                        if (gBrand.header) {
                            if (gBrand.header.mode === 'text' && gBrand.header.text) {
                                ctx.fillStyle = gBrand.header.bg || bg;
                                ctx.fillRect(0, 0, outputWidth, pt - 2*scale);
                                
                                drawMultilineBrandingText(ctx, gBrand.header.text, 0, 0, outputWidth, pt - 2*scale, {
                                    font: gBrand.header.font || 'Inter',
                                    size: gBrand.header.size || 24,
                                    color: gBrand.header.color || text,
                                    bold: !!gBrand.header.bold,
                                    italic: !!gBrand.header.italic,
                                    align: gBrand.header.align || 'center',
                                    scale: scale
                                });
                            } else if (gBrand.header.mode === 'image' && gBrand.header.base64) {
                                await new Promise(res => {
                                    const himg = new Image();
                                    himg.onload = () => { ctx.drawImage(himg, 0, 0, outputWidth, pt); res(); };
                                    himg.onerror = res;
                                    himg.src = gBrand.header.base64;
                                });
                            }
                        }

                        // 3. Draw footer
                        if (gBrand.footer) {
                            if (gBrand.footer.mode === 'text' && gBrand.footer.text) {
                                ctx.fillStyle = gBrand.footer.bg || bg;
                                ctx.fillRect(0, totalHeight - pb + 2*scale, outputWidth, pb);
                                
                                drawMultilineBrandingText(ctx, gBrand.footer.text, 0, totalHeight - pb + 2*scale, outputWidth, pb, {
                                    font: gBrand.footer.font || 'Inter',
                                    size: gBrand.footer.size || 18,
                                    color: gBrand.footer.color || text,
                                    bold: !!gBrand.footer.bold,
                                    italic: !!gBrand.footer.italic,
                                    align: gBrand.footer.align || 'center',
                                    scale: scale
                                });
                            } else if (gBrand.footer.mode === 'image' && gBrand.footer.base64) {
                                await new Promise(res => {
                                    const fimg = new Image();
                                    fimg.onload = () => { ctx.drawImage(fimg, 0, totalHeight - pb, outputWidth, pb); res(); };
                                    fimg.onerror = res;
                                    fimg.src = gBrand.footer.base64;
                                });
                            }
                        }

                        resolve(canvas);
                    };

                    // For PNG Theme, we load the PNG and draw it OVER the photos
                    if (customThemeObj && customThemeObj.theme_type === 'png' && customThemeObj.png_image) {
                        const overlayImg = new Image();
                        overlayImg.onload = () => {
                            ctx.drawImage(overlayImg, 0, 0, outputWidth, totalHeight);
                            applyBrandingAndResolve();
                        };
                        overlayImg.onerror = applyBrandingAndResolve;
                        overlayImg.src = customThemeObj.png_image;
                    } else {
                        applyBrandingAndResolve();
                    }
                    })(); // end async IIFE
                }
            };
            img.onerror = () => {
                loaded++;
                if (loaded === photos.length) resolve(canvas);
            };
            img.src = src;
        });
    });
}

// ============================================================
// DUAL 2x6 STRIP ON 4x6" CANVAS (1200 x 1800 px)
// ============================================================
function composeDualStrip4x6(photos, templateName, outputWidth = 1200, customThemeObj = null, layoutStr = '4', layoutSize = null) {
    const scale = outputWidth / 1200;
    const canvasWidth = outputWidth;
    const canvasHeight = Math.round(outputWidth * (1800 / 1200));
    const stripWidth = canvasWidth / 2;

    let pt = 60 * scale;
    let pb = 50 * scale;
    let px = 18 * scale;
    let ps = 10 * scale;

    // Admin-configured Layout Sizes (physical cm per strip) drive paddings
    if (layoutSize && layoutSize.width_cm && layoutSize.height_cm) {
        const pxPerCm = stripWidth / layoutSize.width_cm;
        pt = Math.round(0.55 * pxPerCm);
        pb = Math.round(0.45 * pxPerCm);
        px = Math.round(0.12 * pxPerCm);
        ps = Math.round(0.09 * pxPerCm);
    }

    let bg = '#FFFFFF';
    let text = '#000000';

    if (customThemeObj && customThemeObj.theme_type === 'text') {
        bg = customThemeObj.bg_color || '#FFFFFF';
        text = customThemeObj.text_color || '#000000';
    } else if (templateName === 'dark') {
        bg = '#F9F9F9';
    }

    const availW = stripWidth - px * 2;
    const availH = canvasHeight - pt - pb;

    let photoCount = photos.length;
    let countStr = String(photoCount);
    if (layoutStr && layoutStr.includes('_')) {
        countStr = layoutStr.split('_')[0];
    } else if (layoutStr && layoutStr.includes('-cut')) {
        countStr = layoutStr.split('-')[0];
    }
    const count = parseInt(countStr, 10) || photoCount || 4;

    let photoWidth = availW;
    let photoHeight = Math.floor((availH - ps * (count - 1)) / count);

    let leftCoords = [];
    let rightCoords = [];

    for (let i = 0; i < count; i++) {
        const yPos = pt + i * (photoHeight + ps);
        leftCoords.push({ x: px, y: yPos });
        rightCoords.push({ x: stripWidth + px, y: yPos });
    }

    const canvas = document.createElement('canvas');
    canvas.width = canvasWidth;
    canvas.height = canvasHeight;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);

    return new Promise((resolve) => {
        let loaded = 0;
        const images = [];

        if (photos.length === 0) {
            ctx.fillStyle = text;
            ctx.font = `600 ${24*scale}px "Inter", "Prompt", sans-serif`;
            ctx.textAlign = 'center';
            ctx.fillText('NO PHOTOS', canvasWidth / 2, canvasHeight / 2);
            resolve(canvas);
            return;
        }

        photos.forEach((src, i) => {
            const img = new Image();
            img.onload = () => {
                images[i] = img;
                checkLoaded();
            };
            img.onerror = () => {
                images[i] = null;
                checkLoaded();
            };

            function checkLoaded() {
                loaded++;
                if (loaded === photos.length) {
                    (async () => {
                        images.forEach((im, idx) => {
                            if (!im || idx >= count) return;

                            const crop = getCoverCrop(im, photoWidth, photoHeight);

                            // Left Strip
                            const lx = leftCoords[idx].x;
                            const ly = leftCoords[idx].y;
                            ctx.drawImage(im, crop.x, crop.y, crop.width, crop.height, lx, ly, photoWidth, photoHeight);
                            ctx.strokeStyle = '#000000';
                            ctx.lineWidth = 1.5 * scale;
                            ctx.strokeRect(lx, ly, photoWidth, photoHeight);

                            // Right Strip (Identical Dual Strip)
                            const rx = rightCoords[idx].x;
                            const ry = rightCoords[idx].y;
                            ctx.drawImage(im, crop.x, crop.y, crop.width, crop.height, rx, ry, photoWidth, photoHeight);
                            ctx.strokeRect(rx, ry, photoWidth, photoHeight);
                        });

                        // Middle Cut Line
                        ctx.strokeStyle = '#CCCCCC';
                        ctx.lineWidth = 1.5 * scale;
                        ctx.setLineDash([8 * scale, 8 * scale]);
                        ctx.beginPath();
                        ctx.moveTo(stripWidth, 0);
                        ctx.lineTo(stripWidth, canvasHeight);
                        ctx.stroke();
                        ctx.setLineDash([]);

                        // Headers & Footers on Left and Right
                        const drawStripHeaderFooter = (stripOffsetX) => {
                            ctx.fillStyle = text;
                            ctx.textAlign = 'center';

                            if (templateName === 'light') {
                                ctx.font = `800 ${16*scale}px "Inter", "Prompt", sans-serif`;
                                const dateStr = new Date().toLocaleDateString('en-US', { year: 'numeric', month: '2-digit', day: '2-digit' }).replace(/\//g, '.');
                                ctx.font = `500 ${9*scale}px "Inter", "Prompt", sans-serif`;
                                ctx.fillStyle = '#666666';
                                ctx.fillText(dateStr, stripOffsetX + stripWidth / 2, canvasHeight - pb / 2 + 14*scale);
                            } else if (templateName === 'dark') {
                                ctx.fillStyle = '#000000';
                                ctx.fillRect(stripOffsetX + px, 12*scale, availW, 36*scale);
                                ctx.fillStyle = '#FFFFFF';
                                ctx.font = `800 ${18*scale}px "Inter", "Prompt", sans-serif`;
                            } else if (templateName === 'mint') {
                                ctx.font = `600 ${12*scale}px "Inter", "Prompt", sans-serif`;
                                ctx.font = `500 ${10*scale}px "Inter", "Prompt", sans-serif`;
                                ctx.fillText('captured moments.', stripOffsetX + stripWidth / 2, canvasHeight - 15*scale);
                            } else if (templateName === 'blue') {
                                ctx.fillStyle = '#000000';
                                ctx.font = `600 ${12*scale}px "Inter", "Prompt", sans-serif`;
                                ctx.fillText('NOW PLAYING', stripOffsetX + stripWidth / 2, 32*scale);
                                ctx.font = `700 ${14*scale}px "Inter", "Prompt", sans-serif`;
                            }
                        };

                        drawStripHeaderFooter(0);
                        drawStripHeaderFooter(stripWidth);

                        if (customThemeObj && customThemeObj.theme_type === 'png' && customThemeObj.png_image) {
                            const overlayImg = new Image();
                            overlayImg.onload = () => {
                                ctx.drawImage(overlayImg, 0, 0, stripWidth, canvasHeight);
                                ctx.drawImage(overlayImg, stripWidth, 0, stripWidth, canvasHeight);
                                resolve(canvas);
                            };
                            overlayImg.onerror = () => resolve(canvas);
                            overlayImg.src = customThemeObj.png_image;
                        } else {
                            resolve(canvas);
                        }
                    })();
                }
            };
            img.src = src;
        });
    });
}

function loadTemplateImage(source) {
    return new Promise((resolve) => {
        if (!source) { resolve(null); return; }
        const image = new Image();
        if (!String(source).startsWith('data:') && !String(source).startsWith('blob:')) {
            image.crossOrigin = 'anonymous';
        }
        image.onload = () => resolve(image);
        image.onerror = () => resolve(null);
        image.src = source;
    });
}

function drawTemplateTheme(ctx, templateName, theme, width, height) {
    const scale = width / 600;
    const name = String(templateName || 'light');
    const ink = theme && theme.text_color ? theme.text_color : '#0A0A0A';
    ctx.save();
    ctx.fillStyle = ink;
    ctx.textAlign = 'center';
    
    if (theme && theme.theme_type === 'text') {
        if (theme.header_text) {
            ctx.font = `700 ${Math.max(12, 18 * scale)}px "Inter", "Prompt", sans-serif`;
            ctx.fillText(theme.header_text, width / 2, Math.max(24, 52 * scale));
        }
        if (theme.footer_text) {
            ctx.font = `600 ${Math.max(11, 15 * scale)}px "Inter", "Prompt", sans-serif`;
            ctx.fillText(theme.footer_text, width / 2, height - Math.max(18, 42 * scale));
        }
    } else if (name === 'dark') {
        // Retro Ticket / Receipt Style
        ctx.fillStyle = '#0A0A0A';
        ctx.fillRect(28 * scale, 18 * scale, width - 56 * scale, 38 * scale);
        ctx.fillStyle = '#FFFFFF';
        ctx.font = `800 ${Math.max(11, 16 * scale)}px "Inter", "Prompt", sans-serif`;

        // Dashed lines
        ctx.strokeStyle = '#0A0A0A';
        ctx.lineWidth = Math.max(1, 1.5 * scale);
        ctx.setLineDash([6 * scale, 4 * scale]);
        ctx.beginPath();
        ctx.moveTo(28 * scale, 64 * scale);
        ctx.lineTo(width - 28 * scale, 64 * scale);
        ctx.moveTo(28 * scale, height - 56 * scale);
        ctx.lineTo(width - 28 * scale, height - 56 * scale);
        ctx.stroke();
        ctx.setLineDash([]);

        // Footer barcode effect
        ctx.fillStyle = '#0A0A0A';
        ctx.font = `700 ${Math.max(9, 12 * scale)}px "Inter", monospace`;
        ctx.fillText('||| | |||| | || |||| | |||', width / 2, height - 36 * scale);
        ctx.font = `500 ${Math.max(8, 10 * scale)}px "Inter", sans-serif`;
        ctx.fillText('THANK YOU FOR VISITING', width / 2, height - 18 * scale);
    } else if (name === 'mint') {
        // Mac OS Web Browser Window
        // Mac traffic light dots
        const dotR = Math.max(3, 5 * scale);
        const dotY = 32 * scale;
        const startX = 36 * scale;
        
        ctx.fillStyle = '#FF5F56'; // Red
        ctx.beginPath(); ctx.arc(startX, dotY, dotR, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#FFBD2E'; // Yellow
        ctx.beginPath(); ctx.arc(startX + dotR * 2.8, dotY, dotR, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#27C93F'; // Green
        ctx.beginPath(); ctx.arc(startX + dotR * 5.6, dotY, dotR, 0, Math.PI * 2); ctx.fill();

        // Browser URL pill
        ctx.fillStyle = '#F3F4F6';
        const pillW = Math.min(220 * scale, width * 0.45);
        const pillH = 22 * scale;
        ctx.beginPath();
        ctx.roundRect((width - pillW) / 2, dotY - pillH / 2, pillW, pillH, 11 * scale);
        ctx.fill();

        ctx.fillStyle = '#374151';
        ctx.font = `600 ${Math.max(9, 11 * scale)}px "Inter", sans-serif`;

        // Footer
        ctx.fillStyle = '#6B7280';
        ctx.font = `500 ${Math.max(9, 12 * scale)}px "Inter", sans-serif`;
        ctx.fillText('captured moments.', width / 2, height - 28 * scale);
    } else if (name === 'blue') {
        // Retro MP3 / Music Player
        ctx.fillStyle = '#0A0A0A';
        ctx.font = `800 ${Math.max(10, 13 * scale)}px "Inter", sans-serif`;
        ctx.fillText('▶ NOW PLAYING', width / 2, 34 * scale);

        // Progress bar
        const barW = width - 80 * scale;
        const barY = 48 * scale;
        ctx.fillStyle = '#E5E7EB';
        ctx.fillRect(40 * scale, barY, barW, 4 * scale);
        ctx.fillStyle = '#3B82F6';
        ctx.fillRect(40 * scale, barY, barW * 0.65, 4 * scale);

        // Footer
        ctx.fillStyle = '#0A0A0A';
        ctx.font = `800 ${Math.max(12, 16 * scale)}px "Inter", sans-serif`;
        ctx.font = `500 ${Math.max(9, 11 * scale)}px "Inter", sans-serif`;
        ctx.fillStyle = '#6B7280';
        ctx.fillText('02:45 / 03:30 · STEREO HD', width / 2, height - 20 * scale);
    } else {
        // Classic / minimalist: nothing drawn (the owner asked for no date stamp under the frames).
    }
    ctx.restore();
}

// Values for {event_name} / {date} / {time} in theme text layers.
function templateTextVariables() {
    const now = new Date();
    let eventName = '';
    try { eventName = Kiosk.eventName || ''; } catch (e) {}
    return {
        event_name: eventName,
        date: now.toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' }),
        time: now.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }),
        message: String(Session.get('message') || '').slice(0, 80)
    };
}

// Draws an image into a box, keeping nine-slice frame corners at their shape.
function drawImageInBox(ctx, image, x, y, width, height, slice) {
    const engine = window.PhotoTemplateEngine;
    if (!slice || !engine || typeof engine.nineSlicePatches !== 'function') {
        ctx.drawImage(image, x, y, width, height);
        return;
    }
    const iw = image.naturalWidth || image.width || 1;
    const ih = image.naturalHeight || image.height || 1;
    engine.nineSlicePatches(iw, ih, slice, width, height).forEach((p) => {
        ctx.drawImage(image, p.sx, p.sy, p.sw, p.sh, x + p.dx, y + p.dy, p.dw, p.dh);
    });
}

async function drawTextLayer(ctx, layer, width, height, scale) {
    const engine = window.PhotoTemplateEngine;
    const text = engine.resolveTextVariables(layer.text, templateTextVariables());
    if (!text.trim()) return;
    const family = `"${layer.fontFamily || 'Prompt'}", "Prompt", sans-serif`;
    const weight = layer.fontWeight || 600;
    try {
        if (document.fonts && document.fonts.load) await document.fonts.load(`${weight} 32px "${layer.fontFamily || 'Prompt'}"`, text);
    } catch (e) {}
    const measure = (value, size) => {
        ctx.font = `${weight} ${size}px ${family}`;
        return ctx.measureText(value).width;
    };
    const layout = engine.layoutText(text, measure, {
        width, height,
        fontSize: (layer.fontSize || 24) * scale,
        lineHeight: layer.lineHeight || 1.2,
        autoFit: layer.autoFit !== false
    });
    ctx.font = `${weight} ${layout.fontSize}px ${family}`;
    ctx.fillStyle = layer.color || '#111111';
    ctx.textBaseline = 'middle';
    const align = layer.align || 'center';
    ctx.textAlign = align;
    const x = align === 'left' ? -width / 2 : align === 'right' ? width / 2 : 0;
    const top = -(layout.lines.length * layout.lineHeight) / 2;
    layout.lines.forEach((line, index) => {
        ctx.fillText(line, x, top + layout.lineHeight * (index + 0.5));
    });
}

// target.pass: undefined = everything; 'under' = background and back layers only (no photos);
// 'over' = front layers and overlays only, on a transparent canvas. Used for the phone studio.
async function drawTemplateUnit(ctx, schema, images, templateName, customThemeObj, target) {
    const engine = window.PhotoTemplateEngine;
    const pass = target.pass || 'all';
    const scaleX = target.width / schema.canvas.width;
    const scaleY = target.height / schema.canvas.height;
    const bg = customThemeObj && customThemeObj.theme_type === 'text'
        ? (customThemeObj.bg_color || schema.canvas.backgroundColor)
        : schema.canvas.backgroundColor;

    ctx.save();
    ctx.translate(target.x, target.y);
    if (pass !== 'over') {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, target.width, target.height);
    }
    if (pass !== 'over' && schema.canvas && schema.canvas.backgroundImage) {
        const bgImage = await loadTemplateImage(schema.canvas.backgroundImage);
        if (bgImage) {
            const fit = (schema.canvas && schema.canvas.backgroundFitMode) || 'cover';
            if (fit === 'tile') {
                const pat = ctx.createPattern(bgImage, 'repeat');
                if (pat) {
                    ctx.fillStyle = pat;
                    ctx.fillRect(0, 0, target.width, target.height);
                } else {
                    ctx.drawImage(bgImage, 0, 0, target.width, target.height);
                }
            } else if (fit === 'cover' || fit === 'contain') {
                const bw = bgImage.naturalWidth || bgImage.width || 1;
                const bh = bgImage.naturalHeight || bgImage.height || 1;
                const hRatio = target.width / bw;
                const vRatio = target.height / bh;
                const ratio = fit === 'cover' ? Math.max(hRatio, vRatio) : Math.min(hRatio, vRatio);
                const rw = bw * ratio;
                const rh = bh * ratio;
                const rx = (target.width - rw) / 2;
                const ry = (target.height - rh) / 2;
                ctx.save();
                ctx.beginPath();
                ctx.rect(0, 0, target.width, target.height);
                ctx.clip();
                ctx.drawImage(bgImage, rx, ry, rw, rh);
                ctx.restore();
            } else {
                ctx.drawImage(bgImage, 0, 0, target.width, target.height);
            }
        }
    }

    const drawArtboardLayers = async (placement) => {
        if (!Array.isArray(schema.artboard)) return;
        for (const layer of schema.artboard.slice().sort((a, b) => a.zIndex - b.zIndex)) {
            if (!layer || layer.visible === false) continue;
            if ((layer.placement || 'front') !== placement) continue;
            const isText = layer.type === 'text';
            if (!isText && !layer.url) continue;
            const image = isText ? null : await loadTemplateImage(layer.url);
            if (!isText && !image) continue;
            const lx = layer.x * scaleX;
            const ly = layer.y * scaleY;
            const lw = layer.width * scaleX;
            const lh = layer.height * scaleY;
            ctx.save();
            ctx.globalAlpha = typeof layer.opacity === 'number' ? layer.opacity : 1;
            ctx.translate(lx + lw / 2, ly + lh / 2);
            ctx.rotate(((layer.rotation || 0) * Math.PI) / 180);
            if (isText) await drawTextLayer(ctx, layer, lw, lh, scaleY);
            else drawImageInBox(ctx, image, -lw / 2, -lh / 2, lw, lh, layer.slice);
            ctx.restore();
        }
    };

    if (pass !== 'over') await drawArtboardLayers('back');
    if (pass === 'under') { ctx.restore(); return; }

    if (pass !== 'over') schema.slots.slice().sort((a, b) => a.zIndex - b.zIndex).forEach((slot) => {
        const image = images[engine.slotPhoto(schema, slot) - 1];
        const x = slot.x * scaleX;
        const y = slot.y * scaleY;
        const width = slot.width * scaleX;
        const height = slot.height * scaleY;
        ctx.save();
        ctx.translate(x + width / 2, y + height / 2);
        ctx.rotate((slot.rotation * Math.PI) / 180);
        // The photo fills `area`; the slot's frame shape decides what part of it stays visible.
        let area = { x: -width / 2, y: -height / 2, w: width, h: height };
        const shape = slot.shape || 'rectangle';
        if (shape === 'stamp') {
            // Postage stamp: the photo is cut to the perforated outline, no border line.
            const stamp = engine.stampGeometry(width, height);
            ctx.translate(-width / 2, -height / 2);
            ctx.clip(new Path2D(stamp.path));
            ctx.translate(width / 2, height / 2);
        } else if (shape !== 'rectangle') {
            ctx.translate(-width / 2, -height / 2);
            ctx.clip(new Path2D(engine.shapeSvgPath(shape, width, height)));
            ctx.translate(width / 2, height / 2);
        } else {
            ctx.beginPath();
            ctx.rect(-width / 2, -height / 2, width, height);
            ctx.clip();
        }
        if (image) {
            const crop = engine.getCoverCrop(
                image.naturalWidth || image.width,
                image.naturalHeight || image.height,
                area.w,
                area.h,
                slot.focusX,
                slot.focusY
            );
            ctx.drawImage(image, crop.x, crop.y, crop.width, crop.height, area.x, area.y, area.w, area.h);
        } else {
            // Elegant 3:4 photo placeholder with camera icon & label
            ctx.fillStyle = '#F3F4F6';
            ctx.fillRect(-width / 2, -height / 2, width, height);
            ctx.strokeStyle = '#E5E7EB';
            ctx.lineWidth = Math.max(1, 1.5 * scaleX);
            ctx.strokeRect(-width / 2, -height / 2, width, height);

            ctx.fillStyle = '#9CA3AF';
            ctx.font = `700 ${Math.max(11, 15 * scaleX)}px "Inter", sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(`📸 Photo ${slot.index}`, 0, -8 * scaleX);
            ctx.font = `600 ${Math.max(9, 11 * scaleX)}px "Inter", sans-serif`;
            ctx.fillStyle = '#B0B5BF';
            ctx.fillText('3:4 Ratio', 0, 12 * scaleX);
        }
        ctx.restore();
    });

    await drawArtboardLayers('front');

    // Sticker frames are full designs with their own lettering: no date stamp over the photo.
    if (!schema.decorate) drawTemplateTheme(ctx, templateName, customThemeObj, target.width, target.height);

    const customOverlay = customThemeObj && customThemeObj.theme_type === 'png'
        ? await loadTemplateImage(customThemeObj.png_image)
        : null;
    if (customOverlay) ctx.drawImage(customOverlay, 0, 0, target.width, target.height);
    const schemaOverlay = await loadTemplateImage(schema.overlay && schema.overlay.url);
    if (schemaOverlay) {
        const fitMode = (schema.overlay && schema.overlay.fitMode) || 'cover';
        if (schema.overlay && schema.overlay.slice) {
            drawImageInBox(ctx, schemaOverlay, 0, 0, target.width, target.height, schema.overlay.slice);
        } else if (fitMode === 'cover' || fitMode === 'contain') {
            const ow = schemaOverlay.naturalWidth || schemaOverlay.width || 1;
            const oh = schemaOverlay.naturalHeight || schemaOverlay.height || 1;
            const hRatio = target.width / ow;
            const vRatio = target.height / oh;
            const ratio = fitMode === 'cover' ? Math.max(hRatio, vRatio) : Math.min(hRatio, vRatio);
            const rw = ow * ratio;
            const rh = oh * ratio;
            const rx = (target.width - rw) / 2;
            const ry = (target.height - rh) / 2;
            ctx.save();
            ctx.beginPath();
            ctx.rect(0, 0, target.width, target.height);
            ctx.clip();
            ctx.drawImage(schemaOverlay, rx, ry, rw, rh);
            ctx.restore();
        } else {
            ctx.drawImage(schemaOverlay, 0, 0, target.width, target.height);
        }
    }
    ctx.restore();
}

// The customer's own stickers (decorate.html), as extra front layers of the template they were placed on.
// Session 'decor' = { templateId, stickers: [{ url, x, y, width, height, rotation }] } in template canvas units.
const MAX_CUSTOMER_STICKERS = 30;
function withCustomerDecor(template) {
    if (!template || !template.decorate) return template;
    const decor = Session.get('decor');
    if (!decor || decor.templateId !== template.templateId || !Array.isArray(decor.stickers)) return template;
    const ok = (url) => typeof url === 'string' && /^\/stickers\/[a-z0-9_-]+\/[a-z0-9_.-]+\.png$/i.test(url);
    const extra = decor.stickers.filter((s) => s && ok(s.url)).slice(0, MAX_CUSTOMER_STICKERS).map((s, i) => ({
        id: 'customer_sticker_' + i, name: 'Customer sticker', type: 'image', url: s.url, placement: 'front',
        x: Number(s.x) || 0, y: Number(s.y) || 0, width: Math.max(1, Number(s.width) || 1), height: Math.max(1, Number(s.height) || 1),
        rotation: Number(s.rotation) || 0, zIndex: 900 + i, opacity: 1, visible: true
    }));
    return extra.length ? { ...template, artboard: [...(template.artboard || []), ...extra] } : template;
}

async function composeTemplateBySchema(photos, templateName, outputWidth, customThemeObj, schema, paperMode) {
    const engine = window.PhotoTemplateEngine;
    const normalized = withCustomerDecor(engine.normalizeTemplate(schema));
    const images = await Promise.all((photos || []).map(loadTemplateImage));
    const preview = Number(outputWidth) < 1000;
    let canvasWidth;
    let canvasHeight;
    let targets;

    if (normalized.type === '2x6' && paperMode === 'photo4x6_dual' && normalized.printSettings.printTwoPerPage) {
        canvasWidth = preview ? Math.max(240, Math.round(outputWidth)) : 1200;
        canvasHeight = Math.round(canvasWidth * 1.5);
        targets = [
            { x: 0, y: 0, width: canvasWidth / 2, height: canvasHeight },
            { x: canvasWidth / 2, y: 0, width: canvasWidth / 2, height: canvasHeight }
        ];
    } else {
        canvasWidth = preview ? Math.max(220, Math.round(outputWidth)) : normalized.canvas.width;
        canvasHeight = Math.round(canvasWidth * (normalized.canvas.height / normalized.canvas.width));
        targets = [{ x: 0, y: 0, width: canvasWidth, height: canvasHeight }];
    }

    const canvas = document.createElement('canvas');
    canvas.width = canvasWidth;
    canvas.height = canvasHeight;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D context is unavailable.');
    for (const target of targets) {
        await drawTemplateUnit(ctx, normalized, images, templateName, customThemeObj, target);
    }
    if (targets.length === 2) {
        ctx.save();
        ctx.strokeStyle = '#B8B8B8';
        ctx.lineWidth = Math.max(1, canvasWidth / 800);
        ctx.setLineDash([canvasWidth / 120, canvasWidth / 120]);
        ctx.beginPath();
        ctx.moveTo(canvasWidth / 2, 0);
        ctx.lineTo(canvasWidth / 2, canvasHeight);
        ctx.stroke();
        ctx.restore();
    }
    return canvas;
}

async function composePhotoByMode(photos, templateName, outputWidth = 600, customThemeObj = null, layoutStr = '4', layoutSize = null) {
    const mode = Kiosk.paperMode || 'photo4x6_dual';
    const schema = TemplateCatalog.current(layoutStr, mode);
    if (window.PhotoTemplateEngine && schema) {
        return composeTemplateBySchema(photos, templateName, outputWidth, customThemeObj, schema, mode);
    }
    if (mode === 'photo4x6_dual') {
        return await composeDualStrip4x6(photos, templateName, outputWidth, customThemeObj, layoutStr, layoutSize);
    } else {
        return await composeStrip(photos, templateName, outputWidth, customThemeObj, layoutStr, layoutSize);
    }
}

// Fetch the admin-configured Layout Size (cm) for a layout string like '3_1x1' or '4'
async function fetchLayoutSizeFor(layoutStr) {
    let countStr = '4';
    if (layoutStr && layoutStr.includes('_')) countStr = layoutStr.split('_')[0];
    else if (layoutStr) countStr = String(layoutStr).split('-')[0];
    const sizes = await fetchLayoutSizes();
    const found = sizes.find(s => String(s.layout_id) === String(countStr));
    if (found && found.width_cm && found.height_cm) {
        return { width_cm: Number(found.width_cm), height_cm: Number(found.height_cm) };
    }
    return null;
}

// ======================== SESSION GIF ========================
// One frame per confirmed (filtered) photo, built in gif-worker.js, kept in
// IndexedDB until the session ends, uploaded with a per-session ticket from the
// native agent. Every failure here is GIF-only: printing and photo QR go on.
const GIF_BLOB_KEY = 'gif_blob';
const GIF_MAX_BYTES = 20 * 1024 * 1024;
const GIF_BUILD_TIMEOUT_MS = 20000;
const GIF_STORY_TIMEOUT_MS = 60000;
// The framed GIF is made at 720 x 1280 (same 9:16 shape as the 1080 x 1920 frame): a phone shows it
// ~400 px wide, and real photos at 1080 x 1920 came to several MB, too slow to load from the QR code.
const GIF_STORY_WIDTH = 720;      // phone-size framed GIF: bigger frames, slower tablets

// Theme packs that come with a phone-size (1080 x 1920) one-photo frame for the GIF:
// public/theme-packs/<pack>-story.json, made by scripts/theme-packs/build-story.mjs.
const GIF_STORY_PACKS = ['wanted', 'exhibition', 'boarding', 'goodvibes'];
async function gifStoryFrameFor(template) {
    const match = /^custom_pack_(.+?)_(58|80|100)_\d+$/.exec(template?.templateId || '');
    if (!match || !GIF_STORY_PACKS.includes(match[1])) return null;
    try {
        const response = await fetch(`/theme-packs/${match[1]}-story.json`, { cache: 'no-cache' });
        if (!response.ok) return null;
        const pack = await response.json();
        return pack?.template?.slots?.length ? pack.template : null;
    } catch (_) { return null; }
}
// Every photo placed alone in the story frame, so the GIF swaps photos inside the theme's frame.
async function framePhotosForGif(photos) {
    let template = null;
    try { template = TemplateCatalog.current(); } catch (_) {}
    const story = await gifStoryFrameFor(template);
    if (!story) return null;
    const framed = [];
    for (const photo of photos) {
        const canvas = await composeTemplateBySchema([photo], null, GIF_STORY_WIDTH, null, story, 'story');
        framed.push(canvas.toDataURL('image/jpeg', 0.92));
        await new Promise((resolve) => setTimeout(resolve, 0));   // let the screen breathe between frames
    }
    return { photos: framed, maxEdge: Math.round(GIF_STORY_WIDTH * story.canvas.height / story.canvas.width) };
}

// Called once when a session starts so a mid-session admin change cannot flip it.
function snapshotGifSetting() {
    Session.gifEnabled = !!(Kiosk.gifEnabled && Kiosk.qrEnabled);
    Session.gifStatus = Session.gifEnabled ? 'pending' : 'disabled';
    Session.gifTicket = null;
    Session.gifResult = null;
}

async function ensureGifUploadTicket() {
    if (!Session.gifEnabled || Session.gifTicket?.ticket) return;
    if (isLocalPrototypeDemo()) {
        Session.gifTicket = { ticket: 'demo', expiresAt: new Date(Date.now() + 3 * 3600000).toISOString() };
        return;
    }
    const bridge = window.PhotoboothDevice;
    if (!bridge || typeof bridge.issueGifUploadTicket !== 'function' || !Session.sessionId) return;
    const pass = Session.authorization;
    try {
        const result = await bridge.issueGifUploadTicket({
            kioskId: Kiosk.kioskId,
            sessionId: Session.sessionId,
            mode: Kiosk.mode === 'redeem' ? 'redeem' : 'event',
            passId: pass?.passId || null,
            sessionToken: pass?.sessionToken || null,
            packageId: Kiosk.packageId || null
        });
        if (result?.ticket) Session.gifTicket = { ticket: result.ticket, expiresAt: result.expiresAt };
        else console.warn('GIF ticket unavailable:', result?.error);
    } catch (e) {
        console.warn('GIF ticket request failed:', e);
    }
}

// Resolves to 'ready' | 'skipped' | 'failed' | 'too_large'. Never throws.
async function buildSessionGif(photos) {
    await PB_DB.del(GIF_BLOB_KEY).catch(() => {});
    if (!Session.gifEnabled) return (Session.gifStatus = 'disabled');
    if (!Array.isArray(photos) || photos.length < 2) return (Session.gifStatus = 'skipped');
    let worker;
    try {
        let framed = null;
        try { framed = await framePhotosForGif(photos); } catch (e) { console.warn('GIF frame skipped:', e); }
        worker = new Worker('/gif-worker.js', { type: 'module' });
        const reply = await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('timeout')), framed ? GIF_STORY_TIMEOUT_MS : GIF_BUILD_TIMEOUT_MS);
            worker.onmessage = (e) => { clearTimeout(timer); resolve(e.data); };
            worker.onerror = (e) => { clearTimeout(timer); reject(new Error(e.message || 'worker_error')); };
            worker.postMessage(framed || { photos });
        });
        if (!reply?.ok) {
            return (Session.gifStatus = reply?.error === 'too_large' ? 'too_large' : 'failed');
        }
        if (reply.blob.size > GIF_MAX_BYTES) return (Session.gifStatus = 'too_large');
        await PB_DB.set(GIF_BLOB_KEY, reply.blob);
        return (Session.gifStatus = 'ready');
    } catch (e) {
        console.warn('GIF build failed:', e);
        return (Session.gifStatus = 'failed');
    } finally {
        if (worker) worker.terminate();
    }
}

// Resolves { success, downloadUrl?, expiresAt?, demoBlob?, error? }.
async function uploadSessionGif() {
    let blob;
    try { blob = await PB_DB.get(GIF_BLOB_KEY); } catch (_) {}
    if (!(blob instanceof Blob)) return { success: false, error: 'missing_gif' };
    if (blob.size > GIF_MAX_BYTES) return { success: false, error: 'too_large' };
    if (isLocalPrototypeDemo()) return { success: true, demoBlob: blob };
    // Already uploaded for this session (page reloaded / revisited): reuse the same link.
    const cached = Session.gifResult;
    if (cached && cached.downloadUrl && Date.parse(cached.expiresAt) > Date.now()) return { success: true, ...cached };
    for (let attempt = 0; attempt < 2; attempt++) {
        if (!Session.gifTicket?.ticket) await ensureGifUploadTicket();
        const ticket = Session.gifTicket?.ticket;
        if (!ticket) return { success: false, error: 'ticket_unavailable' };
        try {
            const res = await fetch(`${SUPABASE_URL}/functions/v1/session-gif`, {
                method: 'POST',
                headers: { 'Content-Type': 'image/gif', 'x-gif-ticket': ticket },
                body: blob
            });
            const body = await res.json().catch(() => ({}));
            if (res.ok && body.downloadUrl) {
                const result = { downloadUrl: body.downloadUrl, expiresAt: body.expiresAt };
                Session.gifResult = result;
                return { success: true, ...result };
            }
            // A spent or expired ticket: ask the agent for a fresh one and try once more.
            if (attempt === 0 && (res.status === 401 || res.status === 409)) {
                Session.gifTicket = null;
                continue;
            }
            return { success: false, error: body.error || `http_${res.status}` };
        } catch (e) {
            return { success: false, error: 'network_error' };
        }
    }
    return { success: false, error: 'ticket_unavailable' };
}

// ======================== SUPABASE UPLOAD ========================
// Photos for the download QR go through the session-photo Edge Function. The native
// agent issues a one-session ticket (it holds the kiosk credential); the browser then
// uploads with that ticket only. There is no anonymous write access to Storage.
let photoTicket = null;

async function ensurePhotoUploadTicket() {
    if (photoTicket && photoTicket.sessionId === Session.sessionId && Date.parse(photoTicket.expiresAt) > Date.now() + 60000) {
        return photoTicket.ticket;
    }
    const bridge = window.PhotoboothDevice;
    if (!bridge || typeof bridge.issuePhotoUploadTicket !== 'function' || !Session.sessionId) return null;
    try {
        const result = await bridge.issuePhotoUploadTicket({
            kioskId: Kiosk.kioskId,
            sessionId: Session.sessionId,
            mode: Kiosk.mode === 'event' ? 'event' : 'redeem',
            eventName: Kiosk.mode === 'event' ? Kiosk.eventName : '',
            layout: Session.layout || ''
        });
        if (result && result.ticket) {
            photoTicket = { ticket: result.ticket, expiresAt: result.expiresAt, sessionId: Session.sessionId };
            return result.ticket;
        }
        console.warn('Photo ticket unavailable:', result && result.error);
    } catch (e) {
        console.warn('Photo ticket request failed:', e);
    }
    return null;
}

// kind: 'color' (must be uploaded first) or 'dither'. Returns the public URL or null.
async function uploadToCloud(dataUrl, kind) {
    if (!dataUrl) return null;
    try {
        const ticket = await ensurePhotoUploadTicket();
        if (!ticket) return null;
        const blob = await (await fetch(dataUrl)).blob();
        const response = await fetch(`${SUPABASE_URL}/functions/v1/session-photo`, {
            method: 'POST',
            headers: { 'Content-Type': blob.type || 'image/jpeg', 'x-photo-ticket': ticket, 'x-photo-kind': kind },
            body: blob
        });
        const body = await response.json().catch(() => ({}));
        if (!response.ok || !body.url) {
            console.error(`Photo upload failed (${response.status}):`, body.error);
            return null;
        }
        return body.url;
    } catch (err) {
        console.error('Cloud upload error:', err);
        return null;
    }
}

// ======================== PHONE PHOTO STUDIO ========================
// The photo QR can open a phone page (studio/) where the customer picks a colour look and skin
// smoothing, then saves. It needs the shots without the frame plus the frame split in two layers
// (behind / in front of the photos) and where the photo slots are. Built in processing (the raw
// shots are erased there), uploaded from the print page with the same one-session photo ticket.
const STUDIO_BUNDLE_KEY = 'studio_bundle';
const STUDIO_SHOT_EDGE = 1600;
const STUDIO_FRAME_WIDTH = 1200;

function studioScaled(image, maxEdge) {
    const w = image.naturalWidth || image.width, h = image.naturalHeight || image.height;
    const k = Math.min(1, maxEdge / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.round(w * k); c.height = Math.round(h * k);
    c.getContext('2d').drawImage(image, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.88);
}

// shots: the confirmed photos before any filter. Stores the bundle for the print page. Never throws.
async function prepareStudioBundle(shots, layoutStr) {
    await PB_DB.del(STUDIO_BUNDLE_KEY).catch(() => {});
    if (!Kiosk.studioEnabled || !Kiosk.qrEnabled || !Array.isArray(shots) || !shots.length) return false;
    try {
        const images = (await Promise.all(shots.map(loadTemplateImage))).filter(Boolean);
        const bundle = { shots: images.map((img) => studioScaled(img, STUDIO_SHOT_EDGE)), frame: null };
        const schema = window.PhotoTemplateEngine && TemplateCatalog.current(layoutStr);
        if (schema) {
            const t = withCustomerDecor(PhotoTemplateEngine.normalizeTemplate(schema));
            const width = STUDIO_FRAME_WIDTH, height = Math.round(width * t.canvas.height / t.canvas.width);
            const k = width / t.canvas.width;
            const layer = async (pass, type) => {
                const c = document.createElement('canvas');
                c.width = width; c.height = height;
                await drawTemplateUnit(c.getContext('2d'), t, [], 'custom_schema', null, { x: 0, y: 0, width, height, pass });
                return type === 'png' ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', 0.9);
            };
            bundle.frame = {
                width, height,
                under: await layer('under', 'jpeg'),
                over: await layer('over', 'png'),
                slots: t.slots.map((s) => ({ index: PhotoTemplateEngine.slotPhoto(t, s), x: Math.round(s.x * k), y: Math.round(s.y * k),
                    width: Math.round(s.width * k), height: Math.round(s.height * k), rotation: s.rotation || 0,
                    shape: s.shape || 'rectangle', focusX: s.focusX ?? 0.5, focusY: s.focusY ?? 0.42, zIndex: s.zIndex || s.index }))
            };
        }
        await PB_DB.set(STUDIO_BUNDLE_KEY, bundle);
        return true;
    } catch (e) {
        console.warn('Studio bundle skipped:', e);
        return false;
    }
}

async function postStudioPart(ticket, kind, body, contentType) {
    const response = await fetch(`${SUPABASE_URL}/functions/v1/session-photo`, {
        method: 'POST',
        headers: { 'Content-Type': contentType, 'x-photo-ticket': ticket, 'x-photo-kind': kind },
        body
    });
    const json = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(json.error || `http_${response.status}`);
    return json;
}

// After the colour photo is uploaded (same ticket). Resolves to the studio link, or null.
async function uploadStudioBundle(originalUrl) {
    if (!Kiosk.studioEnabled) return null;
    let bundle = null;
    try { bundle = await PB_DB.get(STUDIO_BUNDLE_KEY); } catch (_) {}
    if (!bundle || !Array.isArray(bundle.shots) || !bundle.shots.length) return null;
    try {
        const ticket = await ensurePhotoUploadTicket();
        if (!ticket) return null;
        const blob = async (dataUrl) => (await fetch(dataUrl)).blob();
        for (const shot of bundle.shots.slice(0, 8)) await postStudioPart(ticket, 'studio-shot', await blob(shot), 'image/jpeg');
        if (bundle.frame) {
            await postStudioPart(ticket, 'studio-under', await blob(bundle.frame.under), 'image/jpeg');
            await postStudioPart(ticket, 'studio-over', await blob(bundle.frame.over), 'image/png');
        }
        const manifest = {
            original: originalUrl || null,
            frame: bundle.frame ? { width: bundle.frame.width, height: bundle.frame.height, slots: bundle.frame.slots } : null
        };
        const done = await postStudioPart(ticket, 'studio-manifest', JSON.stringify(manifest), 'application/vnd.photobooth.studio+json');
        if (!done.studioId) return null;
        await PB_DB.del(STUDIO_BUNDLE_KEY).catch(() => {});
        return `${Kiosk.studioUrl}/#${done.studioId}`;
    } catch (e) {
        console.warn('Studio upload failed, the QR opens the plain photo:', e);
        return null;
    }
}

// Looks for the phone studio, managed on the main kiosk's admin page and published for every kiosk.
// stored locally as { looks: [{ id, name, builtin?, atlas? (PNG data URL), size?, strength, enabled }],
//                     defaults: { look, smooth, bright, tone } }
const STUDIO_LOOKS_KEY = 'kiosk_studio_looks';
const StudioLooks = {
    load() {
        let saved = null;
        try { saved = JSON.parse(localStorage.getItem(STUDIO_LOOKS_KEY) || 'null'); } catch (_) {}
        const builtins = (window.LookEngine ? LookEngine.BUILTIN : []).map((l) => ({ id: l.id, name: l.th, builtin: true, strength: 1, enabled: true }));
        const looks = Array.isArray(saved?.looks) ? saved.looks : [];
        // Built-ins first (keeping their saved switches), then uploaded LUTs.
        const merged = builtins.map((b) => Object.assign(b, looks.find((l) => l.id === b.id && l.builtin) || {}, { builtin: true }))
            .concat(looks.filter((l) => !l.builtin));
        const defaults = Object.assign({ look: 'none', smooth: 0.35, bright: 0.25, tone: 0 }, saved?.defaults || {});
        return { looks: merged, defaults };
    },
    save(value) {
        try { localStorage.setItem(STUDIO_LOOKS_KEY, JSON.stringify(value)); return true; }
        catch (_) { return false; }
    },
    // Sent to the cloud (main kiosk only); the phone studio reads it from there.
    async publish() {
        const bridge = window.PhotoboothDevice;
        if (!bridge || typeof bridge.publishStudioLooks !== 'function') return { success: false, error: 'not_supported' };
        const { looks, defaults } = this.load();
        return bridge.publishStudioLooks({
            looks: looks.filter((l) => l.enabled !== false).map((l) => ({ id: l.id, name: l.name, builtin: !!l.builtin,
                strength: l.strength ?? 1, atlas: l.builtin ? null : l.atlas })),
            defaults
        });
    }
};

// ======================== ONE-QR DOWNLOAD PAGE ========================
// One QR opens the download page (dl.html on the web host) with every version of the photo. The page
// gets the files' names in the URL fragment (never sent to a server) and only builds links to this
// project's storage. Returns the link, or null when the uploaded URLs are not the expected kind.
const SHARE_PAGE_URL = 'https://photobooth-tau-one.vercel.app/d';

function buildShareLink({ colorUrl, ditherUrl, gifUrl, studioId, expiresAt } = {}) {
    const photoName = (url, prefix) => {
        const base = `${SUPABASE_URL}/storage/v1/object/public/photobooth/${prefix}`;
        if (typeof url !== 'string' || !url.startsWith(base)) return null;
        const rest = url.slice(base.length);
        return /^\d{13}_[0-9a-f]{24}\.(jpg|png)$/.test(rest) ? rest : null;
    };
    const parts = [];
    const c = photoName(colorUrl, 'photo_');
    const r = photoName(ditherUrl, 'retro_');
    if (c) parts.push('c=' + c);
    if (r) parts.push('r=' + r);
    const g = typeof gifUrl === 'string' && gifUrl.startsWith(`${SUPABASE_URL}/functions/v1/session-gif?a=`)
        ? gifUrl.split('?a=')[1] : null;
    if (g && /^[0-9a-f-]{36}$/i.test(g)) parts.push('g=' + g);
    if (!c && !r) return null;
    if (typeof studioId === 'string' && /^[0-9a-f]{32}$/.test(studioId)) parts.push('s=' + studioId);
    const x = Date.parse(expiresAt || '');
    if (x > 0) parts.push('x=' + Math.floor(x / 1000));
    return `${SHARE_PAGE_URL}#${parts.join('&')}`;
}

// The small slip printed (and cut) after the photo on receipt paper: the one-QR link with a short line
// above and the expiry under it. Width = the printer's dots, so it prints 1:1. Resolves to a PNG data URL, or null.
const QR_SLIP_DOTS = { thermal58: 384, thermal80: 576, thermal100: 832 };
async function makeQrSlip(link, expiresAt, paperMode = Kiosk.paperMode) {
    if (!link || typeof QRCode === 'undefined') return null;
    const w = QR_SLIP_DOTS[paperMode] || 576;
    const pad = Math.round(w * 0.06), qrSize = Math.round(w * 0.6);
    const big = Math.round(w * 0.06), small = Math.round(w * 0.042);
    const holder = document.createElement('div');
    new QRCode(holder, { text: link, width: qrSize, height: qrSize, colorDark: '#000000', colorLight: '#FFFFFF', correctLevel: QRCode.CorrectLevel.M });
    const qr = holder.querySelector('canvas');
    if (!qr) return null;
    try { await Promise.all([document.fonts.load(`600 ${big}px Prompt`), document.fonts.load(`400 ${small}px Prompt`)]); } catch (_) {}
    const x = Date.parse(expiresAt || '');
    const below = ['โหลดรูป · แต่งรูป · เลือกฟิลเตอร์'];
    if (x > 0) {
        const d = new Date(x);
        below.push(`ใช้ได้ถึง ${d.toLocaleDateString('th-TH', { day: 'numeric', month: 'short' })} ${d.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} น.`);
    }
    const c = document.createElement('canvas');
    c.width = w;
    c.height = pad + Math.round(big * 1.6) + qrSize + Math.round(pad * 0.5) + Math.round(below.length * small * 1.6) + pad;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.fillStyle = '#000000';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.font = `600 ${big}px Prompt, sans-serif`;
    ctx.fillText('สแกนรับรูปลงมือถือ', w / 2, pad, w - pad * 2);
    let y = pad + Math.round(big * 1.6);
    ctx.imageSmoothingEnabled = false;   // crisp modules on thermal paper
    ctx.drawImage(qr, Math.round((w - qrSize) / 2), y, qrSize, qrSize);
    y += qrSize + Math.round(pad * 0.5);
    below.forEach((line, i) => {
        ctx.font = `${i ? 400 : 600} ${small}px Prompt, sans-serif`;
        ctx.fillText(line, w / 2, y + i * small * 1.6, w - pad * 2);
    });
    return c.toDataURL('image/png');
}

// The session-photo function writes the log row together with the upload, so the
// kiosk has nothing left to log. Kept so older pages calling it keep working.
async function logSessionToCloud() {
    return true;
}

// ======================== BUILT-IN THEME PACKS ========================
// Ready-made themes shipped with the app (images under /theme-packs/). Each pack is copied once into this
// kiosk's own themes, so it can be edited, hidden or deleted like any other; a deleted theme stays deleted
// until the pack's version changes.
const THEME_PACK_URLS = ['/theme-packs/wanted-58mm.json', '/theme-packs/exhibition-58mm.json', '/theme-packs/boarding-58mm.json',
    '/theme-packs/wanted-80mm.json', '/theme-packs/exhibition-80mm.json', '/theme-packs/boarding-80mm.json',
    '/theme-packs/goodvibes-80mm.json', '/theme-packs/pinkretro-80mm.json', '/theme-packs/moment-80mm.json',
    '/theme-packs/lace-80mm.json', '/theme-packs/slowdays-80mm.json',
    '/theme-packs/memoryreport-80mm.json', '/theme-packs/airline-80mm.json', '/theme-packs/newyear-80mm.json'];
const ThemePacks = {
    async installAll() {
        for (const url of THEME_PACK_URLS) {
            try {
                const response = await fetch(url, { cache: 'no-cache' });
                if (!response.ok) continue;
                const pack = await response.json();
                if (!pack || !pack.packId || !Array.isArray(pack.templates)) continue;
                const key = 'kiosk_theme_pack_' + pack.packId;
                if (localStorage.getItem(key) === String(pack.version)) continue;
                const ids = new Set(pack.templates.map(t => t && t.templateId));
                const own = TemplateCatalog.loadStored().filter(t => !(t && ids.has(t.templateId)));
                localStorage.setItem(TEMPLATE_CATALOG_KEY, JSON.stringify(own.concat(pack.templates)));
                localStorage.setItem(key, String(pack.version));
            } catch (error) {
                console.warn('Theme pack not installed:', url, error);
            }
        }
    }
};
if (typeof window !== 'undefined') window.ThemePacks = ThemePacks;

// ======================== OFFICIAL THEME LIBRARY ========================
// Only the main kiosk (set on the server) can publish; it sends the themes it made itself. Every other kiosk
// keeps that set as its read-only official library, next to the themes it made itself (which are never touched).
// Talks to the server only through the native bridge.
const THEME_BUNDLE_ID_KEY = 'kiosk_theme_bundle_id';
const ThemeSync = {
    available() {
        return !!(window.PhotoboothDevice && typeof window.PhotoboothDevice.themeLatest === 'function');
    },
    // What this kiosk made itself (never the presets, never the official library).
    collect() {
        let universal = [];
        try {
            const value = JSON.parse(localStorage.getItem(UNIVERSAL_THEME_STORAGE_KEY) || '[]');
            universal = Array.isArray(value) ? value : [];
        } catch (_) { universal = []; }
        const officialThemeIds = OfficialThemes.ids('customThemes');
        return {
            catalog: TemplateCatalog.loadCustom(),
            customThemes: getLocalCustomThemes().filter(t => t && !officialThemeIds.has(t.id)),
            universalThemes: universal
        };
    },
    // Writes several keys together or not at all.
    writeAll(values) {
        const before = {};
        for (const key of Object.keys(values)) before[key] = localStorage.getItem(key);
        try {
            for (const [key, value] of Object.entries(values)) localStorage.setItem(key, value);
            return true;
        } catch (_) {
            for (const [key, value] of Object.entries(before)) {
                try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch (_) { /* best effort */ }
            }
            return false;
        }
    },
    applyOfficial(id, bundle) {
        return this.writeAll({
            [OFFICIAL_THEME_KEYS.catalog]: JSON.stringify(Array.isArray(bundle.catalog) ? bundle.catalog : []),
            [OFFICIAL_THEME_KEYS.customThemes]: JSON.stringify(Array.isArray(bundle.customThemes) ? bundle.customThemes : []),
            [THEME_BUNDLE_ID_KEY]: id
        });
    },
    // The main kiosk lost its browser data (reinstall): put its own published themes back as its own.
    restoreOwn(id, bundle) {
        return this.writeAll({
            [TEMPLATE_CATALOG_KEY]: JSON.stringify(Array.isArray(bundle.catalog) ? bundle.catalog : []),
            kiosk_local_custom_themes: JSON.stringify(Array.isArray(bundle.customThemes) ? bundle.customThemes : []),
            [UNIVERSAL_THEME_STORAGE_KEY]: JSON.stringify(Array.isArray(bundle.universalThemes) ? bundle.universalThemes : []),
            [THEME_BUNDLE_ID_KEY]: id
        });
    },
    async canPublish() {
        if (!this.available()) return false;
        const latest = await window.PhotoboothDevice.themeLatest();
        return !!(latest && latest.success && latest.canPublish);
    },
    async publish() {
        if (!this.available()) return { success: false, error: 'not_on_kiosk' };
        const result = await window.PhotoboothDevice.themePublish({ bundle: this.collect() });
        if (result && result.success && result.id) {
            // The publisher's themes are its own, not a library copy.
            try { OfficialThemes.clear(); localStorage.setItem(THEME_BUNDLE_ID_KEY, result.id); } catch (_) { /* next sync fixes it */ }
        }
        return result || { success: false, error: 'no_response' };
    },
    async syncNow() {
        if (!this.available()) return { status: 'unavailable' };
        const latest = await window.PhotoboothDevice.themeLatest();
        if (!latest || !latest.success) return { status: 'error', error: latest && latest.error };
        if (!latest.id) return { status: 'none' };
        if (latest.id === localStorage.getItem(THEME_BUNDLE_ID_KEY)) return { status: 'current' };
        if (latest.publishedBySelf) {
            const hasOwn = TemplateCatalog.loadCustom().length > 0 || getLocalCustomThemes().length > 0;
            if (hasOwn) { localStorage.setItem(THEME_BUNDLE_ID_KEY, latest.id); return { status: 'current' }; }
        }
        const full = await window.PhotoboothDevice.themeFetch();
        if (!full || !full.success || !full.bundle || !full.id) return { status: 'error', error: full && full.error };
        const ok = latest.publishedBySelf ? this.restoreOwn(full.id, full.bundle) : this.applyOfficial(full.id, full.bundle);
        return ok ? { status: latest.publishedBySelf ? 'restored' : 'updated', id: full.id } : { status: 'error', error: 'storage_full' };
    }
};

// ======================== NAVIGATION GUARD ========================
function preventBackNavigation() {
    history.pushState(null, '', window.location.href);
    window.addEventListener('popstate', () => {
        history.pushState(null, '', window.location.href);
    });
}

// ======================== FLASH TRIGGER ========================
function triggerFlash() {
    let overlay = document.getElementById('flash-overlay');
    if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'flash-overlay';
        overlay.className = 'flash-overlay';
        document.body.appendChild(overlay);
    }
    overlay.classList.remove('flash-active');
    void overlay.offsetWidth; // force reflow
    overlay.classList.add('flash-active');
    // Vibrate
    if (navigator.vibrate) navigator.vibrate(150);
    setTimeout(() => overlay.classList.remove('flash-active'), 500);
}

// ======================== EVENT BANNER & FOOTER STATUS ========================
function checkAndInjectEventBanner() {
    const statusEl = document.getElementById('footer-copyright-status');
    const modeStatus = Kiosk.mode === 'event' ? `EVENT (${Kiosk.eventName || 'EVENT MODE'})` : 'REDEEM';
    
    if (statusEl) {
        statusEl.textContent = `© PHOTO BOOTH • ${modeStatus}`;
    }
}

// ======================== REDEEM CODE SYSTEM ========================

const PRINT_PASS_CODE = /^(?=.*[0-9])(?=.*[A-Z])[0-9A-HJKMNP-TV-Z]{5}$/;

// ======================== PROMPTPAY CHECKOUT (Stripe) ========================
// The native bridge holds the device credential and calls the payment-order
// Edge Function; Stripe secrets never reach the browser. A paid order yields a
// normal 5-character pass code that is then claimed with claimPrintPass().
const DEMO_PASS_OFFERS = [
    { packageId: 'demo-receipt', quotaKind: '2', priceMinor: 1900, currency: 'THB', copies: 1 },
    { packageId: 'demo-receipt', quotaKind: '5', priceMinor: 3500, currency: 'THB', copies: 1 },
    { packageId: 'demo-receipt', quotaKind: 'unlimited', priceMinor: 9900, currency: 'THB', copies: 1 }
];

function paymentBridge(method) {
    const bridge = window.PhotoboothDevice;
    return bridge && typeof bridge[method] === 'function' ? bridge : null;
}

async function listPassOffers() {
    if (isLocalPrototypeDemo()) return { success: true, offers: DEMO_PASS_OFFERS };
    const bridge = paymentBridge('listPassOffers');
    if (!bridge) return { success: false, error: 'device_not_provisioned' };
    try {
        const result = await bridge.listPassOffers({ kioskId: Kiosk.kioskId, item: menuItem() });
        if (!result || result.error || !Array.isArray(result.offers)) {
            return { success: false, error: result?.error || 'network_error' };
        }
        return { success: true, offers: result.offers };
    } catch (e) {
        console.error('List offers failed:', e);
        return { success: false, error: 'network_error' };
    }
}

async function createPaymentOrder(offer) {
    if (isLocalPrototypeDemo()) {
        const order = { orderId: crypto.randomUUID(), amountMinor: offer.priceMinor, currency: offer.currency,
            expiresAt: new Date(Date.now() + 10 * 60000).toISOString(),
            qr: { data: 'DEMO-PROMPTPAY-NOT-A-REAL-PAYMENT' }, demoPaidAt: Date.now() + 6000 };
        sessionStorage.setItem('pb_demo_payment_order', JSON.stringify({ ...order, quotaKind: offer.quotaKind }));
        return { success: true, order };
    }
    const bridge = paymentBridge('createPaymentOrder');
    if (!bridge) return { success: false, error: 'device_not_provisioned' };
    try {
        const result = await bridge.createPaymentOrder({
            kioskId: Kiosk.kioskId, packageId: offer.packageId, quotaKind: offer.quotaKind });
        if (!result || result.error || !result.orderId || !result.qr) {
            return { success: false, error: result?.error || 'network_error' };
        }
        return { success: true, order: result };
    } catch (e) {
        console.error('Create payment order failed:', e);
        return { success: false, error: 'network_error' };
    }
}

// Resolves { status: 'pending'|'paid'|'expired'|'cancelled'|'failed'|'delivered', code? }.
async function getPaymentOrderStatus(orderId) {
    if (isLocalPrototypeDemo()) {
        let order = null;
        try { order = JSON.parse(sessionStorage.getItem('pb_demo_payment_order') || 'null'); } catch (_) {}
        if (!order || order.orderId !== orderId) return { success: false, error: 'order_not_found' };
        if (Date.now() < order.demoPaidAt) return { success: true, status: 'pending' };
        if (!order.demoCode) {
            const rows = demoLoadRedeemCodes();
            const code = demoCreateRedeemCode(new Set(rows.map(row => row.code)));
            rows.push({ id: crypto.randomUUID(), code, code_hint: `${code.slice(0, 1)}••••`,
                expires_at: new Date(Date.now() + 86400000).toISOString(), is_used: false,
                quota_kind: order.quotaKind === 'unlimited' ? 'unlimited' : 'limited',
                print_limit: order.quotaKind === 'unlimited' ? null : Number(order.quotaKind),
                used_prints: 0, reserved_prints: 0, printed_at: new Date().toISOString(),
                created_at: new Date().toISOString() });
            demoSaveRedeemCodes(rows);
            order.demoCode = code;
            sessionStorage.setItem('pb_demo_payment_order', JSON.stringify(order));
        }
        return { success: true, status: 'paid', code: order.demoCode };
    }
    const bridge = paymentBridge('getPaymentOrder');
    if (!bridge) return { success: false, error: 'device_not_provisioned' };
    try {
        const result = await bridge.getPaymentOrder({ kioskId: Kiosk.kioskId, orderId });
        if (!result || result.error || !result.status) {
            return { success: false, error: result?.error || 'network_error' };
        }
        return { success: true, status: result.status, code: result.code };
    } catch (e) {
        return { success: false, error: 'network_error' };
    }
}

async function cancelPaymentOrder(orderId) {
    if (!orderId) return;
    if (isLocalPrototypeDemo()) { sessionStorage.removeItem('pb_demo_payment_order'); return; }
    const bridge = paymentBridge('cancelPaymentOrder');
    if (!bridge) return;
    try { await bridge.cancelPaymentOrder({ kioskId: Kiosk.kioskId, orderId }); } catch (_) {}
}

function formatBaht(priceMinor) {
    const baht = priceMinor / 100;
    return '฿' + baht.toLocaleString('th-TH', { minimumFractionDigits: Number.isInteger(baht) ? 0 : 2 });
}

function printPassMessage(pass = Session.authorization) {
    if (!pass || !pass.passId) return '';
    if (pass.printLimit === 1) return 'โปสการ์ด 1 ใบ';
    return pass.quotaKind === 'unlimited'
        ? `Unlimited · ใช้ได้ถึง ${new Date(pass.validUntil).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' })}`
        : `พิมพ์ได้อีก ${pass.remaining} ครั้ง`;
}

async function claimPrintPass(rawCode) {
    const code = String(rawCode || '').trim().toUpperCase();
    if (!PRINT_PASS_CODE.test(code)) return { success: false, error: 'invalid_format' };
    const previous = Session.authorization;
    if (isLocalPrototypeDemo()) {
        const rows = demoLoadRedeemCodes();
        let row = rows.find(item => item.code === code);
        if (!row && code === 'K7M2X') {
            row = { id: crypto.randomUUID(), code, quota_kind: 'limited', print_limit: 5,
                used_prints: 0, reserved_prints: 0, expires_at: new Date(Date.now() + 30 * 86400000).toISOString() };
            rows.push(row);
        }
        if (!row) return { success: false, error: 'not_found' };
        if (row.expires_at && Date.parse(row.expires_at) <= Date.now()) return { success: false, error: 'expired' };
        if (row.quota_kind !== 'unlimited' && row.used_prints >= row.print_limit) {
            return { success: false, error: 'quota_exhausted' };
        }
        if (rows.some(item => item.id !== row.id && item.session_token && item.session_until > Date.now())) {
            return { success: false, error: 'kiosk_in_use' };
        }
        if (row.session_token && row.session_until > Date.now() && previous?.sessionToken !== row.session_token) {
            return { success: false, error: 'already_in_use' };
        }
        if (row.session_token && row.session_until <= Date.now() && row.pending_job?.status === 'reserved') {
            row.pending_job.status = 'cancelled';
            row.pending_job = null;
            row.reserved_prints = Math.max(0, (row.reserved_prints || 0) - 1);
        }
        row.session_token = previous?.sessionToken === row.session_token ? row.session_token : crypto.randomUUID();
        row.session_until = Date.now() + 5 * 60000;
        if (!row.activated_at) {
            row.activated_at = new Date().toISOString();
            if (row.quota_kind === 'unlimited') {
                const bangkokDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Bangkok',
                    year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
                row.valid_until = new Date(Date.parse(`${bangkokDate}T00:00:00+07:00`) + 86400000).toISOString();
            } else row.valid_until = new Date(Date.now() + 30 * 86400000).toISOString(); // 30 days from first use
        }
        if (Date.parse(row.valid_until) <= Date.now()) return { success: false, error: 'expired' };
        demoSaveRedeemCodes(rows);
        const pass = { passId: row.id, sessionToken: row.session_token, quotaKind: row.quota_kind,
            printLimit: row.print_limit ?? null, usedPrints: row.used_prints,
            remaining: row.quota_kind === 'unlimited' ? null : row.print_limit - row.used_prints - (row.reserved_prints || 0),
            copiesPerPrint: 1, validUntil: row.valid_until, demo: true };
        Session.authorization = pass;
        return { success: true, pass };
    }
    const bridge = window.PhotoboothDevice;
    if (!bridge || typeof bridge.claimPrintPass !== 'function') {
        return { success: false, error: 'device_not_provisioned' };
    }
    try {
        const result = await bridge.claimPrintPass({ code, kioskId: Kiosk.kioskId,
            previousToken: previous?.passId ? previous.sessionToken : null });
        if (!result || !result.passId || !result.sessionToken || result.error) {
            return { success: false, error: result?.error || (typeof result?.code === 'string' ? result.code.toLowerCase() : 'network_error') };
        }
        Session.authorization = result;
        return { success: true, pass: result };
    } catch (error) {
        console.error('Print pass claim failed:', error);
        return { success: false, error: 'network_error' };
    }
}

async function reservePrintPass(dataUrl, jobId) {
    const pass = Session.authorization;
    if (!pass?.passId) throw new Error('ยังไม่ได้ใช้รหัสแพ็กเกจ');
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(dataUrl));
    const assetSha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    if (isLocalPrototypeDemo()) {
        const rows = demoLoadRedeemCodes();
        const row = rows.find(item => item.id === pass.passId);
        if (!row || row.session_token !== pass.sessionToken || Date.parse(row.valid_until) <= Date.now()) {
            throw new Error('สิทธิ์หมดอายุหรือรอบใช้งานปิดแล้ว');
        }
        if (row.pending_job && row.pending_job.id !== jobId) throw new Error('มีงานพิมพ์ที่ยังไม่ทราบผล');
        if (row.pending_job && row.pending_job.assetSha256 !== assetSha256) throw new Error('งานพิมพ์เดิมไม่ตรงกับภาพ');
        if (!row.pending_job) {
            const previousJob = row.print_jobs?.[jobId];
            if (previousJob) {
                if (previousJob.assetSha256 !== assetSha256) throw new Error('งานพิมพ์เดิมไม่ตรงกับภาพ');
                return { jobId, copies: 2, status: previousJob.status };
            }
            if (row.quota_kind !== 'unlimited' && row.used_prints + (row.reserved_prints || 0) >= row.print_limit) {
                throw new Error('ใช้สิทธิ์พิมพ์ครบแล้ว');
            }
            row.pending_job = { id: jobId, assetSha256, status: 'reserved' };
            row.print_jobs = row.print_jobs || {};
            row.print_jobs[jobId] = row.pending_job;
            row.reserved_prints = (row.reserved_prints || 0) + 1;
        }
        demoSaveRedeemCodes(rows);
        return { jobId, copies: 2, status: row.pending_job.status };
    }
    const bridge = window.PhotoboothDevice;
    if (!bridge || typeof bridge.reservePrintPass !== 'function') throw new Error('ตู้นี้ยังไม่รองรับแพ็กเกจพิมพ์');
    const result = await bridge.reservePrintPass({ kioskId: Kiosk.kioskId, passId: pass.passId,
        sessionToken: pass.sessionToken, jobId, assetSha256 });
    if (!result || result.error || result.jobId !== jobId || result.status !== 'reserved') {
        throw new Error(result?.error || 'ไม่สามารถจองสิทธิ์พิมพ์ได้');
    }
    return result;
}

async function printAuthorizedPass({ dataUrl, paperMode, jobId, copies, slip = null }) {
    const pass = Session.authorization;
    if (isLocalPrototypeDemo()) {
        const rows = demoLoadRedeemCodes();
        const row = rows.find(item => item.id === pass?.passId);
        if (!row?.pending_job || row.pending_job.id !== jobId) throw new Error('ไม่พบงานพิมพ์ที่จองไว้');
        row.used_prints += 1;
        row.reserved_prints -= 1;
        row.pending_job.status = 'completed';
        row.pending_job = null;
        demoSaveRedeemCodes(rows);
        pass.usedPrints = row.used_prints;
        pass.remaining = row.quota_kind === 'unlimited' ? null : row.print_limit - row.used_prints;
        Session.authorization = pass;
        return { status: 'completed', copiesCompleted: copies, transport: 'demo' };
    }
    const bridge = window.PhotoboothPrinter;
    if (!bridge || typeof bridge.printAuthorizedPass !== 'function') {
        throw new Error('เครื่องพิมพ์ยังไม่ได้เชื่อมต่อกับระบบสิทธิ์');
    }
    // This native method must call redeem-pass start immediately before the physical
    // print, then report its trusted result. Never expose start/report to page JS.
    const printerName = (JSON.parse(localStorage.getItem('kiosk_printer_config') || '{}').systemPrinterName) || '';
    const result = await bridge.printAuthorizedPass({ kioskId: Kiosk.kioskId,
        passId: pass.passId, sessionToken: pass.sessionToken, jobId, dataUrl, paperMode, copies, printerName, ...(slip ? { slip } : {}) });
    if (result?.status === 'completed' && pass.quotaKind !== 'unlimited'
        && typeof result.remaining !== 'number') {
        throw new Error('ยังยืนยันยอดสิทธิ์หลังพิมพ์ไม่ได้ กรุณาเรียกพนักงาน');
    }
    if (result?.status === 'completed' && typeof result.remaining === 'number') {
        pass.remaining = result.remaining;
        pass.usedPrints = (pass.usedPrints || 0) + 1;
        Session.authorization = pass;
    }
    return result || { status: 'ambiguous' };
}

async function pausePrintPass() {
    const pass = Session.authorization;
    if (!pass?.passId) return true;
    if (isLocalPrototypeDemo()) {
        const rows = demoLoadRedeemCodes();
        const row = rows.find(item => item.id === pass.passId);
        if (row && row.session_token === pass.sessionToken) {
            if (row.pending_job?.status === 'reserved') {
                row.pending_job.status = 'cancelled';
                row.pending_job = null;
                row.reserved_prints -= 1;
            }
            row.session_token = null;
            row.session_until = null;
            demoSaveRedeemCodes(rows);
        }
        return true;
    }
    const bridge = window.PhotoboothDevice;
    if (!bridge || typeof bridge.pausePrintPass !== 'function') return false;
    const result = await bridge.pausePrintPass({ kioskId: Kiosk.kioskId,
        passId: pass.passId, sessionToken: pass.sessionToken });
    return result?.paused === true;
}

async function closePrintPassAndClearCustomer() {
    const authorization = Session.authorization;
    const paused = await pausePrintPass().catch(() => false);
    await SessionAsync.clear();
    // Keep only the opaque token if the network failed, so re-entering the same
    // code can recover its live lease. All customer photos are still erased.
    if (!paused && authorization?.passId) Session.authorization = authorization;
    return paused;
}

let lastPrintPassTouch = 0;
async function touchPrintPass() {
    const pass = Session.authorization;
    if (/\/(?:home|payment)\.html$/.test(window.location.pathname)) return;
    if (!pass?.passId || Date.now() - lastPrintPassTouch < 60000) return;
    lastPrintPassTouch = Date.now();
    if (isLocalPrototypeDemo()) {
        const rows = demoLoadRedeemCodes();
        const row = rows.find(item => item.id === pass.passId);
        if (row?.session_token === pass.sessionToken && Date.parse(row.valid_until) > Date.now()) {
            row.session_until = Date.now() + 5 * 60000;
            demoSaveRedeemCodes(rows);
        }
        return;
    }
    const bridge = window.PhotoboothDevice;
    if (bridge && typeof bridge.touchPrintPass === 'function') {
        await bridge.touchPrintPass({ kioskId: Kiosk.kioskId, passId: pass.passId,
            sessionToken: pass.sessionToken });
    }
}

// Call a Postgres RPC function through the REST API.
async function rpc(name, args = {}) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
            'apikey': SUPABASE_ANON_KEY,
            'Content-Type': 'application/json',
            'Prefer': 'return=representation'
        },
        body: JSON.stringify(args)
    });
    if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(`RPC ${name} failed: ${res.status} ${errText}`);
    }
    return res.json();
}

// Customer redemption is a single atomic operation exposed by the native
// device bridge. The bridge keeps its credential in Android Keystore and calls
// the redeem-claim Edge Function; the browser never receives that credential.
async function claimRedeemCode(code) {
    code = String(code || '').toUpperCase().trim();
    if (!/^[A-Z]{2}\d{4}$/.test(code)) {
        return { success: false, error: 'invalid_format' };
    }

    const params = new URLSearchParams(window.location.search);
    const isLocalDemo = PB_DEMO_BUILD && ['localhost', '127.0.0.1'].includes(window.location.hostname) && params.get('demo') === '1';
    if (isLocalDemo) {
        const demoCodes = demoLoadRedeemCodes();
        let matched = demoCodes.find(row => row.code === code);
        if (!matched && code === 'DE1010') {
            matched = {
                id: crypto.randomUUID(), code: 'DE1010', code_hint: 'DE••10',
                batch_id: 'demo-starter',
                expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
                is_used: false
            };
            demoCodes.push(matched);
        }
        if (!matched) return { success: false, error: 'not_found' };
        if (matched.is_used) return { success: false, error: 'already_used' };
        if (matched.expires_at && new Date(matched.expires_at).getTime() <= Date.now()) {
            return { success: false, error: 'expired' };
        }
        matched.is_used = true;
        matched.used_at = new Date().toISOString();
        demoSaveRedeemCodes(demoCodes);
        const demoClaim = {
            claimId: crypto.randomUUID(),
            codeHint: matched.code_hint,
            kioskId: 'demo-kiosk',
            packageId: 'demo-receipt',
            claimedAt: new Date().toISOString(),
            demo: true
        };
        Session.authorization = demoClaim;
        return { success: true, claim: demoClaim };
    }

    if (!window.PhotoboothDevice || typeof window.PhotoboothDevice.claimRedeem !== 'function') {
        return { success: false, error: 'device_not_provisioned' };
    }

    try {
        const result = await window.PhotoboothDevice.claimRedeem({
            code,
            kioskId: Kiosk.kioskId,
            packageId: Kiosk.packageId,
            configVersion: Number(localStorage.getItem('kiosk_config_version') || '1')
        });
        if (!result || !result.success) {
            return { success: false, error: (result && result.error) || 'network_error' };
        }
        const claim = {
            claimId: result.claimId,
            codeHint: result.codeHint,
            kioskId: result.kioskId,
            packageId: result.packageId,
            claimedAt: result.claimedAt
        };
        Session.authorization = claim;
        return { success: true, claim };
    } catch (e) {
        console.error('Atomic redeem claim failed:', e);
        return { success: false, error: 'network_error' };
    }
}

function demoLoadRedeemCodes() {
    if (!isLocalPrototypeDemo()) return [];
    try { return JSON.parse(sessionStorage.getItem('pb_demo_redeem_codes') || '[]'); }
    catch (e) { return []; }
}

function demoSaveRedeemCodes(codes) {
    if (isLocalPrototypeDemo()) sessionStorage.setItem('pb_demo_redeem_codes', JSON.stringify(codes));
}

function demoCreateRedeemCode(existing) {
    const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
    let code;
    do {
        const bytes = crypto.getRandomValues(new Uint8Array(5));
        code = Array.from(bytes, byte => alphabet[byte % alphabet.length]).join('');
    } while (existing.has(code) || !PRINT_PASS_CODE.test(code));
    return code;
}

function demoCreateLegacyRedeemCode(existing) {
    const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    let code;
    do {
        const bytes = crypto.getRandomValues(new Uint8Array(4));
        code = letters[bytes[0] % letters.length] + letters[bytes[1] % letters.length] +
            String(((bytes[2] << 8) | bytes[3]) % 10000).padStart(4, '0');
    } while (existing.has(code));
    return code;
}

async function generateRedeemCodes(count = 50, expiresDays = 30, quotaKind = '2') {
    count = Math.max(1, Math.min(500, Number(count) || 50));
    expiresDays = Math.max(1, Math.min(365, Number(expiresDays) || 30));
    if (!['1', '2', '5', 'unlimited'].includes(quotaKind)) return { success: false, error: 'invalid_quota_kind' };
    if (isLocalPrototypeDemo()) {
        const rows = demoLoadRedeemCodes();
        const existing = new Set(rows.map(row => row.code));
        const batchId = crypto.randomUUID();
        const expiresAt = new Date(Date.now() + expiresDays * 86400000).toISOString();
        const created = [];
        for (let i = 0; i < count; i++) {
            const code = demoCreateRedeemCode(existing);
            existing.add(code);
            const row = {
                id: crypto.randomUUID(), code, code_hint: `${code.slice(0, 1)}••••`,
                batch_id: batchId, expires_at: expiresAt, is_used: false,
                quota_kind: quotaKind === 'unlimited' ? 'unlimited' : 'limited',
                print_limit: quotaKind === 'unlimited' ? null : Number(quotaKind),
                used_prints: 0, reserved_prints: 0,
                printed_at: null, created_at: new Date().toISOString()
            };
            rows.push(row);
            created.push(row);
        }
        demoSaveRedeemCodes(rows);
        adminAuditLocal('demo_redeem.batch_generated', { batchId, count, expiresAt, quotaKind });
        return { success: true, codes: created.map(row => row.code), batchId, expiresAt, demo: true };
    }
    const bridge = window.PhotoboothDevice;
    if (!bridge || typeof bridge.generatePrintPasses !== 'function') {
        return { success: false, codes: [], batchId: null, error: 'device_not_provisioned' };
    }
    try {
        return await bridge.generatePrintPasses({
            kioskId: Kiosk.kioskId, packageId: Kiosk.packageId, count, expiresDays, quotaKind
        });
    } catch (e) {
        console.error('Generate codes error:', e);
        return { success: false, codes: [], batchId: null, error: 'device_unavailable' };
    }
}

async function fetchRedeemCodes() {
    if (isLocalPrototypeDemo()) {
        const now = Date.now();
        return demoLoadRedeemCodes().map(row => ({
            ...row,
            isExpired: (row.expires_at && new Date(row.expires_at).getTime() <= now)
                || (row.valid_until && new Date(row.valid_until).getTime() <= now) || false
        }));
    }
    const bridge = window.PhotoboothDevice;
    if (!bridge || typeof bridge.listPrintPasses !== 'function') return [];
    try {
        const result = await bridge.listPrintPasses({ kioskId: Kiosk.kioskId });
        const rows = result && Array.isArray(result.codes) ? result.codes : [];
        const now = Date.now();
        return rows.map(row => ({
            ...row,
            isExpired: [row.expiresAt, row.expires_at, row.validUntil, row.valid_until]
                .some(value => value && new Date(value).getTime() <= now) || !!row.isExpired
        }));
    } catch (e) {
        console.error('Fetch redeem codes error:', e);
        return [];
    }
}

let pendingDemoRedeemPrint = null;

async function printRedeemCodeBatch(count = 10) {
    count = Math.max(1, Math.min(100, Number(count) || 10));
    if (isLocalPrototypeDemo()) {
        const available = demoLoadRedeemCodes().filter(row =>
            !row.is_used && !row.printed_at
            && (row.quota_kind === 'unlimited' || row.used_prints < row.print_limit)
            && (!row.expires_at || new Date(row.expires_at).getTime() > Date.now())
            && (!row.valid_until || new Date(row.valid_until).getTime() > Date.now())
        ).sort((a, b) => (a.priority === 'replacement' ? -1 : 0) - (b.priority === 'replacement' ? -1 : 0)).slice(0, count);
        if (!available.length) return { status: 'empty', codes: [] };
        pendingDemoRedeemPrint = { jobId: crypto.randomUUID(), ids: available.map(row => row.id) };
        return { status: 'simulator', jobId: pendingDemoRedeemPrint.jobId, codes: available.map(row => row.code) };
    }
    const bridge = window.PhotoboothPrinter;
    if (!bridge || typeof bridge.printPrintPasses !== 'function') {
        return { status: 'unavailable', error: 'printer_bridge_missing', codes: [] };
    }
    return bridge.printPrintPasses({ kioskId: Kiosk.kioskId, count });
}

async function resolveRedeemCodePrint(jobId, printed) {
    if (isLocalPrototypeDemo()) {
        if (!pendingDemoRedeemPrint || pendingDemoRedeemPrint.jobId !== jobId) return false;
        if (printed) {
            const rows = demoLoadRedeemCodes();
            const ids = new Set(pendingDemoRedeemPrint.ids);
            rows.forEach(row => { if (ids.has(row.id)) row.printed_at = new Date().toISOString(); });
            demoSaveRedeemCodes(rows);
        }
        adminAuditLocal('demo_redeem.print_resolved', {
            jobId, printed: !!printed, count: pendingDemoRedeemPrint.ids.length
        });
        pendingDemoRedeemPrint = null;
        return true;
    }
    const bridge = window.PhotoboothPrinter;
    if (!bridge || typeof bridge.resolvePrintPassCodes !== 'function') return false;
    const result = await bridge.resolvePrintPassCodes({
        jobId,
        resolution: printed ? 'confirmed_printed' : 'confirmed_not_printed'
    });
    return !!(result && result.success);
}

async function issueReplacementEntitlement(originalCode, reason) {
    originalCode = String(originalCode || '').trim().toUpperCase();
    reason = String(reason || '').trim();
    if (!/^[A-Z]{2}\d{4}$/.test(originalCode)) {
        return { success: false, error: 'invalid_original_code' };
    }
    if (reason.length < 5 || reason.length > 500) {
        return { success: false, error: 'replacement_reason_required' };
    }
    if (isLocalPrototypeDemo()) {
        const rows = demoLoadRedeemCodes();
        const original = rows.find(row => row.code === originalCode);
        if (!original) return { success: false, error: 'original_code_not_found' };
        if (!original.is_used) return { success: false, error: 'replacement_not_allowed' };
        if (original.replaced_by) return { success: false, error: 'replacement_already_issued' };
        const existing = new Set(rows.map(row => row.code));
        const code = demoCreateLegacyRedeemCode(existing);
        const replacement = {
            id: crypto.randomUUID(),
            code,
            code_hint: `${code.slice(0, 2)}••${code.slice(4)}`,
            batch_id: crypto.randomUUID(),
            expires_at: new Date(Date.now() + 7 * 86400000).toISOString(),
            is_used: false,
            printed_at: null,
            replacement_for: original.id,
            priority: 'replacement',
            created_at: new Date().toISOString()
        };
        original.replaced_by = replacement.id;
        original.state = 'replaced';
        rows.push(replacement);
        demoSaveRedeemCodes(rows);
        adminAuditLocal('demo_replacement_entitlement_issued', {
            originalId: original.id,
            replacementId: replacement.id,
            reason
        });
        return {
            success: true,
            code,
            codeHint: replacement.code_hint,
            expiresAt: replacement.expires_at,
            replacementEntitlementId: replacement.id,
            demo: true
        };
    }
    const bridge = window.PhotoboothDevice;
    if (!bridge || typeof bridge.issueReplacement !== 'function') {
        return { success: false, error: 'device_not_provisioned' };
    }
    try {
        return await bridge.issueReplacement({
            kioskId: Kiosk.kioskId,
            originalCode,
            reason
        });
    } catch (e) {
        console.error('Replacement entitlement error:', e);
        return { success: false, error: 'device_unavailable' };
    }
}

// ======================== ADMIN AUTH (native/server verified PIN) ========================
// Production never persists a PIN, PIN hash, device credentials, or an admin
// capability. The localhost fallback below keeps its demo PIN in localStorage for
// testing only (sessionStorage lost it whenever the browser restarted).
let cachedAdminAuthUntil = 0;
let adminAuthError = '';
let adminLockedUntil = null;
let demoAdminPin = null;
let demoAdminFailedCount = 0;
let demoAdminLockedUntil = 0;

function isLocalAdminDemo() {
    if (!PB_DEMO_BUILD) return false;
    // A device bridge (native agent or the dev simulator) owns the real PIN.
    if (window.PhotoboothDevice && typeof window.PhotoboothDevice.adminVerifyPin === 'function') return false;
    const host = String(location.hostname || '').toLowerCase();
    return host === 'localhost' || host === '127.0.0.1';
}

if (isLocalAdminDemo()) {
    cachedAdminAuthUntil = Number(sessionStorage.getItem('pb_demo_admin_auth_until') || 0);
    demoAdminPin = localStorage.getItem('pb_demo_admin_pin') || sessionStorage.getItem('pb_demo_admin_pin') || '1234';
}

function setLocalAdminAuthUntil(value) {
    cachedAdminAuthUntil = Number(value) || 0;
    if (isLocalAdminDemo()) {
        if (cachedAdminAuthUntil > Date.now()) {
            sessionStorage.setItem('pb_demo_admin_auth_until', String(cachedAdminAuthUntil));
        } else {
            sessionStorage.removeItem('pb_demo_admin_auth_until');
        }
    }
}

function getAdminPin() {
    // Retained for older admin call sites; raw PINs are never cached or exposed.
    return null;
}

function getAdminAuthError() {
    return adminAuthError;
}

function getAdminLockedUntil() {
    return adminLockedUntil;
}

// One wording for every PIN screen. Only `pin_incorrect` means the PIN itself was
// wrong: a lockout, an unreachable agent, or a rejected device credential used to
// read as "PIN ไม่ถูกต้อง" too, which looked like the saved PIN had been lost.
function adminPinErrorText(code, lockedUntil = adminLockedUntil) {
    const messages = {
        pin_format: 'PIN ต้องเป็นตัวเลข 4 หลัก',
        pin_mismatch: 'PIN ที่ยืนยันไม่ตรงกัน',
        pin_unchanged: 'PIN ใหม่ต้องไม่ซ้ำกับ PIN ปัจจุบัน',
        pin_incorrect: 'PIN ไม่ถูกต้อง',
        pin_locked: 'กรอก PIN ผิดหลายครั้ง ระบบล็อกชั่วคราว (PIN ที่ถูกก็เข้าไม่ได้จนกว่าจะหมดเวลา)',
        pin_setup_required: 'ต้องตั้ง PIN ก่อนเข้าใช้งาน',
        pin_not_configured: 'ตู้นี้ยังไม่ได้ตั้ง PIN',
        pin_already_configured: 'ตู้นี้ตั้ง PIN แล้ว',
        device_not_provisioned: 'ยังไม่ได้ provision อุปกรณ์ จึงตรวจ PIN จริงไม่ได้',
        device_unauthorized: 'ตู้นี้ยืนยันตัวตนกับเซิร์ฟเวอร์ไม่ผ่าน (credential ของตู้ถูกเปลี่ยนหรือยกเลิก)',
        kiosk_not_active: 'ตู้นี้ถูกปิดใช้งานในระบบ',
        device_unavailable: 'ติดต่อระบบยืนยันตัวตนของตู้ไม่ได้',
        network_error: 'ติดต่อเซิร์ฟเวอร์ไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองใหม่',
        bad_upstream_response: 'เซิร์ฟเวอร์ตอบกลับผิดปกติ ลองใหม่อีกครั้ง',
        admin_pin_failed: 'เซิร์ฟเวอร์ตรวจ PIN ไม่สำเร็จ ลองใหม่อีกครั้ง',
        pin_enroll_failed: 'ตั้ง PIN ไม่สำเร็จ',
        pin_change_failed: 'เปลี่ยน PIN ไม่สำเร็จ'
    };
    let text = messages[code] || `ไม่สามารถยืนยัน PIN ได้ (${code || 'unknown'})`;
    const lockTime = lockedUntil ? new Date(lockedUntil).getTime() : 0;
    if (code === 'pin_locked' && lockTime > Date.now()) {
        text += ` กรุณารอ ${Math.max(1, Math.ceil((lockTime - Date.now()) / 1000))} วินาที`;
    }
    return text;
}

function isAdminAuthed() {
    return cachedAdminAuthUntil > Date.now();
}

function adminPinIsValid(pin) {
    return /^\d{4}$/.test(String(pin || '').trim());
}

function adminAuditLocal(action, details = {}) {
    try {
        const entries = JSON.parse(localStorage.getItem('kiosk_audit_log') || '[]');
        entries.push({
            id: crypto.randomUUID ? crypto.randomUUID() : `audit-${Date.now()}`,
            action,
            actor: 'shared_admin',
            kioskId: Kiosk.kioskId,
            at: new Date().toISOString(),
            details
        });
        localStorage.setItem('kiosk_audit_log', JSON.stringify(entries.slice(-500)));
    } catch (e) {
        console.warn('Unable to append local admin audit', e);
    }
}

async function adminGetPinStatus() {
    adminAuthError = '';
    if (isLocalAdminDemo()) {
        return {
            configured: !!demoAdminPin,
            authenticated: isAdminAuthed(),
            lockedUntil: demoAdminLockedUntil || null,
            demo: true
        };
    }
    const bridge = window.PhotoboothDevice;
    if (!bridge || typeof bridge.adminPinStatus !== 'function') {
        adminAuthError = 'device_not_provisioned';
        return { configured: true, authenticated: false, lockedUntil: null };
    }
    try {
        const result = await bridge.adminPinStatus({ kioskId: Kiosk.kioskId });
        if (!result || result.error) {
            // A failed status call says nothing about the PIN. Showing the first-time
            // setup screen here invited a "new" PIN that the server never saved.
            adminAuthError = (result && result.error) || 'device_unavailable';
            return { configured: true, authenticated: false, lockedUntil: null };
        }
        adminLockedUntil = result.lockedUntil || null;
        if (result && result.authenticated && Number(result.expiresAt || 0) > Date.now()) {
            cachedAdminAuthUntil = Number(result.expiresAt);
        }
        return {
            configured: !!(result && result.configured),
            authenticated: isAdminAuthed(),
            lockedUntil: result && result.lockedUntil ? result.lockedUntil : null,
            mustChange: !!(result && result.mustChange)
        };
    } catch (e) {
        console.error('Admin PIN status error:', e);
        adminAuthError = 'device_unavailable';
        return { configured: true, authenticated: false, lockedUntil: null };
    }
}

async function adminEnrollPin(pin, confirmation) {
    adminAuthError = '';
    pin = String(pin || '').trim();
    confirmation = String(confirmation || '').trim();
    if (!adminPinIsValid(pin)) {
        adminAuthError = 'pin_format';
        return false;
    }
    if (pin !== confirmation) {
        adminAuthError = 'pin_mismatch';
        return false;
    }
    if (isLocalAdminDemo()) {
        if (demoAdminPin) {
            adminAuthError = 'pin_already_configured';
            return false;
        }
        demoAdminPin = pin;
        localStorage.setItem('pb_demo_admin_pin', demoAdminPin);
        setLocalAdminAuthUntil(Date.now() + (15 * 60 * 1000));
        adminAuditLocal('demo_admin_pin_enrolled');
        return true;
    }
    const bridge = window.PhotoboothDevice;
    if (!bridge || typeof bridge.adminEnrollPin !== 'function') {
        adminAuthError = 'device_not_provisioned';
        return false;
    }
    try {
        const result = await bridge.adminEnrollPin({ kioskId: Kiosk.kioskId, pin });
        if (result && result.success) {
            cachedAdminAuthUntil = Number(result.expiresAt || (Date.now() + (15 * 60 * 1000)));
            return true;
        }
        adminAuthError = (result && result.error) || 'pin_enroll_failed';
    } catch (e) {
        console.error('Admin PIN enrollment error:', e);
        adminAuthError = 'device_unavailable';
    }
    return false;
}

async function adminVerifyPin(pin) {
    adminAuthError = '';
    adminLockedUntil = null;
    pin = String(pin || '').trim();
    if (!adminPinIsValid(pin)) {
        adminAuthError = 'pin_format';
        return false;
    }
    if (isLocalAdminDemo()) {
        if (!demoAdminPin) {
            adminAuthError = 'pin_setup_required';
            return false;
        }
        if (demoAdminLockedUntil > Date.now()) {
            adminAuthError = 'pin_locked';
            adminLockedUntil = demoAdminLockedUntil;
            return false;
        }
        if (pin === demoAdminPin) {
            demoAdminFailedCount = 0;
            demoAdminLockedUntil = 0;
            setLocalAdminAuthUntil(Date.now() + (15 * 60 * 1000));
            adminAuditLocal('demo_admin_login_succeeded');
            return true;
        }
        demoAdminFailedCount += 1;
        if (demoAdminFailedCount >= 5) {
            const exponent = Math.min(8, demoAdminFailedCount - 5);
            demoAdminLockedUntil = Date.now() + Math.min(15 * 60 * 1000, 5000 * (2 ** exponent));
        }
        adminAuditLocal('demo_admin_login_failed', {
            failedCount: demoAdminFailedCount,
            lockedUntil: demoAdminLockedUntil || null
        });
        adminLockedUntil = demoAdminLockedUntil || null;
        adminAuthError = demoAdminLockedUntil > Date.now() ? 'pin_locked' : 'pin_incorrect';
        return false;
    }
    const bridge = window.PhotoboothDevice;
    if (!bridge || typeof bridge.adminVerifyPin !== 'function') {
        adminAuthError = 'device_not_provisioned';
        return false;
    }
    try {
        const result = await bridge.adminVerifyPin({ kioskId: Kiosk.kioskId, pin });
        if (result && result.valid) {
            cachedAdminAuthUntil = Number(result.expiresAt || (Date.now() + (15 * 60 * 1000)));
            return true;
        }
        adminAuthError = (result && result.error) || 'pin_incorrect';
        adminLockedUntil = (result && result.lockedUntil) || null;
    } catch (e) {
        console.error('Admin PIN verify error:', e);
        adminAuthError = 'device_unavailable';
    }
    return false;
}

async function adminChangePin(currentPin, nextPin, confirmation) {
    adminAuthError = '';
    currentPin = String(currentPin || '').trim();
    nextPin = String(nextPin || '').trim();
    confirmation = String(confirmation || '').trim();
    if (!adminPinIsValid(currentPin) || !adminPinIsValid(nextPin)) {
        adminAuthError = 'pin_format';
        return false;
    }
    if (nextPin !== confirmation) {
        adminAuthError = 'pin_mismatch';
        return false;
    }
    if (currentPin === nextPin) {
        adminAuthError = 'pin_unchanged';
        return false;
    }
    if (isLocalAdminDemo()) {
        if (!(await adminVerifyPin(currentPin))) return false;
        demoAdminPin = nextPin;
        localStorage.setItem('pb_demo_admin_pin', demoAdminPin);
        demoAdminFailedCount = 0;
        demoAdminLockedUntil = 0;
        setLocalAdminAuthUntil(0);
        adminAuditLocal('demo_admin_pin_changed');
        return true;
    }
    const bridge = window.PhotoboothDevice;
    if (!bridge || typeof bridge.adminChangePin !== 'function') {
        adminAuthError = 'device_not_provisioned';
        return false;
    }
    try {
        const result = await bridge.adminChangePin({
            kioskId: Kiosk.kioskId,
            currentPin,
            nextPin
        });
        if (result && result.success) {
            cachedAdminAuthUntil = 0;
            return true;
        }
        adminAuthError = (result && result.error) || 'pin_change_failed';
    } catch (e) {
        console.error('Admin PIN change error:', e);
        adminAuthError = 'device_unavailable';
    }
    return false;
}

function adminLogout() {
    setLocalAdminAuthUntil(0);
    try {
        if (window.PhotoboothDevice && typeof window.PhotoboothDevice.adminLogout === 'function') {
            window.PhotoboothDevice.adminLogout({ kioskId: Kiosk.kioskId });
        }
    } catch (e) {}
}

// ======================== FILTER SYSTEM ========================

// Live camera lenses on the capture page (shaders in lens-fx.js).
const LENS_PRESETS = [
    { id: 'normal',    icon: 'photo_camera',   th: 'ปกติ',        en: 'Normal' },
    { id: 'fisheye',   icon: 'panorama_fish_eye', th: 'ฟิชอาย',   en: 'Fisheye' },
    { id: 'wide',      icon: 'panorama_wide_angle', th: 'ไวด์',   en: 'Wide' },
    { id: 'bulge',     icon: 'zoom_in',        th: 'หน้าป่อง',    en: 'Bulge' },
    { id: 'pinch',     icon: 'zoom_out',       th: 'หน้าเรียว',   en: 'Pinch' },
    { id: 'mirror',    icon: 'flip',           th: 'กระจกคู่',    en: 'Mirror' },
    { id: 'kaleido',   icon: 'filter_vintage', th: 'คาไลโดสโคป', en: 'Kaleidoscope' },
    { id: 'film',      icon: 'movie',          th: 'ฟิล์ม',       en: 'Film' },
    { id: 'tiltshift', icon: 'blur_linear',    th: 'ของจิ๋ว',     en: 'Miniature' },
    { id: 'glitch',    icon: 'tv_off',         th: 'กลิทช์',      en: 'Glitch' },
    { id: 'halftone',  icon: 'grain',          th: 'การ์ตูนจุด',  en: 'Halftone' },
    { id: 'pixel',     icon: 'apps',           th: 'พิกเซล',      en: 'Pixel' }
];

const FILTER_PRESETS = {
    original:  { name: { th: 'ต้นฉบับ',    en: 'Original' },  css: 'none' },
    bw:        { name: { th: 'ขาวดำ',      en: 'B&W' },       css: 'grayscale(100%)' },
    vintage:   { name: { th: 'วินเทจ',     en: 'Vintage' },   css: 'sepia(55%) contrast(108%) brightness(96%)' },
    bright:    { name: { th: 'สดใส',       en: 'Bright' },    css: 'brightness(115%) saturate(125%)' },
    soft:      { name: { th: 'นุ่มนวล',   en: 'Soft' },      css: 'brightness(108%) contrast(88%) saturate(85%)' },
    dramatic:  { name: { th: 'ดราม่า',    en: 'Dramatic' },  css: 'contrast(135%) saturate(130%) brightness(88%)' },
    // Pixel looks (film-looks.js); css is only the fallback if that script is missing.
    kyoto:     { name: { th: 'เกียวโต',    en: 'Kyoto' },     film: 'kyoto',    css: 'contrast(86%) saturate(84%)' },
    tokyo:     { name: { th: 'โตเกียว',    en: 'Tokyo' },     film: 'tokyo',    css: 'contrast(108%) saturate(80%) brightness(95%)' },
    hokkaido:  { name: { th: 'ฮอกไกโด',   en: 'Hokkaido' },  film: 'hokkaido', css: 'brightness(112%) contrast(80%) saturate(72%)' },
    instant:   { name: { th: 'อินสแตนท์',  en: 'Instant' },   film: 'instant',  css: 'sepia(15%) contrast(84%) brightness(105%)' },
    instantvintage: { name: { th: 'อินสแตนท์เก่า', en: 'Old Instant' }, film: 'instantvintage', css: 'sepia(35%) contrast(80%) saturate(70%)' },
    dreamy:    { name: { th: 'ฟุ้งละมุน',  en: 'Dreamy' },    film: 'dreamy',   css: 'brightness(106%) contrast(90%)' }
};

// Apply a CSS filter to an array of photo DataURLs via canvas (for processing)
async function applyPhotosFilter(photos, filterName) {
    const preset = FILTER_PRESETS[filterName];
    if (!preset || preset.css === 'none') return photos;

    return Promise.all(photos.map(src => new Promise(resolve => {
        const img = new Image();
        img.onload = () => {
            const c = document.createElement('canvas');
            c.width = img.width;
            c.height = img.height;
            const ctx = c.getContext('2d');
            // Safari/iPad ignores ctx.filter: apply the same filter to the pixels instead (css-filter.js).
            const film = preset.film && globalThis.FilmLooks;
            const byHand = !film && globalThis.CssCanvasFilter && !CssCanvasFilter.nativeSupported();
            if (!film && !byHand) ctx.filter = preset.css;
            ctx.drawImage(img, 0, 0);
            if (film || byHand) {
                const pixels = ctx.getImageData(0, 0, c.width, c.height);
                if (film) FilmLooks.apply(pixels.data, c.width, c.height, preset.film);
                else CssCanvasFilter.apply(pixels.data, preset.css);
                ctx.putImageData(pixels, 0, 0);
            }
            resolve(c.toDataURL('image/jpeg', 0.92));
        };
        img.onerror = () => resolve(src);
        img.src = src;
    })));
}

// ======================== LAYOUT SIZES (SUPABASE) ========================
async function fetchLayoutSizes() {
    try {
        const res = await fetch(`${SUPABASE_URL}/rest/v1/layout_sizes`, {
            headers: { 'Authorization': `Bearer ${SUPABASE_ANON_KEY}`, 'apikey': SUPABASE_ANON_KEY }
        });
        if(res.ok) return await res.json();
    } catch(e) { console.error('Fetch layout sizes error:', e); }
    return [];
}

async function updateLayoutSizes(updatesArray) {
    try {
        const res = await fetch(`${SUPABASE_URL}/rest/v1/layout_sizes`, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
                'apikey': SUPABASE_ANON_KEY,
                'Content-Type': 'application/json',
                'Prefer': 'resolution=merge-duplicates,return=minimal'
            },
            body: JSON.stringify(updatesArray)
        });
        return res.ok;
    } catch(e) { console.error('Update layout sizes error:', e); return false; }
}

// ======================== PRESET THEMES BRANDING (SUPABASE DATABASE) ========================
const PRESET_THEME_IDS = ['light', 'dark', 'mint', 'blue', 'exhibition'];

async function savePresetBrandingToDB(themeName, brandingData) {
    localStorage.setItem('kiosk_branding_' + themeName, JSON.stringify(brandingData));
    try {
        const recordName = 'preset_branding_' + themeName;
        const checkRes = await fetch(`${SUPABASE_URL}/rest/v1/custom_themes?name=eq.${recordName}`, {
            headers: { 'Authorization': `Bearer ${SUPABASE_ANON_KEY}`, 'apikey': SUPABASE_ANON_KEY }
        });
        const existing = checkRes.ok ? await checkRes.json() : [];

        const payload = {
            name: recordName,
            theme_type: 'preset_branding',
            header_text: JSON.stringify(brandingData)
        };

        if (existing.length > 0) {
            await fetch(`${SUPABASE_URL}/rest/v1/custom_themes?name=eq.${recordName}`, {
                method: 'PATCH',
                headers: {
                    'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
                    'apikey': SUPABASE_ANON_KEY,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(payload)
            });
        } else {
            await fetch(`${SUPABASE_URL}/rest/v1/custom_themes`, {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
                    'apikey': SUPABASE_ANON_KEY,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(payload)
            });
        }
        return true;
    } catch(e) {
        console.error('Save preset branding to DB error:', e);
        return false;
    }
}

async function syncPresetBrandingFromDB() {
    try {
        const res = await fetch(`${SUPABASE_URL}/rest/v1/custom_themes?theme_type=eq.preset_branding`, {
            headers: { 'Authorization': `Bearer ${SUPABASE_ANON_KEY}`, 'apikey': SUPABASE_ANON_KEY }
        });
        if (res.ok) {
            const list = await res.json();
            list.forEach(item => {
                if (item.name && item.name.startsWith('preset_branding_') && item.header_text) {
                    const themeName = item.name.replace('preset_branding_', '');
                    try {
                        const brandingData = JSON.parse(item.header_text);
                        localStorage.setItem('kiosk_branding_' + themeName, JSON.stringify(brandingData));
                    } catch(err) {}
                }
            });
        }
    } catch(e) {
        console.error('Sync preset branding error:', e);
    }
}

// Trigger initial sync from DB
syncPresetBrandingFromDB();

// ======================== CUSTOM THEMES (LOCAL STORAGE PER MACHINE) ========================
function getLocalCustomThemes() {
    try {
        const raw = localStorage.getItem('kiosk_local_custom_themes');
        return raw ? JSON.parse(raw) : [];
    } catch(e) { return []; }
}

function saveLocalCustomThemes(themes) {
    localStorage.setItem('kiosk_local_custom_themes', JSON.stringify(themes));
}

// This kiosk's own legacy themes plus the official library (writes only ever touch the kiosk's own list).
function allCustomThemes(includeHidden) {
    const officialIds = OfficialThemes.ids('customThemes');
    const hidden = includeHidden ? new Set() : OfficialThemes.hidden();
    const own = getLocalCustomThemes().filter(t => t && !officialIds.has(t.id));
    const official = OfficialThemes.list('customThemes')
        .filter(t => !hidden.has(t.id))
        .map(t => Object.assign({}, t, { official: true }));
    return own.concat(official);
}

async function fetchCustomThemes() {
    return allCustomThemes(false);
}

async function fetchCustomThemeById(id) {
    return allCustomThemes(true).find(t => t.id === id) || null;
}

async function insertCustomTheme(themeObj) {
    const list = getLocalCustomThemes();
    themeObj.id = 'custom_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6);
    themeObj.created_at = new Date().toISOString();
    list.unshift(themeObj);
    saveLocalCustomThemes(list);
    return true;
}

async function removeCustomTheme(id) {
    let list = getLocalCustomThemes();
    list = list.filter(t => t.id !== id);
    saveLocalCustomThemes(list);
    return true;
}

// ======================== INIT ========================
document.addEventListener('DOMContentLoaded', () => {
    preventBackNavigation();
    applyLanguage();
    checkAndInjectEventBanner();
    syncPresetBrandingFromDB();
});

// ======================== KEEP THE BOOTH AWAKE ========================
// Windows' power plan turns the screen off (then sleeps) after a few idle minutes, which leaves the
// booth dark between customers. A screen wake lock keeps the display on and stops idle sleep while
// a kiosk page is showing. The browser drops the lock when the page is hidden, so it is taken again.
(function keepAwake() {
    if (typeof navigator === 'undefined' || !navigator.wakeLock) return;
    let lock = null;
    async function take() {
        if (lock || document.visibilityState !== 'visible') return;
        try {
            lock = await navigator.wakeLock.request('screen');
            lock.addEventListener('release', () => { lock = null; });
        } catch (_) { lock = null; /* e.g. battery saver; try again on the next tap */ }
    }
    take();
    document.addEventListener('visibilitychange', take);
    document.addEventListener('pointerdown', take, { passive: true });
    setInterval(take, 60000);
})();
