'use strict';
/* ---------- storage: everything stays in this phone's IndexedDB ---------- */
const db = new Promise((ok, no) => {
  const r = indexedDB.open('fuel', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
const kv = async (mode, fn) => {
  const t = (await db).transaction('kv', mode), q = fn(t.objectStore('kv'));
  return new Promise((ok, no) => { t.oncomplete = () => ok(q && q.result); t.onerror = t.onabort = () => no(t.error); });
};
const load = k => kv('readonly', s => s.get(k));
let state = { open: null, tanks: [], backedUp: 0 };
// The state and any photo change are written together, so a fill-up can't be half saved.
const commit = (next, photo) => kv('readwrite', s => {
  const q = s.put(next, 'state');
  if (photo === null) s.delete('pumpPhoto'); else if (photo) s.put(photo, 'pumpPhoto');
  return q;
}).then(() => { state = next; });

/* ---------- small helpers ---------- */
const $ = s => document.querySelector(s), view = $('#view');
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const nf = (v, d = 2) => v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const nx = (v, d = 2) => v.toLocaleString('en-US', { maximumFractionDigits: d });
const when = t => new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
const localISO = t => new Date(t - new Date(t).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const num = s => { s = String(s).trim().replace(/[٫]/g, '.'); if (/^\d+,\d{1,2}$/.test(s)) s = s.replace(',', '.'); s = s.replace(/[,\s]/g, ''); return /^\d*\.?\d+$|^\d+\.$/.test(s) ? Number(s) : NaN; };
const avg = t => t.km / t.litres;
function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 3500); }

const SEG = { 0: 'abcdef', 1: 'bc', 2: 'abdeg', 3: 'abcdg', 4: 'bcfg', 5: 'acdfg', 6: 'acdefg', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg', '-': 'g' };
const PATH = { a: 'M3 0H37L30 7H10Z', b: 'M40 3V37L33 33V10Z', c: 'M40 43V77L33 70V47Z', d: 'M10 73H30L37 80H3Z', e: 'M0 43L7 47V70L0 77Z', f: 'M0 3L7 10V33L0 37Z', g: 'M4 40L9 36.5H31L36 40L31 43.5H9Z' };
function lcd(text) {
  let x = 0, out = '';
  for (const c of text) {
    if (c === '.') { out += `<rect class="on" x="${x - 8}" y="72" width="8" height="8"/>`; x += 6; continue; }
    out += `<g transform="translate(${x})">` + Object.keys(PATH).map(k => `<path class="${(SEG[c] || '').includes(k) ? 'on' : 'off'}" d="${PATH[k]}"/>`).join('') + '</g>'; x += 54;
  }
  return `<svg viewBox="-12 0 ${x} 80" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${esc(text)}"><g transform="skewX(-6)">${out}</g></svg>`;
}

/* ---------- photos ---------- */
function exifTime(buf) { // when a gallery photo was really taken
  const v = new DataView(buf); if (v.byteLength < 20 || v.getUint16(0) !== 0xFFD8) return null;
  try {
    for (let p = 2; p + 4 < v.byteLength;) {
      const m = v.getUint16(p), len = v.getUint16(p + 2);
      if (m === 0xFFE1 && v.getUint32(p + 4) === 0x45786966) {
        const b = p + 10, le = v.getUint16(b) === 0x4949, u16 = o => v.getUint16(b + o, le), u32 = o => v.getUint32(b + o, le);
        const find = (o, tag) => { for (let i = 0, n = u16(o); i < n; i++) if (u16(o + 2 + i * 12) === tag) return u32(o + 2 + i * 12 + 8); return null; };
        const ex = find(u32(4), 0x8769), at = ex && find(ex, 0x9003); if (!at) return null;
        const s = String.fromCharCode(...new Uint8Array(buf, b + at, 19)), g = s.match(/^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)$/);
        return g ? new Date(+g[1], g[2] - 1, +g[3], +g[4], +g[5], +g[6]).getTime() : null;
      }
      if ((m & 0xFF00) !== 0xFF00 || m === 0xFFDA) return null;
      p += 2 + len;
    }
  } catch (e) { /* no date inside */ }
  return null;
}
function drawTo(im, max) {
  const k = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas');
  c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
  const x = c.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; x.drawImage(im, 0, 0, c.width, c.height); return [c, x];
}
async function openPhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const im = new Image(); im.src = url; await im.decode();
    const [c, x] = drawTo(im, 1000), px = x.getImageData(0, 0, c.width, c.height);
    const [big] = drawTo(im, 1600), blob = await new Promise(r => big.toBlob(r, 'image/jpeg', 0.8));
    return { px: { data: px.data, width: px.width, height: px.height }, jpeg: await blob.arrayBuffer() };
  } finally { URL.revokeObjectURL(url); }
}
let worker, jobs = 0;
function read(kind, img) {
  return new Promise(done => {
    const id = ++jobs, end = r => { clearTimeout(t); done(r); }, t = setTimeout(() => { worker && worker.terminate(); worker = null; done(null); }, 12000);
    try {
      worker = worker || new Worker('worker.js');
      worker.onmessage = e => { if (e.data.id === id) end(e.data.result); };
      worker.onerror = () => { worker = null; end(null); };
      worker.postMessage({ id, kind, img }, [img.data.buffer]);
    } catch (e) { end(null); }
  });
}
let shotURL = null;
const dropShot = () => { if (shotURL) URL.revokeObjectURL(shotURL); shotURL = null; };
const show = html => { view.innerHTML = html; scrollTo(0, 0); };
const act = map => { for (const k in map) { const el = view.querySelector(`[data-a="${k}"]`); if (el) el.onclick = map[k]; } };
let pending = null;
const pick = (kind, source) => { pending = { kind, source }; const i = $(source === 'cam' ? '#cam' : '#gal'); i.value = ''; i.click(); };
for (const id of ['#cam', '#gal']) $(id).onchange = async e => {
  const file = e.target.files[0]; if (!file || !pending) return;
  const { kind, source } = pending; pending = null;
  show('<h1>Reading the numbers…</h1><p class="mute">This happens on your phone.</p>');
  let photo = null, found = null, taken = Date.now();
  if (source === 'gal') taken = exifTime(await file.slice(0, 262144).arrayBuffer()) || file.lastModified || taken;
  try { photo = await openPhoto(file); found = await read(kind, photo.px); } catch (err) { toast('That photo could not be opened. You can type the numbers.'); }
  (kind === 'pump' ? pumpForm : tripForm)({ photo: photo && photo.jpeg, found, taken: Math.min(taken, Date.now()) });
};

/* ---------- screens ---------- */
const field = (id, label, value, hint) => `<label class="f" for="${id}">${label}<input id="${id}" type="text" inputmode="decimal" autocomplete="off" value="${value ?? ''}" placeholder="${hint}"></label>`;
const dateField = (id, label, t) => `<label class="f" for="${id}">${label}<input id="${id}" type="datetime-local" value="${localISO(t)}"></label>`;
function shot(buf) {
  dropShot(); if (!buf) return '';
  shotURL = URL.createObjectURL(new Blob([buf], { type: 'image/jpeg' }));
  return `<div><div class="shot"><img src="${shotURL}" alt="Your photo"></div><button class="link" data-a="zoom">Zoom photo</button></div>`;
}
const zoom = e => { const b = view.querySelector('.shot').classList.toggle('big'); e.target.textContent = b ? 'Show whole photo' : 'Zoom photo'; };
const fail = m => { $('#err').textContent = m; return null; };
function values(ids) { // reads and checks the typed numbers
  const lim = { litres: [0.1, 200, 'litres'], price: [1, 1e6, 'price'], km: [1, 3000, 'KMs driven'] }, out = {};
  for (const k of ids) {
    const v = num($('#' + k).value), [lo, hi, name] = lim[k];
    if (!(v >= lo && v <= hi)) { $('#' + k).focus(); return fail(`Check the ${name}. It should be a number between ${nx(lo)} and ${nx(hi)}.`); }
    out[k] = v;
  }
  return out;
}
const dateOf = id => { const t = new Date($(id).value).getTime(); return t || null; };
const once = fn => async e => { const b = e.currentTarget; if (b.disabled) return; b.disabled = true; try { await fn(); } catch (x) { toast('Could not save. Please try again.'); } finally { b.disabled = false; } };

function home() {
  dropShot();
  const good = state.tanks.filter(t => !t.extra), km = good.reduce((s, t) => s + t.km, 0), l = good.reduce((s, t) => s + t.litres, 0), o = state.open;
  const last = state.tanks[0], cost = good.reduce((s, t) => s + t.price, 0);
  show(`<div class="lcd"><div class="top"><span>Overall average</span><span>KM/L</span></div>${lcd(l ? (km / l).toFixed(2) : '--.--')}</div>
  ${l ? `<p class="mute">${nx(km, 1)} km on ${nx(l)} L across ${good.length} ${good.length === 1 ? 'tank' : 'tanks'}. Fuel costs you ${nf(cost / km)} PKR per km.</p>` : ''}
  ${o ? `<section class="card stack"><h2>Current tank</h2>
    <dl><div><dt>Litres added</dt><dd>${nx(o.litres)} L</dd></div><div><dt>Price paid</dt><dd>${nx(o.price)} PKR</dd></div><div><dt>Filled</dt><dd>${when(o.filledAt)}</dd></div></dl>
    <label class="check"><input type="checkbox" id="extra" ${o.extra ? 'checked' : ''}>I added extra fuel to this tank</label>
    <button data-a="trip">Photograph trip KMs</button>
    <div class="two"><button class="sec" data-a="tripgal">From gallery</button><button class="sec" data-a="triptype">Type KMs</button></div>
    <div class="two"><button class="link" data-a="editopen">Edit fill-up</button><button class="link bad" data-a="drop">Delete fill-up</button></div></section>`
    : `<section class="stack">${last ? '' : '<h1>Start with your next fill-up</h1><p class="mute">Photograph the pump when it stops, then reset your trip meter to zero.</p>'}
    <button data-a="pump">Photograph the pump</button>
    <div class="two"><button class="sec" data-a="pumpgal">From gallery</button><button class="sec" data-a="pumptype">Type numbers</button></div></section>`}
  ${state.tanks.length ? `<h2>History</h2><section class="stack">${state.tanks.map(card).join('')}</section>` : ''}
  <section class="stack"><h2>Backup</h2><p class="mute">Your history is only on this phone. Removing the app from the Home Screen can erase it, so save a backup now and then.${state.backedUp ? ` Last backup: ${when(state.backedUp)}.` : ''}</p>
  <div class="two"><button class="sec" data-a="backup">Save backup</button><button class="sec" data-a="restore">Restore</button></div></section>`);
  act({
    pump: () => pick('pump', 'cam'), pumpgal: () => pick('pump', 'gal'), pumptype: () => pumpForm({ taken: Date.now() }),
    trip: () => pick('trip', 'cam'), tripgal: () => pick('trip', 'gal'), triptype: () => tripForm({ taken: Date.now() }),
    editopen: async () => pumpForm({ photo: await load('pumpPhoto'), taken: o.filledAt, edit: o }),
    drop: async () => { if (confirm('Delete this fill-up and its photo?')) { await commit({ ...state, open: null }, null); home(); } },
    backup, restore: () => { $('#restore').value = ''; $('#restore').click(); }
  });
  if (o) $('#extra').onchange = async e => { await commit({ ...state, open: { ...o, extra: e.target.checked } }); home(); toast(state.open.extra ? 'This tank won’t count in your overall average.' : 'This tank counts again.'); };
  view.querySelectorAll('.tank').forEach(b => b.onclick = () => editTank(b.dataset.id));
}
const card = t => `<button class="tank" data-id="${esc(t.id)}"><span class="avg"><span>${nf(avg(t))} KM/L</span><small>${t.extra ? 'Not counted' : when(t.drivenAt)}</small></span>
  <dl><div><dt>KMs driven</dt><dd>${nx(t.km, 1)} km<small>${when(t.drivenAt)}</small></dd></div>
  <div><dt>Litres added</dt><dd>${nx(t.litres)} L<small>${when(t.filledAt)}</small></dd></div>
  <div><dt>Price paid</dt><dd>${nx(t.price)} PKR<small>${when(t.filledAt)}</small></dd></div></dl></button>`;

function pumpForm({ photo, found, taken, edit }) {
  const v = edit || found || {};
  const note = edit || !photo ? '' : !found ? '<p class="note warn">I couldn’t read this one. Type the numbers from the photo.</p>'
    : found.checked ? `<p class="note good">Litres × rate (${nx(found.rate)}) matches the price. Give it a quick look.</p>` : '<p class="note warn">I’m not sure about these. Check them against the photo.</p>';
  show(`<h1>${edit ? 'Edit fill-up' : 'Check the fill-up'}</h1>${shot(photo)}${note}
  <div class="two">${field('litres', 'Litres added', v.litres, '')}${field('price', 'Price paid (PKR)', v.price, '')}</div>
  ${dateField('at', 'Filled on', taken)}<p id="err" class="err" role="alert"></p>
  <div class="stack"><button data-a="save">Save fill-up</button><button class="sec" data-a="back">Cancel</button></div>`);
  act({ zoom, back: home, save: once(async () => {
    const n = values(['litres', 'price']); if (!n) return;
    const at = dateOf('#at'); if (!at) return fail('Choose the date and time.');
    await commit({ ...state, open: { extra: false, ...edit, ...n, filledAt: at } }, edit ? undefined : photo || null);
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    home(); toast(edit ? 'Fill-up updated.' : 'Saved. Now reset your trip meter to zero.');
  }) });
}

function tripForm({ photo, found, taken }) {
  const f = found || {};
  const note = !photo ? '' : f.total ? `<p class="note warn">${nx(f.total, 0)} looks like the car’s total KMs. Switch the display to the trip reading, or type it here.</p>`
    : !f.km ? '<p class="note warn">I couldn’t read this one. Type the KMs from the photo.</p>'
    : f.guessedDecimal ? '<p class="note warn">I assumed the last digit is a decimal. Check it against the photo.</p>' : '<p class="note">Check this against the photo.</p>';
  show(`<h1>Check the KMs driven</h1>${shot(photo)}${note}
  ${field('km', 'KMs driven since you filled up', f.km, '')}
  ${dateField('at', 'Reading taken on', taken)}<p id="err" class="err" role="alert"></p>
  <div class="stack"><button data-a="save">Calculate average</button><button class="sec" data-a="back">Cancel</button></div>`);
  act({ zoom, back: home, save: once(async () => {
    const n = values(['km']); if (!n) return;
    const at = dateOf('#at'); if (!at) return fail('Choose the date and time.');
    if (at < state.open.filledAt) return fail(`This is earlier than the fill-up (${when(state.open.filledAt)}). Check the date.`);
    const a = n.km / state.open.litres;
    if ((a < 3 || a > 40) && !confirm(`That gives ${nf(a)} KM/L, which is unusual. Save it anyway?`)) return;
    const t = { id: String(Date.now()), ...state.open, ...n, drivenAt: at };
    await commit({ ...state, open: null, tanks: [t, ...state.tanks].sort((x, y) => y.drivenAt - x.drivenAt) }, null);
    result(t);
  }) });
}

function result(t) {
  dropShot();
  show(`<h1>Tank finished</h1><div class="lcd"><div class="top"><span>This tank</span><span>KM/L</span></div>${lcd(nf(avg(t)).replace(/,/g, ''))}</div>
  <p>${nx(t.km, 1)} km ÷ ${nx(t.litres)} L = ${nf(avg(t))} KM/L</p><p class="mute">${nf(t.price / t.km)} PKR per km. ${t.extra ? 'You added extra fuel, so this tank isn’t in your overall average. ' : ''}The app’s copies of both photos are deleted.</p>
  <button data-a="back">Done</button>`);
  act({ back: home });
}

function editTank(id) {
  const t = state.tanks.find(x => x.id === id); if (!t) return;
  show(`<h1>Edit tank</h1>${field('km', 'KMs driven', t.km, '')}<div class="two">${field('litres', 'Litres added', t.litres, '')}${field('price', 'Price paid (PKR)', t.price, '')}</div>
  ${dateField('fa', 'Filled on', t.filledAt)}${dateField('at', 'KMs read on', t.drivenAt)}
  <label class="check"><input type="checkbox" id="ex" ${t.extra ? 'checked' : ''}>I added extra fuel (don’t count this tank)</label><p id="err" class="err" role="alert"></p>
  <div class="stack"><button data-a="save">Save changes</button><button class="sec" data-a="back">Cancel</button><button class="link bad" data-a="del">Delete tank</button></div>`);
  act({ back: home, save: once(async () => {
    const n = values(['km', 'litres', 'price']); if (!n) return;
    const fa = dateOf('#fa'), at = dateOf('#at'); if (!fa || !at) return fail('Choose both dates.'); if (at < fa) return fail('The KMs reading can’t be earlier than the fill-up.');
    const u = { ...t, ...n, filledAt: fa, drivenAt: at, extra: $('#ex').checked };
    await commit({ ...state, tanks: state.tanks.map(x => x.id === id ? u : x).sort((x, y) => y.drivenAt - x.drivenAt) }); home(); toast('Tank updated.');
  }), del: async () => { if (confirm('Delete this tank from your history?')) { await commit({ ...state, tanks: state.tanks.filter(x => x.id !== id) }); home(); } } });
}

/* ---------- backup ---------- */
async function backup() {
  const name = `fuel-backup-${localISO(Date.now()).slice(0, 10)}.json`;
  const f = new File([JSON.stringify({ app: 'fuel-average', version: 1, open: state.open, tanks: state.tanks }, null, 1)], name, { type: 'application/json' });
  try {
    if (navigator.canShare && navigator.canShare({ files: [f] })) await navigator.share({ files: [f] });
    else { const a = document.createElement('a'), u = URL.createObjectURL(f); a.href = u; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(u), 9e3); }
    await commit({ ...state, backedUp: Date.now() }); home();
  } catch (e) { if (e.name !== 'AbortError') toast('The backup could not be saved.'); }
}
const ok = (v, lo, hi) => typeof v === 'number' && v >= lo && v <= hi;
const fill = t => t && ok(t.litres, 0.1, 200) && ok(t.price, 1, 1e6) && ok(t.filledAt, 1, 9e12);
$('#restore').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const b = JSON.parse(await f.text());
    if (b.app !== 'fuel-average' || !Array.isArray(b.tanks) || !b.tanks.every(t => fill(t) && ok(t.km, 1, 3000) && ok(t.drivenAt, 1, 9e12)) || (b.open && !fill(b.open))) throw 0;
    const clean = t => ({ litres: t.litres, price: t.price, filledAt: t.filledAt, extra: !!t.extra });
    const have = new Set(state.tanks.map(t => t.id)), add = b.tanks.filter(t => !have.has(String(t.id))).map(t => ({ ...clean(t), id: String(t.id), km: t.km, drivenAt: t.drivenAt }));
    await commit({ ...state, open: state.open || (b.open ? clean(b.open) : null), tanks: [...state.tanks, ...add].sort((x, y) => y.drivenAt - x.drivenAt) });
    home(); toast(`Restored ${add.length} ${add.length === 1 ? 'tank' : 'tanks'}.`);
  } catch (x) { toast('That isn’t a backup from this app.'); }
};

(async () => {
  try { state = { ...state, ...(await load('state')) }; home(); }
  catch (e) { show('<h1>Storage is blocked</h1><p>Open the app from its Home Screen icon, not in a private Safari tab.</p>'); }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
