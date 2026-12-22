/* ──────────────────────────────────────────────────────────────────
   BLIP CREATOR - NUI controller
   ────────────────────────────────────────────────────────────────── */

const RES = (typeof GetParentResourceName !== 'undefined') ? GetParentResourceName() : 'blip_creator';
const DEV = (typeof GetParentResourceName === 'undefined'); // true when opened directly in a browser

// ── State ───────────────────────────────────────────────────────────
let state = {
    isAdmin: false,
    blips: {},                       // id -> data
    editingId: null,
    form: { label: '', sprite: 1, color: 0, scale: 0.8, shortRange: false, x: 0, y: 0, z: 0 },
    catFilter: 'All',
    hidden: {},                      // id -> hidden city blip rule
    cityList: [],                    // last scan of the map
    cityView: 'map',                 // 'map' | 'hidden'
};

// ── DOM ─────────────────────────────────────────────────────────────
const $ = (s) => document.querySelector(s);
const app = $('#app');
const els = {
    title: $('#title'), subtitle: $('#subtitle'), adminBadge: $('#adminBadge'),
    label: $('#f-label'), x: $('#f-x'), y: $('#f-y'), z: $('#f-z'),
    scale: $('#f-scale'), scaleVal: $('#scaleVal'), short: $('#f-short'),
    color: $('#f-color'), colorVal: $('#colorVal'), palette: $('#colorPalette'),
    spriteSearch: $('#spriteSearch'), spriteGrid: $('#spriteGrid'), catChips: $('#catChips'),
    selSpriteId: $('#selSpriteId'), selSpriteThumb: $('#selectedSpriteBox .sprite-thumb'),
    saveBtn: $('#saveBtn'), cancelEdit: $('#cancelEdit'),
    blipList: $('#blipList'), emptyState: $('#emptyState'),
    manageCount: $('#manageCount'), manageSearch: $('#manageSearch'),
    citySearch: $('#citySearch'), cityList: $('#cityList'), cityEmpty: $('#cityEmpty'), cityEmptyText: $('#cityEmptyText'),
};

// Toast element
const toast = document.createElement('div');
toast.id = 'toast';
document.body.appendChild(toast);
let toastTimer;
function showToast(msg, kind) {
    toast.textContent = msg;
    toast.className = 'show ' + (kind || '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.className = ''; }, 3200);
}

// ── NUI fetch helper ────────────────────────────────────────────────
async function post(name, data) {
    if (DEV) return mockPost(name, data);
    try {
        const res = await fetch(`https://${RES}/${name}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json; charset=UTF-8' },
            body: JSON.stringify(data || {}),
        });
        return await res.json().catch(() => ({}));
    } catch (e) { return {}; }
}

// ── Sprite thumbnail ────────────────────────────────────────────────
// Each blip icon is bundled at html/blips/<id>.png (real GTA icons, offline).
// We load it as an <img>; if a particular id has no image we fall back to the number.
function applyThumb(el) {
    const id = parseInt(el.dataset.id, 10);
    el.innerHTML = '';
    el.classList.remove('has-img');
    if (id > 0) {
        const img = document.createElement('img');
        img.className = 'thumb-img';
        img.loading = 'lazy';
        img.alt = '#' + id;
        img.onload = () => el.classList.add('has-img');
        img.onerror = () => { img.remove(); el.textContent = id; };
        img.src = 'blips/' + id + '.png';
        el.appendChild(img);
    } else {
        el.textContent = id;
    }
}

// ── Build palette ───────────────────────────────────────────────────
function buildPalette() {
    els.palette.innerHTML = '';
    BLIP_COLORS.forEach(c => {
        const sw = document.createElement('div');
        sw.className = 'swatch';
        sw.style.background = c.hex;
        sw.title = `${c.name} (#${c.id})`;
        sw.dataset.id = c.id;
        sw.onclick = () => setColor(c.id);
        els.palette.appendChild(sw);
    });
    markActiveColor();
}
function markActiveColor() {
    document.querySelectorAll('.swatch').forEach(s =>
        s.classList.toggle('swatch--active', parseInt(s.dataset.id, 10) === state.form.color));
}
function setColor(id) {
    state.form.color = id;
    els.color.value = id;
    els.colorVal.textContent = '#' + id;
    markActiveColor();
    livePreview();
}

// ── Build category chips ────────────────────────────────────────────
function buildCats() {
    const cats = ['All', ...Array.from(new Set(BLIP_DATA.map(b => b.cat)))];
    els.catChips.innerHTML = '';
    cats.forEach(cat => {
        const c = document.createElement('div');
        c.className = 'chip' + (cat === state.catFilter ? ' chip--active' : '');
        c.textContent = cat;
        c.onclick = () => { state.catFilter = cat; buildCats(); renderSprites(); };
        els.catChips.appendChild(c);
    });
}

// ── Render sprite grid ──────────────────────────────────────────────
function renderSprites() {
    const q = els.spriteSearch.value.trim().toLowerCase();
    const frag = document.createDocumentFragment();
    let count = 0;
    for (const b of BLIP_DATA) {
        if (state.catFilter !== 'All' && b.cat !== state.catFilter) continue;
        if (q && !(b.name.toLowerCase().includes(q) || String(b.id) === q)) continue;
        const card = document.createElement('div');
        card.className = 'sprite-card' + (b.id === state.form.sprite ? ' sprite-card--active' : '');
        card.onclick = () => setSprite(b.id);
        const thumb = document.createElement('span');
        thumb.className = 'sprite-thumb'; thumb.dataset.id = b.id;
        applyThumb(thumb);
        const name = document.createElement('span'); name.className = 'name'; name.textContent = b.name;
        const sid = document.createElement('span'); sid.className = 'sid'; sid.textContent = '#' + b.id;
        card.append(thumb, name, sid);
        frag.appendChild(card);
        if (++count > 300) break; // keep DOM light; search narrows it
    }
    els.spriteGrid.innerHTML = '';
    els.spriteGrid.appendChild(frag);
}
function setSprite(id) {
    state.form.sprite = id;
    els.selSpriteId.textContent = id;
    els.selSpriteThumb.dataset.id = id;
    applyThumb(els.selSpriteThumb);
    document.querySelectorAll('.sprite-card').forEach(c => c.classList.remove('sprite-card--active'));
    renderSprites();
    livePreview();
}

// ── Live preview (debounced) ────────────────────────────────────────
let previewTimer;
function livePreview() {
    syncFormFromInputs();
    clearTimeout(previewTimer);
    previewTimer = setTimeout(() => {
        post('preview', formToBlip());
    }, 120);
}
function syncFormFromInputs() {
    state.form.label = els.label.value;
    state.form.scale = parseFloat(els.scale.value);
    state.form.shortRange = els.short.checked;
    state.form.x = parseFloat(els.x.value) || 0;
    state.form.y = parseFloat(els.y.value) || 0;
    state.form.z = parseFloat(els.z.value) || 0;
    const cid = parseInt(els.color.value, 10);
    if (!isNaN(cid)) { state.form.color = Math.max(0, Math.min(85, cid)); els.colorVal.textContent = '#' + state.form.color; markActiveColor(); }
}
function formToBlip() {
    const f = state.form;
    return { label: f.label || 'Blip', sprite: f.sprite, color: f.color, scale: f.scale,
             shortRange: f.shortRange, coords: { x: f.x, y: f.y, z: f.z } };
}

// ── Manage list ─────────────────────────────────────────────────────
function colorHex(id) { const c = BLIP_COLORS.find(c => c.id === id); return c ? c.hex : '#5b8cff'; }
function renderList() {
    const ids = Object.keys(state.blips);
    els.manageCount.textContent = ids.length;
    const q = els.manageSearch.value.trim().toLowerCase();
    els.blipList.innerHTML = '';
    let shown = 0;
    ids.sort((a, b) => Number(a) - Number(b)).forEach(id => {
        const d = state.blips[id];
        if (q && !d.label.toLowerCase().includes(q) && String(d.sprite) !== q) return;
        shown++;
        const row = document.createElement('div'); row.className = 'blip-row';
        row.innerHTML = `
            <span class="dot" style="color:${colorHex(d.color)};background:${colorHex(d.color)}"></span>
            <div class="info">
                <div class="name"></div>
                <div class="meta">Sprite #${d.sprite} · Color #${d.color} · Scale ${(+d.scale).toFixed(2)} · ${d.coords.x.toFixed(1)}, ${d.coords.y.toFixed(1)}</div>
            </div>
            <div class="row-actions">
                <button class="mini-btn" data-act="tp">Teleport</button>
                <button class="mini-btn" data-act="edit">Edit</button>
                <button class="mini-btn mini-btn--danger" data-act="del">Delete</button>
            </div>`;
        row.querySelector('.name').textContent = d.label;
        row.querySelector('[data-act=tp]').onclick = () => post('teleport', { coords: d.coords });
        row.querySelector('[data-act=edit]').onclick = () => startEdit(id);
        row.querySelector('[data-act=del]').onclick = () => { post('delete', { id }); };
        els.blipList.appendChild(row);
    });
    els.emptyState.classList.toggle('show', shown === 0);
}

// ── City blips (hide blips made by GTA or other scripts) ───────────
const MATCH_RADIUS = 5.0;
function spriteName(id) {
    return (typeof BLIP_NAMES !== 'undefined' && BLIP_NAMES[id]) || ('Icon #' + id);
}
function colorName(id) { const c = BLIP_COLORS.find(c => c.id === id); return c ? c.name : ('Color #' + id); }
function isHiddenMatch(item) {
    return Object.values(state.hidden).some(h => h.sprite === item.sprite &&
        Math.hypot(h.coords.x - item.coords.x, h.coords.y - item.coords.y) <= MATCH_RADIUS);
}
function updateHiddenCounts() {
    const n = Object.keys(state.hidden).length;
    $('#hiddenCount').textContent = n;
    $('#cityHiddenCount').textContent = n;
}
async function loadCity() {
    els.cityEmptyText.textContent = 'Scanning the map…';
    els.cityEmpty.classList.add('show');
    els.cityList.innerHTML = '';
    const res = await post('scanCityBlips');
    state.cityList = (res && Array.isArray(res.list)) ? res.list : [];
    renderCity();
}
function cityRow(d, opts) {
    const row = document.createElement('div'); row.className = 'blip-row';
    const thumb = document.createElement('span');
    thumb.className = 'sprite-thumb'; thumb.dataset.id = d.sprite; applyThumb(thumb);
    const info = document.createElement('div'); info.className = 'info';
    const name = document.createElement('div'); name.className = 'name'; name.textContent = spriteName(d.sprite);
    const meta = document.createElement('div'); meta.className = 'meta';
    const tag = document.createElement('span'); tag.className = 'color-tag'; tag.style.background = colorHex(d.color);
    const parts = [colorName(d.color), '#' + d.sprite];
    if (d.street) parts.push(d.street);
    if (typeof d.dist === 'number') parts.push(d.dist >= 1000 ? (d.dist / 1000).toFixed(1) + ' km' : d.dist + ' m');
    meta.append(tag, document.createTextNode(parts.join(' · ')));
    info.append(name, meta);
    const actions = document.createElement('div'); actions.className = 'row-actions';
    row.dataset.sprite = d.sprite; row.dataset.x = d.coords.x; row.dataset.y = d.coords.y;
    if (opts.hiddenId) row.dataset.hiddenId = opts.hiddenId;
    const btn = (label, cls, fn) => { const b = document.createElement('button'); b.className = 'mini-btn ' + (cls || ''); b.textContent = label; b.onclick = fn; actions.appendChild(b); };
    btn('Waypoint', '', () => post('setWaypoint', { coords: d.coords }));
    btn('Teleport', '', () => post('teleport', { coords: d.coords }));
    if (opts.hiddenId) btn('Show again', 'mini-btn--ok', () => post('unhideCity', { id: opts.hiddenId }));
    else btn('Hide', 'mini-btn--danger', () => post('hideCity', { sprite: d.sprite, color: d.color, coords: d.coords, street: d.street || '' }));
    row.append(thumb, info, actions);
    return row;
}
function renderCity() {
    const q = els.citySearch.value.trim().toLowerCase();
    const match = (d) => !q || spriteName(d.sprite).toLowerCase().includes(q) ||
        String(d.sprite) === q || (d.street || '').toLowerCase().includes(q);
    const onMap = state.cityList.filter(d => !isHiddenMatch(d));
    $('#cityMapCount').textContent = onMap.length;
    updateHiddenCounts();
    document.querySelectorAll('.seg__btn').forEach(b => b.classList.toggle('seg__btn--active', b.dataset.view === state.cityView));
    els.cityList.innerHTML = '';
    let shown = 0;
    if (state.cityView === 'hidden') {
        Object.keys(state.hidden).sort((a, b) => parseInt(a.slice(1), 10) - parseInt(b.slice(1), 10)).forEach(id => {
            const d = state.hidden[id];
            if (!match(d)) return;
            shown++; els.cityList.appendChild(cityRow(d, { hiddenId: id }));
        });
        els.cityEmptyText.textContent = q ? 'No hidden blips match your search.' : 'Nothing hidden yet. Hide blips from the "On the map" list.';
    } else {
        onMap.forEach(d => { if (match(d)) { shown++; els.cityList.appendChild(cityRow(d, {})); } });
        els.cityEmptyText.textContent = q ? 'No blips match your search.' : 'No other blips found on the map.';
    }
    els.cityEmpty.classList.toggle('show', shown === 0);
}

// ── Edit / Save ─────────────────────────────────────────────────────
function loadIntoForm(d) {
    els.label.value = d.label || '';
    els.x.value = d.coords.x.toFixed(2); els.y.value = d.coords.y.toFixed(2); els.z.value = d.coords.z.toFixed(2);
    els.scale.value = d.scale; els.scaleVal.textContent = (+d.scale).toFixed(2);
    els.short.checked = !!d.shortRange;
    state.form = { label: d.label, sprite: d.sprite, color: d.color, scale: +d.scale,
                   shortRange: !!d.shortRange, x: d.coords.x, y: d.coords.y, z: d.coords.z };
    setColor(d.color); setSprite(d.sprite);
}
function startEdit(id) {
    state.editingId = id;
    loadIntoForm(state.blips[id]);
    els.saveBtn.textContent = 'Save changes';
    els.cancelEdit.classList.remove('hidden');
    switchTab('create');
    livePreview();
}
function cancelEdit() {
    state.editingId = null;
    els.saveBtn.textContent = 'Create blip';
    els.cancelEdit.classList.add('hidden');
    post('clearPreview');
}
function save() {
    syncFormFromInputs();
    const blip = formToBlip();
    if (!blip.label.trim()) return showToast('Please enter a label.', 'error');
    if (!blip.coords.x && !blip.coords.y) return showToast('Set a location first.', 'error');
    if (state.editingId) {
        post('update', { id: state.editingId, blip });
        cancelEdit();
    } else {
        post('create', blip);
    }
}

// ── Tabs ────────────────────────────────────────────────────────────
function switchTab(name) {
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('tab--active', t.dataset.tab === name));
    document.querySelectorAll('.tabpane').forEach(p => p.classList.toggle('tabpane--active', p.id === 'tab-' + name));
    if (name === 'manage') renderList();
    if (name === 'city') loadCity();
}
function activeTab() { const t = document.querySelector('.tab--active'); return t ? t.dataset.tab : ''; }

// ── Open / Close ────────────────────────────────────────────────────
function openPanel(payload) {
    state.isAdmin = !!payload.isAdmin;
    state.blips = payload.blips || {};
    state.hidden = payload.hidden || {};
    state.cityView = 'map'; // always start on "On the map"
    updateHiddenCounts();
    if (payload.config) {
        els.title.textContent = payload.config.title || 'Blip Creator';
        els.subtitle.textContent = payload.config.subtitle || '';
        state.form.sprite = payload.config.defaultSprite || 1;
        state.form.color = payload.config.defaultColor || 0;
        state.form.scale = payload.config.defaultScale || 0.8;
    }
    if (payload.position) {
        els.x.value = payload.position.x.toFixed(2);
        els.y.value = payload.position.y.toFixed(2);
        els.z.value = payload.position.z.toFixed(2);
    }
    els.adminBadge.classList.toggle('hidden', !state.isAdmin);
    els.scale.value = state.form.scale; els.scaleVal.textContent = (+state.form.scale).toFixed(2);
    setColor(state.form.color); setSprite(state.form.sprite);
    renderList();
    app.classList.remove('hidden');
    els.label.focus();
}
function closePanel() {
    app.classList.add('hidden');
    cancelEdit();
    post('close');
}

// ── Inbound NUI messages ────────────────────────────────────────────
window.addEventListener('message', (e) => {
    const d = e.data || {};
    switch (d.action) {
        case 'open':     openPanel(d); break;
        case 'close':    app.classList.add('hidden'); break;
        case 'setBlips': state.blips = d.blips || {}; renderList(); break;
        case 'setHidden':
            state.hidden = d.hidden || {};
            updateHiddenCounts();
            // A blip shown again is back on the map: scan again so it is listed.
            if (activeTab() === 'city') loadCity();
            break;
        case 'setAdmin': state.isAdmin = !!d.isAdmin; els.adminBadge.classList.toggle('hidden', !state.isAdmin); break;
        case 'notify':   showToast(d.message, d.kind); break;
        case 'demo':     demo(d.op, d.data || {}); break;
    }
});

// ── Demo (test / video tools drive the menu like a person would) ────
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function flash(el) {
    if (!el) return;
    el.classList.remove('demo-flash'); void el.offsetWidth; el.classList.add('demo-flash');
    setTimeout(() => el.classList.remove('demo-flash'), 900);
}
async function typeInto(el, text, speed) {
    el.value = '';
    for (const ch of String(text)) {
        el.value += ch;
        el.dispatchEvent(new Event('input'));
        await sleep(speed);
    }
}
function findCityRow(sel) {
    return Array.from(els.cityList.querySelectorAll('.blip-row')).find((r) => sel.hiddenId
        ? r.dataset.hiddenId === sel.hiddenId
        : Number(r.dataset.sprite) === sel.sprite &&
          Math.hypot(Number(r.dataset.x) - sel.coords.x, Number(r.dataset.y) - sel.coords.y) <= MATCH_RADIUS);
}
async function clickCityRow(sel, cls) {
    for (let i = 0; i < 40; i++) { // the list may still be scanning
        const row = findCityRow(sel);
        if (row) {
            row.scrollIntoView({ block: 'center', behavior: 'smooth' });
            flash(row); await sleep(sel.wait || 700);
            const b = row.querySelector('.' + cls); flash(b); if (b) b.click();
            return;
        }
        await sleep(100);
    }
}
async function demo(op, d) {
    const speed = d.speed || 70;
    switch (op) {
        case 'tab':       flash(document.querySelector(`.tab[data-tab="${d.name}"]`)); switchTab(d.name); break;
        case 'right':     app.classList.toggle('demo-right', !!d.on); break;
        case 'label':     flash(els.label); await typeInto(els.label, d.text, speed); break;
        case 'useMe':     flash($('#useMe')); $('#useMe').click(); break;
        case 'spriteSearch': flash(els.spriteSearch); await typeInto(els.spriteSearch, d.text, speed); break;
        case 'sprite':    setSprite(d.id); flash(document.querySelector('.sprite-card--active')); break;
        case 'color':     setColor(d.id); flash(document.querySelector('.swatch--active')); break;
        case 'scale': {
            const from = parseFloat(els.scale.value), to = d.value;
            for (let i = 1; i <= 10; i++) { els.scale.value = from + (to - from) * i / 10; els.scale.oninput(); await sleep(40); }
            break;
        }
        case 'save':      flash(els.saveBtn); els.saveBtn.click(); break;
        case 'cityView':  { const b = document.querySelector(`.seg__btn[data-view="${d.view}"]`); flash(b); if (b) b.click(); break; }
        case 'citySearch': flash(els.citySearch); await typeInto(els.citySearch, d.text, speed); break;
        case 'hide':      await clickCityRow(d, 'mini-btn--danger'); break;
        case 'show':      await clickCityRow(d, 'mini-btn--ok'); break;
    }
}

// ── Wire events ─────────────────────────────────────────────────────
$('#closeBtn').onclick = closePanel;
els.saveBtn.onclick = save;
els.cancelEdit.onclick = cancelEdit;
document.querySelectorAll('.tab').forEach(t => t.onclick = () => switchTab(t.dataset.tab));
els.spriteSearch.oninput = renderSprites;
els.manageSearch.oninput = renderList;
els.citySearch.oninput = renderCity;
$('#cityRefresh').onclick = loadCity;
document.querySelectorAll('.seg__btn').forEach(b => b.onclick = () => { state.cityView = b.dataset.view; renderCity(); });
els.scale.oninput = () => { els.scaleVal.textContent = (+els.scale.value).toFixed(2); livePreview(); };
['input', 'change'].forEach(ev => {
    els.label.addEventListener(ev, livePreview);
    [els.x, els.y, els.z].forEach(i => i.addEventListener(ev, livePreview));
    els.short.addEventListener(ev, livePreview);
    els.color.addEventListener(ev, livePreview);
});
$('#useMe').onclick = async () => {
    const p = await post('getMyPosition');
    if (p) { els.x.value = p.x.toFixed(2); els.y.value = p.y.toFixed(2); els.z.value = p.z.toFixed(2); livePreview(); showToast('Position set.', 'success'); }
};
$('#useWp').onclick = async () => {
    const p = await post('getWaypoint');
    if (p && p.ok) { els.x.value = p.x.toFixed(2); els.y.value = p.y.toFixed(2); els.z.value = p.z.toFixed(2); livePreview(); showToast('Waypoint position set.', 'success'); }
    else showToast('No waypoint set on the map.', 'error');
};
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !app.classList.contains('hidden')) closePanel();
});

// ── Init ────────────────────────────────────────────────────────────
buildPalette();
buildCats();
renderSprites();

// ── DEV mock (browser preview only) ─────────────────────────────────
function mockPost(name, data) {
    if (name === 'getMyPosition') return Promise.resolve({ x: -1037.5, y: -2737.6, z: 20.1 });
    if (name === 'getWaypoint')   return Promise.resolve({ x: 250.3, y: -1370.2, z: 30.0, ok: true });
    if (name === 'create') {
        const id = String(Object.keys(state.blips).length + 1);
        state.blips[id] = data; renderList(); showToast('Blip created (preview).', 'success');
    }
    if (name === 'update') { state.blips[data.id] = data.blip; renderList(); showToast('Updated (preview).', 'success'); }
    if (name === 'delete') { delete state.blips[data.id]; renderList(); showToast('Deleted (preview).', 'success'); }
    if (name === 'scanCityBlips') return Promise.resolve({ list: [
        { sprite: 357, color: 3, coords: { x: 215.1, y: -810.2, z: 30.7 }, street: 'Strawberry Ave, Pillbox Hill', dist: 120 },
        { sprite: 52, color: 2, coords: { x: 25.7, y: -1347.3, z: 29.5 }, street: 'Innocence Blvd, Strawberry', dist: 640 },
        { sprite: 110, color: 1, coords: { x: 22.0, y: -1107.0, z: 29.8 }, street: 'Adam\'s Apple Blvd, Pillbox Hill', dist: 870 },
        { sprite: 61, color: 2, coords: { x: 298.6, y: -584.6, z: 43.3 }, street: 'Pillbox Hill', dist: 1450 },
        { sprite: 73, color: 0, coords: { x: 72.3, y: -1399.1, z: 29.4 }, street: 'Strawberry', dist: 2210 },
    ].filter(d => !isHiddenMatch(d)) });
    if (name === 'hideCity') {
        const id = 'h' + (Object.keys(state.hidden).length + 1) + Date.now() % 1000;
        state.hidden[id] = data; showToast('City blip hidden (preview).', 'success');
        window.postMessage({ action: 'setHidden', hidden: state.hidden }, '*');
    }
    if (name === 'unhideCity') {
        delete state.hidden[data.id]; showToast('Visible again (preview).', 'success');
        window.postMessage({ action: 'setHidden', hidden: state.hidden }, '*');
    }
    if (name === 'setWaypoint') showToast('Waypoint set (preview).', 'success');
    return Promise.resolve({});
}
if (DEV) {
    openPanel({
        isAdmin: true,
        position: { x: -1037.50, y: -2737.60, z: 20.10 },
        config: { title: 'BB Blip Creator', subtitle: 'by Baasha Bhai', defaultSprite: 108, defaultColor: 3, defaultScale: 0.8 },
        blips: {
            '1': { label: 'Pacific Bank', sprite: 108, color: 3, scale: 0.9, shortRange: true, coords: { x: 235.0, y: 216.0, z: 106.0 } },
            '2': { label: 'Sandy Hospital', sprite: 61, color: 1, scale: 0.8, shortRange: true, coords: { x: 1839.0, y: 3672.0, z: 34.0 } },
            '3': { label: 'Ammu-Nation', sprite: 110, color: 5, scale: 0.7, shortRange: true, coords: { x: 22.0, y: -1107.0, z: 29.0 } },
        },
    });
}
