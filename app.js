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
let state = { open: null, tanks: [] };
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

const hero = (label, value) => `<div class="hero"><span>${label}</span>${value ? `<strong>${value}<small> KM/L</small></strong>` : '<strong class="none">No tanks yet</strong>'}</div>`;

/* ---------- photos ---------- */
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
const snap = kind => { pending = kind; const i = $('#cam'); i.value = ''; i.click(); };
$('#cam').onchange = async e => {
  const file = e.target.files[0]; if (!file || !pending) return;
  const kind = pending, taken = Date.now(); pending = null;
  show('<h1>Reading the numbers…</h1><p class="mute">This happens on your phone.</p>');
  let photo = null, found = null;
  try { photo = await openPhoto(file); found = await read(kind, photo.px); } catch (err) { toast('That photo could not be opened. You can type the numbers.'); }
  (kind === 'pump' ? pumpForm : tripForm)({ photo: photo && photo.jpeg, found, taken });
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
  const km = state.tanks.reduce((s, t) => s + t.km, 0), l = state.tanks.reduce((s, t) => s + t.litres, 0), o = state.open;
  show(`${hero('Overall average', l ? nf(km / l) : '')}
  ${o ? `<section class="card stack"><h2>Current tank</h2>
    <dl><div><dt>Litres added</dt><dd>${nx(o.litres)} L</dd></div><div><dt>Price paid</dt><dd>${nx(o.price)} PKR</dd></div><div><dt>Filled</dt><dd>${when(o.filledAt)}</dd></div></dl>
    <button data-a="trip">Photograph trip KMs</button>
    <button class="sec" data-a="triptype">Type KMs</button>
    <button class="link bad" data-a="drop">Delete fill-up</button></section>`
    : `<section class="stack">${state.tanks.length ? '' : '<h1>Start with your next fill-up</h1>'}
    <button data-a="pump">Photograph the pump</button>
    <button class="sec" data-a="pumptype">Type numbers</button></section>`}
  ${state.tanks.length ? `<h2>History</h2><section class="stack">${state.tanks.map(card).join('')}</section>` : ''}`);
  act({
    pump: () => snap('pump'), pumptype: () => pumpForm({ taken: Date.now() }),
    trip: () => snap('trip'), triptype: () => tripForm({ taken: Date.now() }),
    drop: async () => { if (confirm('Delete this fill-up and its photo?')) { await commit({ ...state, open: null }, null); home(); } }
  });
  view.querySelectorAll('.tank').forEach(b => b.onclick = () => editTank(b.dataset.id));
}
const card = t => `<button class="tank" data-id="${esc(t.id)}"><span class="avg"><span>${nf(avg(t))} KM/L</span><small>${when(t.drivenAt)}</small></span>
  <dl><div><dt>KMs driven</dt><dd>${nx(t.km, 1)} km<small>${when(t.drivenAt)}</small></dd></div>
  <div><dt>Litres added</dt><dd>${nx(t.litres)} L<small>${when(t.filledAt)}</small></dd></div>
  <div><dt>Price paid</dt><dd>${nx(t.price)} PKR<small>${when(t.filledAt)}</small></dd></div></dl></button>`;

function pumpForm({ photo, found, taken }) {
  const v = found || {};
  const note = !photo ? '' : !found ? '<p class="note warn">I couldn’t read this one. Type the numbers from the photo.</p>'
    : found.checked ? `<p class="note good">Litres × rate (${nx(found.rate)}) matches the price. Give it a quick look.</p>` : '<p class="note warn">I’m not sure about these. Check them against the photo.</p>';
  show(`<h1>Check the fill-up</h1>${shot(photo)}${note}
  <div class="two">${field('litres', 'Litres added', v.litres, '')}${field('price', 'Price paid (PKR)', v.price, '')}</div>
  ${dateField('at', 'Filled on', taken)}<p id="err" class="err" role="alert"></p>
  <div class="stack"><button data-a="save">Save fill-up</button><button class="sec" data-a="back">Cancel</button></div>`);
  act({ zoom, back: home, save: once(async () => {
    const n = values(['litres', 'price']); if (!n) return;
    const at = dateOf('#at'); if (!at) return fail('Choose the date and time.');
    await commit({ ...state, open: { ...n, filledAt: at } }, photo || null);
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    home(); toast('Saved. Now reset your trip meter to zero.');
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
  show(`<h1>Tank finished</h1>${hero('This tank', nf(avg(t)))}
  <p>${nx(t.km, 1)} km ÷ ${nx(t.litres)} L = ${nf(avg(t))} KM/L</p><p class="mute">${nf(t.price / t.km)} PKR per km. The app’s copies of both photos are deleted.</p>
  <button data-a="back">Done</button>`);
  act({ back: home });
}

function editTank(id) {
  const t = state.tanks.find(x => x.id === id); if (!t) return;
  show(`<h1>Edit tank</h1>${field('km', 'KMs driven', t.km, '')}<div class="two">${field('litres', 'Litres added', t.litres, '')}${field('price', 'Price paid (PKR)', t.price, '')}</div>
  ${dateField('fa', 'Filled on', t.filledAt)}${dateField('at', 'KMs read on', t.drivenAt)}
  <p id="err" class="err" role="alert"></p>
  <div class="stack"><button data-a="save">Save changes</button><button class="sec" data-a="back">Cancel</button><button class="link bad" data-a="del">Delete tank</button></div>`);
  act({ back: home, save: once(async () => {
    const n = values(['km', 'litres', 'price']); if (!n) return;
    const fa = dateOf('#fa'), at = dateOf('#at'); if (!fa || !at) return fail('Choose both dates.'); if (at < fa) return fail('The KMs reading can’t be earlier than the fill-up.');
    const u = { ...t, ...n, filledAt: fa, drivenAt: at };
    await commit({ ...state, tanks: state.tanks.map(x => x.id === id ? u : x).sort((x, y) => y.drivenAt - x.drivenAt) }); home(); toast('Tank updated.');
  }), del: async () => { if (confirm('Delete this tank from your history?')) { await commit({ ...state, tanks: state.tanks.filter(x => x.id !== id) }); home(); } } });
}

(async () => {
  try { state = { ...state, ...(await load('state')) }; home(); }
  catch (e) { show('<h1>Storage is blocked</h1><p>Open the app from its Home Screen icon, not in a private Safari tab.</p>'); }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
