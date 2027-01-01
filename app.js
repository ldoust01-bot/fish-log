'use strict';
{
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const uid = () => Date.now().toString(36) + '-' + [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(16).padStart(2, '0')).join('');
const prefs = {
  get(k) { try { return JSON.parse(localStorage.getItem('catchlog.' + k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem('catchlog.' + k, JSON.stringify(v)); } catch {} },
};
const posStr = p => `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`;
const waterName = { fresh: 'Freshwater', salt: 'Saltwater' };
const fish = '<svg viewBox="0 0 60 30" aria-hidden="true"><path d="M2 15C12 2 32 1 43 13L57 4Q52 15 57 26L43 17C32 29 12 28 2 15Z"/></svg>';
// datetime-local uses the phone's own clock time
const localInput = ms => { const d = new Date(ms); return new Date(ms - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); };
const fmt = ms => new Date(ms).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

/* ---------- storage ---------- */
const opening = new Promise((ok, no) => {
  const r = indexedDB.open('catchlog', 2);
  r.onupgradeneeded = () => { for (const s of ['catches', 'spots', 'guide']) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s, { keyPath: 'id' }); };
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});
async function tx(store, mode, fn) {
  const db = await opening;
  return new Promise((ok, no) => {
    const t = db.transaction(store, mode), req = fn(t);
    t.oncomplete = () => ok(req?.result);
    t.onerror = t.onabort = () => no(t.error);
  });
}
const all = s => tx(s, 'readonly', t => t.objectStore(s).getAll());
const put = (s, v) => tx(s, 'readwrite', t => t.objectStore(s).put(v));
const del = (s, id) => tx(s, 'readwrite', t => t.objectStore(s).delete(id));

let catches = [], spots = [], guide = null;
async function load() {
  let g;
  [catches, spots, g] = await Promise.all([all('catches'), all('spots'), tx('guide', 'readonly', t => t.objectStore('guide').get('guide'))]);
  guide = g?.data || null;
  catches.sort((a, b) => b.when - a.when);
  spots.sort((a, b) => a.name.localeCompare(b.name));
  renderList(); renderRivers(); renderCond(); renderMap(); renderBackup(); header();
}
const spotOf = c => spots.find(s => s.id === c.spotId);

/* ---------- messages ---------- */
let toastTimer;
function toast(msg, undo) {
  const t = $('toast'), b = t.querySelector('button');
  t.querySelector('span').textContent = msg;
  b.hidden = !undo;
  b.onclick = () => { t.hidePopover(); undo(); };
  if (t.matches(':popover-open')) t.hidePopover();
  t.showPopover(); // re-shown so it sits above any open dialog
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.hidePopover(), undo ? 8000 : 4500);
}
const failed = what => e => { console.error(e); toast(`${what} (${e?.name === 'QuotaExceededError' ? 'this device is out of storage' : e?.message || 'unknown error'})`); };

/* ---------- views ---------- */
let view = 'log';
const n = (k, one, many) => `${k} ${k === 1 ? one : many}`;
function header() {
  $('title').textContent = { log: 'Catches', rivers: river?.name || 'Guide', map: 'Map', cond: 'Conditions', backup: 'Backup' }[view];
  $('sub').textContent = view === 'rivers' && guide ? river?.area || n(guide.rivers.length, 'place', 'places') + ' in your guide' : `${n(catches.length, 'catch', 'catches')}, ${n(spots.length, 'saved spot', 'saved spots')}`;
}
function show(v) {
  view = v;
  for (const k of ['log', 'rivers', 'map', 'cond', 'backup']) $('v-' + k).hidden = k !== v;
  document.querySelectorAll('[data-v]').forEach(b => b.dataset.v === v ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  header();
  if (v === 'map') openMap();
  if (v === 'backup') renderBackup();
  if (v === 'cond') openCond();
}
document.querySelectorAll('[data-v]').forEach(b => b.onclick = () => { if (b.dataset.v === 'rivers' && view === 'rivers') openRiver(null); show(b.dataset.v); });

/* ---------- list ---------- */
let urls = [];
const size = c => [c.len && `${c.len} ${c.lenU}`, c.wt && `${c.wt} ${c.wtU}`].filter(Boolean).join(', ');
function renderList() {
  urls.forEach(URL.revokeObjectURL); urls = [];
  const box = $('list'), q = $('q').value.trim().toLowerCase(), w = $('fw').value;
  $('filters').hidden = !catches.length;
  if (!catches.length) {
    box.innerHTML = `<div class="empty"><svg viewBox="0 0 260 170" role="img" aria-label="A bobber floating on water"><path d="M150 0Q118 30 130 62" fill="none" stroke="currentColor" stroke-width="1.5"/><rect x="127" y="58" width="6" height="18" rx="2" fill="currentColor"/><circle cx="130" cy="98" r="25" fill="#fff" stroke="#9fb9bc"/><path d="M105 98a25 25 0 0 1 50 0Z" fill="#e5482d"/><path d="M0 106Q32 96 65 106T130 106T195 106T260 106V170H0Z" fill="#0b4f5c"/><path d="M40 130h60M150 142h70" stroke="#4d95a0" stroke-width="3" stroke-linecap="round"/></svg><h2>No catches yet</h2><p>Tap Log a catch when you land one. Saving works without cell service.</p></div>`;
    return;
  }
  const hits = catches.filter(c => (!w || c.water === w) && (!q || [c.species, c.lure, c.notes, spotOf(c)?.name].join(' ').toLowerCase().includes(q)));
  box.innerHTML = hits.map(c => {
    let pic = `<i>${fish}</i>`;
    if (c.photo) { const u = URL.createObjectURL(c.photo); urls.push(u); pic = `<img src="${u}" alt="" loading="lazy">`; }
    const line = [c.lure, spotOf(c)?.name, c.kept === 'kept' ? 'Kept' : c.kept === 'released' ? 'Released' : ''].filter(Boolean).join(', ');
    return `<button type="button" class="item" data-id="${esc(c.id)}">${pic}<div><b>${esc(c.species || 'Species not set')}</b>${size(c) ? `<span class="size">${esc(size(c))}</span>` : ''}<span>${esc(fmt(c.when))}</span>${line ? `<span>${esc(line)}</span>` : ''}</div></button>`;
  }).join('') || '<div class="empty"><h2>Nothing matches</h2><p>Try a different search or water type.</p></div>';
}
$('q').oninput = $('fw').onchange = renderList;
$('list').onclick = e => { const b = e.target.closest('.item'); if (b) openCatch(catches.find(c => c.id === b.dataset.id)); };

/* ---------- river guide (loaded from a private file, never part of the public code) ---------- */
let river = null, species = '';
const day = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const dayText = s => day(s).toLocaleDateString([], { dateStyle: 'medium' });
const expired = () => new Date() >= new Date(day(guide.expires).getTime() + 864e5);
const KIND = { fish: '', limit: 'Fishing limit', closed: 'Do not fish here', info: 'Landmark' };
const gmap = s => `https://www.google.com/maps/search/?api=1&query=${s.lat},${s.lng}`;
const gdir = p => `https://www.google.com/maps/dir/?api=1&destination=${p[0]},${p[1]}`;
const ext = (u, t) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(t)}</a>`;
const spotLinks = s => `<span class="links">${ext(gmap(s), 'Open map')}${ext(gdir(s.to || [s.lat, s.lng]), 'Drive here')}${s.park ? ext(gdir(s.park), 'Drive to parking') : ''}</span>`;
const item = t => { const m = /^(.*?): (https?:\/\/\S+)$/.exec(t); return `<li>${m ? ext(m[2], m[1]) : esc(t)}</li>`; };
const tableHtml = t => `<table><thead><tr>${t.head.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${t.rows.map(r => `<tr>${r.map((c, i) => `<td data-l="${esc(t.head[i])}">${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
const factHtml = f => f.map(([k, v]) => `<h3>${esc(k)}</h3><p>${esc(v)}</p>`).join('');
const banner = () => expired()
  ? `<p class="warn">These rules are out of date. The steelhead regulations ended ${esc(dayText(guide.expires))}. Check the current rules before you fish.</p>`
  : `<p class="asof">Current to ${esc(dayText(guide.asOf))}. The steelhead rules end ${esc(dayText(guide.expires))}, and rules can change in-season. Signs on site win.</p>`;
function partHtml(p) {
  const after = /^(Hatchery|Why|Note)/, pre = p.facts.filter(f => !after.test(f[0])), note = p.facts.filter(f => f[0] === 'Note'), post = p.facts.filter(f => after.test(f[0]) && f[0] !== 'Note');
  const t = p.timing, sure = t && /^(Sourced|Part guess|Guess)/.exec(t.sure)?.[0];
  return `<h2>${esc(p.title)}</h2>${factHtml(pre)}${p.notes.length ? `<ul>${p.notes.map(item).join('')}</ul>` : ''}
    <h3>Spots</h3><ol class="spots">${p.spots.map((s, i) => `<li><i class="pin ${s.kind}">${s.kind === 'closed' ? '×' : p.numbered ? i + 1 : s.kind === 'limit' ? 'L' : s.kind === 'info' ? 'i' : ''}</i><div><b>${esc(s.name)}</b>${KIND[s.kind] ? `<strong class="k-${s.kind}">${KIND[s.kind]}</strong>` : ''}${s.dist ? `<span>${esc(s.dist)}${s.type && s.type !== 'limit' ? ', ' + esc(s.type) : ''}</span>` : ''}<p>${esc(s.text)}</p>${spotLinks(s)}</div></li>`).join('')}</ol>
    ${factHtml(post)}${t ? `<h3>Run timing</h3><dl class="timing"><div><dt>First fish</dt><dd>${esc(t.first)}</dd></div><div><dt>Best window</dt><dd>${esc(t.best)}</dd></div><div><dt>Tails off</dt><dd>${esc(t.tails)}</dd></div></dl><p>${sure ? `<b class="sure">${sure}</b>` : ''}${esc(sure ? t.sure.slice(sure.length).replace(/^[.,]\s*/, ' ') : t.sure)}</p>` : ''}${factHtml(note)}`;
}
function renderRivers() {
  const box = $('rivers'), mine = spots.length ? `<h2>Your spots</h2>${spots.map(s => `<button type="button" class="item river" data-spot="${esc(s.id)}"><div><b>${esc(s.name)}</b><span>${esc(posStr(s.pos))}${s.unsure ? ', not confirmed' : ''}</span></div></button>`).join('')}` : '';
  if (river) river = guide?.rivers.find(r => r.name === river.name) || null;
  if (!guide) { box.innerHTML = '<div class="empty"><h2>No guide loaded</h2><p>Your guide stays in a private file. Load it from the Backup tab with Choose file.</p></div>' + mine; return; }
  if (river) {
    const parts = [...river.parts].sort((a, b) => !!a.numbered - !!b.numbered);
    box.innerHTML = `<div class="row"><button type="button" data-back>Whole guide</button><button type="button" class="primary" data-onmap>Show on map</button></div>${river.rules ? `<p class="asof">${esc(river.rules.text)} ${ext(river.rules.url, 'Current rules')}</p>` : banner()}${river.gauges?.length ? `<h3>River level now</h3><div data-gauges>${river.gauges.map(gaugeHtml).join('')}</div>` : ''}${parts.map(partHtml).join('')}<p class="asof">${esc(guide.note)}</p>`;
    return;
  }
  const hits = guide.rivers.filter(r => !species || r.parts.some(p => p.title.startsWith(species)));
  box.innerHTML = `<div class="row" role="group" aria-label="Species">${['', 'Halibut', 'Coho', 'Steelhead'].map(s => `<button type="button" data-sp="${s}" aria-pressed="${s === species}">${s || 'All'}</button>`).join('')}</div>${banner()}
    ${hits.map(r => `<button type="button" class="item river" data-river="${guide.rivers.indexOf(r)}"><div><b>${esc(r.name)}</b><span>${esc(r.area)}</span>${r.status.filter(s => !species || s.startsWith(species)).map(s => `<span class="size">${esc(s)}</span>`).join('')}</div></button>`).join('')}
    ${guide.extra.map(e => `<details><summary>${esc(e.title)}</summary>${e.table ? tableHtml(e.table) : ''}${e.items.length ? `<ul>${e.items.map(item).join('')}</ul>` : ''}</details>`).join('')}${mine}`;
}
function openRiver(r) { river = r; renderRivers(); header(); $('v-rivers').scrollTop = 0; if (r?.gauges?.length) getGauges(r.gauges).then(() => { const b = document.querySelector('[data-gauges]'); if (b && river === r) b.innerHTML = r.gauges.map(gaugeHtml).join(''); }); }
$('rivers').onclick = e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.spot) { const s = spots.find(x => x.id === b.dataset.spot); show('map'); map.setView([s.pos.lat, s.pos.lng], 13); }
  else if (b.dataset.river) openRiver(guide.rivers[b.dataset.river]);
  else if ('back' in b.dataset) openRiver(null);
  else if ('sp' in b.dataset) { species = b.dataset.sp; renderRivers(); }
  else if ('onmap' in b.dataset) { const r = river; $('guideon').checked = true; show('map'); map.closePopup(); renderMap(); map.fitBounds(r.parts.flatMap(p => p.spots).map(s => [s.lat, s.lng]), { padding: [40, 40], maxZoom: 15 }); }
};

/* ---------- catch form ---------- */
const TEXT = ['species', 'len', 'lenU', 'wt', 'wtU', 'water', 'kept', 'lure', 'notes'];
let editing = null, photo = null, pos = null, whenTouched = false, previewUrl = null, session = 0;

function setPhoto(b) {
  photo = b;
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = b ? URL.createObjectURL(b) : null;
  if (b) $('preview').src = previewUrl; else $('preview').removeAttribute('src');
  $('preview').hidden = $('rmphoto').hidden = !b;
  $('phototext').hidden = !!b;
}
function setPos(p) {
  pos = p;
  $('posText').textContent = p ? posStr(p) + (p.acc ? ` (GPS, within about ${Math.round(p.acc)} m)` : '') : 'No location';
  $('rmpos').hidden = !p;
}
function options(id, key) {
  $(id).innerHTML = [...new Set(catches.map(c => c[key]).filter(Boolean))].sort().map(v => `<option value="${esc(v)}">`).join('');
}
function openCatch(c) {
  session++;
  editing = c || null;
  const u = prefs.get('units') || {}, draft = c ? null : prefs.get('draft');
  const src = c || { lenU: u.lenU || 'cm', wtU: u.wtU || 'kg', ...draft };
  for (const k of TEXT) $(k).value = src[k] ?? '';
  options('specieslist', 'species'); options('lurelist', 'lure');
  $('spot').innerHTML = '<option value="">None</option>' + spots.map(s => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('');
  $('spot').value = spots.some(s => s.id === src.spotId) ? src.spotId : '';
  whenTouched = !!(c || draft?.when);
  $('when').value = localInput(src.when || Date.now());
  setPhoto(c?.photo || null); setPos(src.pos || null);
  $('photo').value = '';
  $('f-title').textContent = c ? 'Edit catch' : 'New catch';
  $('delcatch').hidden = !c;
  $('d-catch').showModal();
  $('d-catch').scrollTop = 0;
  if (draft) toast('Restored your unfinished catch. Add the photo again if it had one.');
}
// A phone can close the page while its camera is open, so unfinished text is kept.
function saveDraft() {
  if (editing || !$('d-catch').open) return;
  const d = { spotId: $('spot').value, pos };
  for (const k of TEXT) d[k] = $(k).value;
  if (whenTouched && $('when').value) d.when = new Date($('when').value).getTime();
  prefs.set('draft', d);
}
const clearDraft = () => { try { localStorage.removeItem('catchlog.draft'); } catch {} };
$('f').addEventListener('input', saveDraft);
$('when').addEventListener('input', () => { whenTouched = true; });
$('add').onclick = () => openCatch();
function cancelCatch() { session++; if (!editing) clearDraft(); $('d-catch').close(); }
$('f-cancel').onclick = cancelCatch;
$('d-catch').addEventListener('cancel', e => { if (e.target === $('d-catch')) { e.preventDefault(); cancelCatch(); } });

async function shrink(file) {
  const u = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = u; await img.decode();
    const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const b = await new Promise(r => c.toBlob(r, 'image/jpeg', .82));
    if (!b) throw Error('no image');
    return b;
  } finally { URL.revokeObjectURL(u); }
}
// Date and GPS from a photo's EXIF block (JPEG and HEIC both carry the same TIFF structure).
async function photoInfo(file) {
  const out = {};
  try {
    const u8 = new Uint8Array(await file.arrayBuffer()), d = new DataView(u8.buffer);
    let t = -1;
    for (let i = 0; i < u8.length - 14; i++) if (u8[i] === 69 && u8[i + 1] === 120 && u8[i + 2] === 105 && u8[i + 3] === 102 && !u8[i + 4] && !u8[i + 5] && (u8[i + 6] === 73 || u8[i + 6] === 77) && u8[i + 6] === u8[i + 7]) { t = i + 6; break; }
    if (t < 0) return out;
    const le = u8[t] === 73, u16 = o => d.getUint16(t + o, le), u32 = o => d.getUint32(t + o, le);
    const ifd = o => { const m = {}; if (o) for (let i = 0, k = u16(o); i < k; i++) { const e = o + 2 + i * 12; m[u16(e)] = { n: u32(e + 4), e: e + 8 }; } return m; };
    const text = x => { if (!x) return ''; const o = x.n > 4 ? u32(x.e) : x.e; return String.fromCharCode(...u8.subarray(t + o, t + o + x.n)).replace(/\0.*$/s, ''); };
    const rats = x => Array.from({ length: x.n }, (_, i) => { const o = u32(x.e) + i * 8; return u32(o) / (u32(o + 4) || 1); });
    const main = ifd(u32(4)), ex = ifd(main[0x8769] && u32(main[0x8769].e)), gp = ifd(main[0x8825] && u32(main[0x8825].e));
    const m = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/.exec(text(ex[0x9003]));
    if (m) { const z = text(ex[0x9011]), at = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${/^[+-]\d\d:\d\d$/.test(z) ? z : ''}`).getTime(); if (at > 0) out.when = at; }
    if (gp[2] && gp[4]) {
      const dec = (x, ref) => { const [a, b = 0, c = 0] = rats(x); return (a + b / 60 + c / 3600) * (/[SW]/.test(text(ref)) ? -1 : 1); };
      const p = cleanPos({ lat: dec(gp[2], gp[1]), lng: dec(gp[4], gp[3]) });
      if (p && (p.lat || p.lng)) out.pos = p;
    }
  } catch (e) { console.warn('photo details not readable', e); }
  return out;
}
$('photos').onchange = async e => {
  const files = [...e.target.files]; e.target.value = '';
  if (!files.length) return;
  let added = 0, noPos = 0, same = 0, bad = 0;
  $('photos').disabled = true;
  for (const [i, f] of files.entries()) {
    $('photostext').textContent = `Adding ${i + 1} of ${files.length}`;
    try {
      const info = await photoInfo(f);
      if (info.when && catches.some(c => c.when === info.when && c.photo)) { same++; continue; }
      const u = prefs.get('units') || {};
      const c = { id: uid(), updated: Date.now(), photo: await shrink(f), pos: info.pos || null, spotId: '', species: '', len: null, wt: null, lenU: u.lenU || 'cm', wtU: u.wtU || 'kg', water: '', kept: '', lure: '', notes: info.when ? '' : 'The photo had no date saved, so check the date.', when: info.when || f.lastModified || Date.now() };
      await put('catches', c); catches.push(c); added++; if (!info.pos) noPos++;
    } catch (err) { console.error(err); bad++; }
  }
  $('photos').disabled = false; $('photostext').textContent = 'Add from photos';
  await load(); keepStorage();
  toast([`Added ${n(added, 'catch', 'catches')}.`, noPos && `${noPos} had no location saved.`, same && `${same} already here.`, bad && `${bad} could not be saved.`].filter(Boolean).join(' '));
};
let photoJob = null;
$('photo').onchange = e => {
  const file = e.target.files[0], s = session;
  if (!file) return;
  saveDraft();
  $('phototext').textContent = 'Preparing photo';
  photoInfo(file).then(i => {
    if (s !== session || editing) return;
    if (i.when && !whenTouched) { $('when').value = localInput(i.when); whenTouched = true; }
    if (i.pos && !pos) { setPos(i.pos); toast('Used the date and place saved in the photo.'); }
    saveDraft();
  });
  photoJob = shrink(file).then(b => { if (s === session) setPhoto(b); }, () => toast('That photo could not be read. Try a JPEG or PNG.'))
    .finally(() => { $('phototext').textContent = 'Add a photo'; });
};
$('rmphoto').onclick = () => { setPhoto(null); $('photo').value = ''; };
$('rmpos').onclick = () => { setPos(null); $('spot').value = ''; saveDraft(); };
$('spot').onchange = () => { const s = spots.find(x => x.id === $('spot').value); if (s) setPos({ ...s.pos }); saveDraft(); };
$('pick').onclick = async () => { const p = await pickPoint(pos); if (p) { setPos(p); $('spot').value = ''; saveDraft(); } };

function gps() {
  return new Promise((ok, no) => {
    if (!navigator.geolocation) return no(Error('This browser has no GPS access.'));
    navigator.geolocation.getCurrentPosition(
      p => ok({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy }),
      e => no(Error(e.code === 1 ? 'Location is blocked. Allow it for this app in your phone settings.' : e.code === 3 ? 'No GPS fix yet. Try again with a clear view of the sky.' : 'Your location is not available right now.')),
      { enableHighAccuracy: true, timeout: 30000, maximumAge: 0 });
  });
}
$('gps').onclick = async () => {
  const s = session; $('gps').disabled = true; $('posText').textContent = 'Finding you';
  try { const p = await gps(); if (s === session) { setPos(p); $('spot').value = ''; saveDraft(); } }
  catch (e) { if (s === session) { setPos(pos); toast(e.message); } }
  $('gps').disabled = false;
};
function number(id, name) {
  const t = $(id).value.trim().replace(',', '.');
  if (!t) return null;
  const n = Number(t);
  if (!(n > 0 && n < 1e5)) { $(id).focus(); throw Error(`${name} should be a number above zero.`); }
  return n;
}
let saving = false;
$('f').onsubmit = async e => {
  e.preventDefault();
  if (saving) return;
  saving = true;
  try {
    await photoJob;
    const c = { id: editing?.id || uid(), updated: Date.now(), photo, pos, spotId: $('spot').value };
    for (const k of TEXT) c[k] = $(k).value.trim();
    c.len = number('len', 'Length'); c.wt = number('wt', 'Weight');
    c.when = whenTouched ? new Date($('when').value).getTime() : Date.now();
    if (!Number.isFinite(c.when)) { $('when').focus(); throw Error('Set a date and time.'); }
    // an unchanged time keeps its original seconds
    if (editing && localInput(editing.when) === $('when').value) c.when = editing.when;
    await put('catches', c);
    prefs.set('units', { lenU: c.lenU, wtU: c.wtU });
    session++; clearDraft(); $('d-catch').close();
    await load(); toast('Catch saved'); keepStorage();
  } catch (err) { failed('Not saved')(err); }
  saving = false;
};
$('delcatch').onclick = async () => {
  const c = editing;
  try { await del('catches', c.id); session++; $('d-catch').close(); await load(); toast('Catch deleted', () => put('catches', c).then(load).catch(failed('Could not undo'))); }
  catch (e) { failed('Not deleted')(e); }
};

/* ---------- maps ---------- */
function makeMap(id) {
  const m = L.map(id, { worldCopyJump: true });
  const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(m);
  return { m, tiles };
}
function startView(m) {
  const pts = [...spots, ...catches].filter(x => x.pos).map(x => [x.pos.lat, x.pos.lng]), v = prefs.get('view');
  if (v) m.setView(v.c, v.z);
  else if (pts.length) m.fitBounds(pts, { padding: [40, 40], maxZoom: 13 });
  else m.setView([30, 0], 2);
}
let map, layer, guideLayer, me;
function openMap() {
  if (!map) {
    const { m, tiles } = makeMap('map'); map = m;
    startView(m);
    guideLayer = L.layerGroup().addTo(m);
    layer = L.layerGroup().addTo(m);
    const far = () => $('map').classList.toggle('far', m.getZoom() < 13);
    m.on('zoomend', far); far();
    tiles.on('tileerror', () => { $('mapnote').textContent = 'Map images are not loading, probably no signal. Your saved places still show.'; $('mapnote').hidden = false; });
    tiles.on('tileload', () => { $('mapnote').hidden = true; });
    m.on('moveend', () => prefs.set('view', { c: m.getCenter(), z: m.getZoom() }));
    m.on('moveend', showNames);
    m.on('click', tapInfo);
    renderMap(); showDepth(); showRings(); showNames();
  }
  map.invalidateSize();
}
function renderMap() {
  if (!map) return;
  layer.clearLayers(); guideLayer.clearLayers();
  if (guide && $('guideon').checked) for (const r of guide.rivers) {
    const placed = [];
    const near = (a, b) => map.distance([a.lat, a.lng], [b.lat, b.lng]) < 40;
    const pin = (s, kind, text, html, z) => L.marker([s.lat, s.lng], { icon: L.divIcon({ className: '', html: `<i class="pin ${kind}">${text}</i>`, iconSize: [26, 26] }), title: s.name, zIndexOffset: z }).bindPopup(html).addTo(guideLayer);
    for (const p of r.parts) p.spots.forEach((s, i) => {
      // The same place can be listed for both species: one pin, both notes.
      const same = placed.find(x => near(x.s, s) && x.s.kind === s.kind);
      const body = `<p><b>${esc(p.title)}:</b> ${esc(s.text)}</p>`;
      if (same) { same.m.setPopupContent(same.html += body); return; }
      const html = `<b>${esc(s.name)}</b><br>${esc(r.name)}${KIND[s.kind] ? `<br><strong class="k-${s.kind}">${KIND[s.kind]}</strong>` : ''}${spotLinks(s)}${body}`;
      placed.push({ s, html, m: pin(s, s.kind, s.kind === 'closed' ? '×' : p.numbered ? i + 1 : s.kind === 'limit' ? 'L' : s.kind === 'info' ? 'i' : '', html, 0) });
    });
    const lots = [];
    for (const s of r.parts.flatMap(p => p.spots)) if (s.park) {
      const q = { lat: s.park[0], lng: s.park[1], name: 'Parking' };
      if (!lots.some(x => near(x, q))) { lots.push(q); pin(q, 'park', 'P', `<b>Parking</b><br>${esc(r.name)}, for ${esc(s.name)}<span class="links">${ext(gdir(s.park), 'Drive here')}</span>`, -500); }
    }
  }
  const mark = (x, color, r, title, sub, open, edge = '#fff') => {
    const d = document.createElement('div');
    d.innerHTML = `<b>${esc(title)}</b><br>${esc(sub)}<br><button type="button">Open</button>`;
    d.querySelector('button').onclick = () => { map.closePopup(); open(); };
    L.circleMarker([x.pos.lat, x.pos.lng], { radius: r, color: edge, weight: 3, fillColor: color, fillOpacity: 1 }).bindPopup(d).addTo(layer);
  };
  spots.forEach(s => mark(s, s.unsure ? '#fff' : '#0b4f5c', 11, s.name, s.unsure ? 'Saved spot, not confirmed' : 'Saved spot', () => openSpot(s), s.unsure ? '#0b4f5c' : '#fff'));
  catches.filter(c => c.pos).forEach(c => mark(c, '#e5482d', 8, c.species || 'Species not set', [size(c), fmt(c.when)].filter(Boolean).join(', '), () => openCatch(c)));
}
$('guideon').onchange = renderMap;
$('locate').onclick = async () => {
  $('locate').disabled = true; $('locate').textContent = 'Finding you';
  try {
    const p = await gps();
    me?.remove();
    me = L.circle([p.lat, p.lng], { radius: p.acc, color: '#1769c2', weight: 2, fillOpacity: .2 }).addTo(map);
    map.setView([p.lat, p.lng], Math.max(map.getZoom(), 14));
  } catch (e) { toast(e.message); }
  $('locate').disabled = false; $('locate').textContent = 'Find me';
};

let picker, pickDone;
function pickPoint(start) {
  $('d-pick').showModal();
  if (!picker) {
    picker = makeMap('pmap').m;
    picker.on('move', () => { $('p-pos').textContent = posStr(picker.getCenter().wrap()); });
  }
  picker.invalidateSize();
  if (start) picker.setView([start.lat, start.lng], 15); else startView(picker);
  $('p-pos').textContent = posStr(picker.getCenter().wrap());
  return new Promise(r => { pickDone = r; });
}
function endPick(p) { $('d-pick').close(); pickDone?.(p); pickDone = null; }
$('p-ok').onclick = () => { const c = picker.getCenter().wrap(); endPick({ lat: c.lat, lng: c.lng }); };
$('p-cancel').onclick = () => endPick(null);
$('d-pick').addEventListener('cancel', e => { e.preventDefault(); endPick(null); });

/* ---------- depths: Tofino, Barkley Sound, Alberni Inlet, offshore (NOAA models, see README) ---------- */
const HARBOUR = [48.82862, -125.13495], NM = 1852;
let depth = null, depthLayer = null, ringLayer = null, depthJob = null;
let pack = null, depthZoom = null;
// Sheets meet edge to edge, sharpest first. A private depth file loaded in Backup replaces the two public ones.
async function loadDepth() {
  pack = (await tx('guide', 'readonly', t => t.objectStore('guide').get('depths')))?.data || null;
  renderPack();
  if (pack) return Promise.all(pack.sheets.map(s => readSheet(s.grid, s.feet, s.data.stream())));
  return Promise.all(['fine', 'wide'].map(async name => {
    const [cj, gz] = await Promise.all(['json', 'bin'].map(x => fetch(`depth/${name}.${x}`).then(r => { if (!r.ok) throw Error('depths did not download'); return r; })));
    const { grid, feet } = await cj.json();
    return readSheet(grid, feet, gz.body);
  }));
}
async function readSheet(grid, feet, stream) {
  const raw = new Uint8Array(await new Response(stream.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  const k = grid.rows * grid.cols, v = new Int16Array(k); // 0 = land or no data, otherwise decimetres + 1; +16384 = official survey data; negative = the sources disagree
  if (raw.length !== k * 2) throw Error('the depth file is damaged');
  for (let r = 0, i = 0; r < grid.rows; r++) for (let c = 0, s = 0; c < grid.cols; c++, i++) v[i] = s = (s + (raw[i] | raw[i + k] << 8)) << 16 >> 16;
  return { ...grid, v, feet };
}
function depthAt(lat, lng) {
  for (const g of depth || []) {
    const r = Math.round((g.north - lat) / (g.north - g.south) * (g.rows - 1)), c = Math.round((lng - g.west) / (g.east - g.west) * (g.cols - 1));
    const d = r < 0 || c < 0 || r >= g.rows || c >= g.cols ? 0 : g.v[r * g.cols + c];
    if (d) return { m: ((Math.abs(d) & 16383) - 1) / 10, odd: d < 0, sure: Math.abs(d) > 16383 };
  }
  return null;
}
const SHADE = [[0, 232, 246, 240], [60, 190, 228, 226], [150, 132, 200, 213], [250, 82, 160, 192], [400, 46, 112, 160], [700, 27, 70, 120], [1300, 15, 38, 78]];
function shade(ft) {
  let i = 1; while (i < SHADE.length - 1 && ft > SHADE[i][0]) i++;
  const a = SHADE[i - 1], b = SHADE[i], k = Math.min(1, (ft - a[0]) / (b[0] - a[0]));
  return [1, 2, 3].map(j => a[j] + (b[j] - a[j]) * k);
}
function depthImage({ rows, cols, v, north, south, west, east }) {
  const pal = Array.from({ length: 1400 }, (_, f) => shade(f));
  const cv = document.createElement('canvas'); cv.width = cols; cv.height = rows;
  const g = cv.getContext('2d'), im = g.createImageData(cols, rows);
  const my = a => Math.log(Math.tan(Math.PI / 4 + a * Math.PI / 360)), top = my(north), bot = my(south);
  for (let y = 0, o = 0; y < rows; y++) {
    // The map is Mercator and the grid is evenly spaced in latitude.
    const lat = Math.atan(Math.sinh(top + (bot - top) * y / (rows - 1))) * 180 / Math.PI, r = Math.round((north - lat) / (north - south) * (rows - 1)) * cols;
    for (let x = 0; x < cols; x++, o += 4) { const d = Math.abs(v[r + x]) & 16383; if (d) { const p = pal[Math.min(1399, Math.round((d - 1) * .328084))]; im.data[o] = p[0]; im.data[o + 1] = p[1]; im.data[o + 2] = p[2]; im.data[o + 3] = 255; } }
  }
  g.putImageData(im, 0, 0);
  return L.imageOverlay(cv.toDataURL(), [[south, west], [north, east]], { opacity: .8, interactive: false, attribution: `Depths: ${pack ? 'CHS, ' : ''}NOAA NCEI, not for navigation` });
}
function buildDepth() {
  const extra = L.layerGroup(), fine = L.layerGroup(), main = L.layerGroup(), renderer = L.canvas({ padding: .3 });
  depthLines = [];
  for (const { feet } of depth) for (const [f, lines] of Object.entries(feet)) {
    const big = f % 100 === 0, close = f % 25 !== 0, ll = lines.map(a => { const p = []; for (let i = 0, x = 0, y = 0; i < a.length; i += 2) p.push([(y += a[i + 1]) / 1e5, (x += a[i]) / 1e5]); return p; });
    L.polyline(ll, { renderer, interactive: false, color: '#0a2f45', weight: big ? 1.5 : .7, opacity: big ? .85 : .55, smoothFactor: .5 }).addTo(big ? main : close ? extra : fine);
    for (const p of ll) depthLines.push({ f, p, box: L.latLngBounds(p), zoom: big ? 10 : close ? 14 : 12 });
  }
  const box = L.layerGroup([...depth.map(depthImage), main]);
  const zoom = () => {
    if (!map.hasLayer(box)) return;
    const z = map.getZoom();
    z >= 13 ? box.addLayer(extra) : box.removeLayer(extra);
    z >= 11 ? box.addLayer(fine) : box.removeLayer(fine);
  };
  if (depthZoom) map.off('zoomend', depthZoom);
  map.on('zoomend', depthZoom = zoom); box.on('add', zoom);
  return box;
}
async function showDepth() {
  if (!$('depthon').checked) { depthLayer?.remove(); showNames(); return; }
  try {
    depthJob ||= loadDepth(); depth = await depthJob;
    depthLayer ||= buildDepth();
    if ($('depthon').checked) depthLayer.addTo(map);
    showNames();
  } catch (e) { depthJob = null; failed('Depths not shown')(e); }
}
function showRings() {
  ringLayer ||= L.layerGroup([5, 10, 15, 20, 25].flatMap(k => {
    const b = 225 * Math.PI / 180, r = k / 60;
    return [L.circle(HARBOUR, { radius: k * NM, fill: false, color: '#b3200c', weight: 1.5, dashArray: '6 6', interactive: false }),
      L.marker([HARBOUR[0] + r * Math.cos(b), HARBOUR[1] + r * Math.sin(b) / Math.cos(HARBOUR[0] * Math.PI / 180)], { interactive: false, keyboard: false, icon: L.divIcon({ className: 'rlabel', html: k + ' nm', iconSize: [48, 18] }) })];
  }));
  $('ringon').checked ? ringLayer.addTo(map) : ringLayer.remove();
}
const place = () => pack?.places[0];
function renderPack() {
  const p = place();
  $('goplace').hidden = !p; if (p) { $('goplace').textContent = p.short; $('goplace').title = p.name; }
  $('depthnote').innerHTML = pack ? pack.notice.map(x => `<p>${esc(x)}</p>`).join('') : '';
  $('packinfo').textContent = pack ? 'Your private depth file is loaded.' : 'No private depth file loaded, so the map uses the public, less accurate depths.';
}
$('goplace').onclick = () => { const p = place(); map.closePopup(); map.setView([p.lat, p.lng], p.zoom); };
function cleanPack(d) {
  if (d?.app !== 'catchlog-depths' || d.version !== 1 || !Array.isArray(d.sheets) || !d.sheets.length || d.sheets.length > 6) return null;
  const sheets = d.sheets.map(s => {
    const g = s.grid, whole = x => Number.isInteger(x) && x > 1 && x < 6000;
    if (!whole(g?.rows) || !whole(g.cols) || g.rows * g.cols > 9e6 || !(g.north > g.south) || !(g.east > g.west) || !cleanPos({ lat: g.north, lng: g.west }) || !cleanPos({ lat: g.south, lng: g.east })) throw Error('the depth file is damaged');
    const feet = {};
    for (const [f, lines] of Object.entries(s.feet)) if (+f > 0) feet[+f] = lines.filter(l => Array.isArray(l) && l.length > 3 && l.every(Number.isInteger));
    return { grid: { rows: g.rows, cols: g.cols, north: g.north, south: g.south, west: g.west, east: g.east }, feet, data: new Blob([Uint8Array.from(atob(s.data), x => x.charCodeAt(0))]) };
  });
  const fixes = (d.names || []).filter(x => Array.isArray(x) && str(x[0]) && cleanPos({ lat: x[1], lng: x[2] }) && /^[twirpb]$/.test(x[3])).map(x => [str(x[0], 60), x[1], x[2], x[3], 10]);
  return { sheets, names: fixes, notice: (d.notice || []).map(x => str(x)), places: (d.places || []).filter(cleanPos).map(p => ({ name: str(p.name, 60), short: str(p.short, 12), lat: p.lat, lng: p.lng, zoom: 14 })) };
}
async function usePack(p) {
  await put('guide', { id: 'depths', data: p });
  depthLayer?.remove(); depthLayer = depth = depthJob = null;
  if (map) await showDepth(); else { pack = p; renderPack(); }
}

/* ---------- place names (BC Geographic Names) ---------- */
let names = null, nameLayer = null, depthLines = [];
const NAMEZOOM = { t: 9, g: 10, w: 10, i: 11, r: 12, p: 13, b: 13 };
async function showNames() {
  if (!map) return;
  nameLayer ||= L.layerGroup().addTo(map);
  if ($('nameon').checked) try { names ||= await fetch('depth/names.json').then(r => r.json()); } catch (e) { console.warn(e); }
  nameLayer.clearLayers();
  const z = map.getZoom(), view = map.getBounds().pad(.15), used = [];
  // Most important first; a name that would cover another waits until you zoom in.
  const fixed = pack?.names || [], list = $('nameon').checked ? [...fixed, ...(names || []).filter(x => !fixed.some(y => y[0] === x[0]))] : [];
  for (const [raw, lat, lng, kind, scale, rough] of list) {
    const name = rough ? raw + ' ?' : raw;
    if (kind === 'g' && z > 11 || z < NAMEZOOM[kind] - (scale >= 100 && kind !== 't' ? 1 : 0) || !view.contains([lat, lng])) continue;
    const p = map.latLngToContainerPoint([lat, lng]), w = name.length * 6.6 + 10, dot = kind === 'r', x = p.x - (dot ? 0 : w / 2), y = p.y - 9;
    if (z < 16 && used.some(u => x < u[0] + u[2] && u[0] < x + w && y < u[1] + 17 && u[1] < y + 17)) continue;
    used.push([x, y, w]);
    L.marker([lat, lng], { interactive: false, keyboard: false, icon: L.divIcon({ className: 'name n-' + kind + (rough ? ' rough' : ''), html: `<span>${esc(name)}</span>`, iconSize: [0, 0] }) }).addTo(nameLayer);
  }
  if (!$('depthon').checked || !depthLayer) return;
  // Depth numbers sit on the contours in view, wherever there is room.
  const size = map.getSize(), marks = [];
  for (const big of [true, false]) for (const l of depthLines) {
    if ((l.f % 100 === 0) !== big || z < l.zoom || !view.intersects(l.box)) continue;
    for (let i = l.p.length > 8 ? 4 : 1; i < l.p.length && marks.length < 90; i++) {
      if (!view.contains(l.p[i])) continue;
      const p = map.latLngToContainerPoint(l.p[i]), x = p.x - 15, y = p.y - 8;
      if (p.x < 0 || p.y < 0 || p.x > size.x || p.y > size.y || marks.some(m => Math.hypot(m[0] - p.x, m[1] - p.y) < (m[2] === l.f ? 130 : 42)) || used.some(u => x < u[0] + u[2] && u[0] < x + 30 && y < u[1] + 17 && u[1] < y + 16)) continue;
      marks.push([p.x, p.y, l.f]);
      L.marker(l.p[i], { interactive: false, keyboard: false, icon: L.divIcon({ className: 'dlabel', html: l.f, iconSize: [34, 16] }) }).addTo(nameLayer);
    }
  }
}
$('nameon').onchange = showNames;
$('depthon').onchange = showDepth; $('ringon').onchange = showRings;
function tapInfo(e) {
  const p = e.latlng.wrap(), at = depthAt(p.lat, p.lng), m = at?.m, far = map.distance(p, HARBOUR) / NM;
  const r = Math.PI / 180, dl = (p.lng - HARBOUR[1]) * r, y = Math.sin(dl) * Math.cos(p.lat * r), x = Math.cos(HARBOUR[0] * r) * Math.sin(p.lat * r) - Math.sin(HARBOUR[0] * r) * Math.cos(p.lat * r) * Math.cos(dl);
  const d = document.createElement('div');
  const q = place(), home = q ? map.distance(p, [q.lat, q.lng]) / NM : 99;
  const from = !pack || at?.odd ? '' : at?.sure ? 'Official Canadian data, at low tide<br>' : 'Estimate: no official data here<br>';
  d.innerHTML = `${m == null ? '' : `<b>${m === 0 ? 'Dries or barely covered at low tide' : `About ${Math.round(m * 3.28084)} ft`}</b><br>${m === 0 ? '' : `${Math.round(m * 0.546807)} fathoms, ${Math.round(m)} m<br>`}${from}${at.odd ? '<b class="odd">Not sure: two depth sources disagree here</b><br>' : ''}`}${far < 60 ? `${far.toFixed(1)} nm from Bamfield, ${Math.round((Math.atan2(y, x) / r + 360) % 360)}° true<br>` : ''}${home < 30 ? `${home.toFixed(1)} nm from ${esc(q.name)}<br>` : ''}${esc(posStr(p))}<br><button type="button">Save spot here</button>`;
  d.querySelector('button').onclick = () => { map.closePopup(); openSpot(null, { lat: p.lat, lng: p.lng }); };
  L.popup().setLatLng(e.latlng).setContent(d).openOn(map);
}

/* ---------- typed or pasted coordinates ---------- */
function readCoords(line) {
  let s = line.normalize('NFKC').replace(/[º˚]/g, '°').replace(/[’′‘`´]/g, "'").replace(/''|[”″“]/g, '"').replace(/[−–—]/g, '-');
  const make = (lat, lng, before, west) => {
    const p = cleanPos({ lat, lng });
    if (!p) return null;
    const bits = before.split(/[|\t]/).map(x => x.replace(/^[\s:;,(-]+|[\s:;,(-]+$/g, '')).filter(Boolean);
    return { ...p, name: bits[0] || '', notes: bits.slice(1).join(', '), west };
  };
  const url = /https?:\/\/\S+/.exec(s);
  if (url) {
    let u = url[0]; try { u = decodeURIComponent(u); } catch {}
    const m = /[?&](?:q|query|ll|sll|destination|daddr|coordinate|center)=(?:loc:)?(-?\d+(?:\.\d+)?),\s*\+?(-?\d+(?:\.\d+)?)/.exec(u) || /@(-?\d+\.\d+),(-?\d+\.\d+)/.exec(u);
    return m ? make(+m[1], +m[2], s.slice(0, url.index), false) : null;
  }
  s = s.replace(/[\s.,;|)]+$/, '');
  const N = `(\\d{1,3}(?:\\.\\d+)?)\\s*°?(?:\\s*(\\d{1,2}(?:\\.\\d+)?)\\s*'?(?:\\s*(\\d{1,2}(?:\\.\\d+)?)\\s*"?)?)?`, gap = '[\\s,;|/]*';
  const dms = (a, b, c) => (b >= 60 || c >= 60) ? NaN : +a + (b || 0) / 60 + (c || 0) / 3600;
  let m = new RegExp(`(?<![a-z])([NS])\\s*${N}${gap}([EW])\\s*${N}$`, 'i').exec(s);
  if (m) return make(dms(m[2], m[3], m[4]) * (/s/i.test(m[1]) ? -1 : 1), dms(m[6], m[7], m[8]) * (/w/i.test(m[5]) ? -1 : 1), s.slice(0, m.index), false);
  m = new RegExp(`(?<![\\d.])${N}\\s*([NS])${gap}${N}\\s*([EW])$`, 'i').exec(s);
  if (m) return make(dms(m[1], m[2], m[3]) * (/s/i.test(m[4]) ? -1 : 1), dms(m[5], m[6], m[7]) * (/w/i.test(m[8]) ? -1 : 1), s.slice(0, m.index), false);
  // No N or W given: a plain positive longitude is read as west, and the preview says so.
  m = /(?<![\d.])(\d{2})[°\s]\s*(\d{1,2}\.\d+)'?[\s,;]+(-?)(\d{3})[°\s]\s*(\d{1,2}\.\d+)'?$/.exec(s);
  if (m) return make(dms(m[1], m[2]), -dms(m[4], m[5]), s.slice(0, m.index), !m[3]);
  m = /(?<![\d.])(-?\d{1,2}\.\d+)°?[\s,;]+(-?\d{1,3}\.\d+)°?$/.exec(s);
  return m ? make(+m[1], +m[2] > 0 ? -m[2] : +m[2], s.slice(0, m.index).replace(/-$/, ''), +m[2] > 0) : null;
}
function readList(text) {
  const out = []; let name = '';
  for (const line of text.split(/\n/).map(x => x.trim()).filter(Boolean)) {
    const p = readCoords(line);
    if (p) { out.push({ ...p, name: p.name || name || 'Spot' }); name = ''; }
    else { if (name) out.push({ bad: name }); name = line; }
  }
  if (name) out.push({ bad: name });
  return out;
}
function previewCoords() {
  const r = readList($('k-text').value), ok = r.filter(x => !x.bad);
  $('k-preview').innerHTML = r.map(x => x.bad ? `<li class="k-closed">Could not read: ${esc(x.bad)}</li>` : `<li><b>${esc(x.name)}</b> ${esc(posStr(x))}${x.west ? ' (read as west)' : ''}</li>`).join('');
  $('k-save').disabled = !ok.length; $('k-save').textContent = ok.length > 1 ? `Save ${ok.length} spots` : 'Save';
  return ok;
}
$('k-text').oninput = previewCoords;
$('addcoords').onclick = () => { $('k-text').value = ''; previewCoords(); $('d-coords').showModal(); };
$('k-cancel').onclick = () => $('d-coords').close();
$('k').onsubmit = async e => {
  e.preventDefault();
  const list = previewCoords();
  if (!list.length) return;
  try {
    await tx('spots', 'readwrite', t => { for (const x of list) t.objectStore('spots').put({ id: uid(), updated: Date.now(), name: x.name.slice(0, 100), water: $('k-water').value, notes: x.notes, pos: { lat: x.lat, lng: x.lng }, unsure: $('k-unsure').checked }); });
    $('d-coords').close(); await load();
    map.fitBounds(list.map(x => [x.lat, x.lng]), { padding: [50, 50], maxZoom: 13 });
    toast(`Saved ${n(list.length, 'spot', 'spots')}`); keepStorage();
  } catch (err) { failed('Not saved')(err); }
};

/* ---------- spots ---------- */
let spotEd = null, spotPos = null;
function openSpot(s, p) {
  spotEd = s || null; spotPos = s ? s.pos : p;
  $('s-title').textContent = s ? 'Edit spot' : 'New spot';
  $('s-name').value = s?.name || ''; $('s-water').value = s?.water || ''; $('s-notes').value = s?.notes || '';
  $('s-pos').value = posStr(spotPos); $('s-unsure').checked = !!s?.unsure; $('s-del').hidden = !s;
  $('d-spot').showModal();
}
$('addspot').onclick = async () => { const c = map.getCenter().wrap(), z = map.getZoom(); const w = pickPoint({ lat: c.lat, lng: c.lng }); picker.setView(c, z); const p = await w; if (p) openSpot(null, p); };
$('s-move').onclick = async () => { const p = await pickPoint(spotPos); if (p) { spotPos = p; $('s-pos').value = posStr(p); } };
$('s-cancel').onclick = () => $('d-spot').close();
$('s').onsubmit = async e => {
  e.preventDefault();
  const name = $('s-name').value.trim();
  if (!name) { $('s-name').focus(); return toast('Give the spot a name.'); }
  if ($('s-pos').value !== posStr(spotPos)) {
    const p = readCoords($('s-pos').value);
    if (!p) { $('s-pos').focus(); return toast('Those coordinates could not be read.'); }
    spotPos = { lat: p.lat, lng: p.lng };
  }
  try {
    await put('spots', { unsure: $('s-unsure').checked, id: spotEd?.id || uid(), updated: Date.now(), name, water: $('s-water').value, notes: $('s-notes').value.trim(), pos: spotPos });
    $('d-spot').close(); await load(); toast('Spot saved'); keepStorage();
  } catch (err) { failed('Not saved')(err); }
};
$('s-del').onclick = async () => {
  const s = spotEd;
  try { await del('spots', s.id); $('d-spot').close(); await load(); toast('Spot deleted', () => put('spots', s).then(load).catch(failed('Could not undo'))); }
  catch (e) { failed('Not deleted')(e); }
};

/* ---------- conditions ---------- */
const TIDES = 'https://api-iwls.dfo-mpo.gc.ca/api/v1/stations/', WX = 'https://api.weather.gc.ca/collections/';
const SEA_ZONE = 'm0000065', SEA_NAME = 'West Coast Vancouver Island South';
const cond = Object.assign({ tide: {}, sea: null, g: {} }, prefs.get('cond')), trouble = {}, FRESH = 6e5;
const getJson = u => fetch(u, { signal: AbortSignal.timeout(20000) }).then(r => { if (!r.ok) throw Error(`the service answered ${r.status}`); return r.json(); });
const clock = ms => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const dayKey = ms => new Date(ms).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
const both = m => `${m.toFixed(1)} m (${(m * 3.28084).toFixed(1)} ft)`;
const stale = k => trouble[k] ? `<p class="k-closed">Could not update just now${navigator.onLine ? '' : ' because you are offline'}. Anything shown is from the last time it loaded.</p>` : '';
async function keep(key, fresh, job, force) {
  if (!force && fresh && Date.now() - fresh < FRESH && fresh <= Date.now()) return;
  try { await job(); delete trouble[key]; prefs.set('cond', cond); } catch (e) { console.warn(key, e); trouble[key] = 1; }
}
const getTide = (id, force) => keep('tide' + id, cond.tide[id]?.at, async () => {
  const iso = ms => new Date(ms).toISOString().slice(0, 19) + 'Z', now = Date.now();
  const d = await getJson(`${TIDES}${id}/data?time-series-code=wlp-hilo&from=${iso(now - 864e5)}&to=${iso(now + 28 * 864e5)}`);
  const list = d.map(x => [new Date(x.eventDate).getTime(), x.value]).filter(x => x[0] > 0 && Number.isFinite(x[1])).sort((a, b) => a[0] - b[0]);
  if (list.length < 3) throw Error('no tides returned');
  cond.tide[id] = { at: now, list };
}, force);
const getSea = force => keep('sea', cond.sea?.at, async () => {
  const p = (await getJson(`${WX}marineweather-realtime/items/${SEA_ZONE}?f=json`)).properties;
  if (p.area.value.en !== SEA_NAME) throw Error('wrong forecast area');
  const loc = k => (p[k]?.locations || []), en = x => x?.en || '';
  cond.sea = {
    at: Date.now(), issued: new Date(p.regularForecast.issuedDatetimeUTC).getTime(),
    now: loc('regularForecast').map(l => [l.weatherCondition.periodOfCoverage, l.weatherCondition.wind, l.weatherCondition.weatherVisibility].map(en)),
    waves: loc('waveForecast').map(l => en(l.weatherCondition.textSummary)),
    later: loc('extendedForecast').flatMap(l => (l.weatherCondition.forecastPeriods || []).map(f => [en(f.name), en(f.value)])),
    warn: loc('warnings').flatMap(l => (l.events || []).map(v => [en(v.name), en(v.status), en(l.name)])),
  };
}, force);
const getGauges = (list, force) => Promise.all(list.map(({ id }) => keep('g' + id, cond.g[id]?.at, async () => {
  const f = (await getJson(`${WX}hydrometric-realtime/items?f=json&STATION_NUMBER=${id}&sortby=-DATETIME&limit=600&skipGeometry=true&properties=DATETIME,LEVEL,DISCHARGE`)).features;
  // one reading an hour is plenty for the trend
  const rows = []; for (const { properties: p } of f) { const t = new Date(p.DATETIME).getTime(); if (!rows.length || rows.at(-1)[0] - t >= 36e5) rows.push([t, p.LEVEL, p.DISCHARGE]); }
  if (!rows.length) throw Error('no readings');
  cond.g[id] = { at: Date.now(), rows };
}, force)));
function tideAt(list, t) {
  const i = list.findIndex(x => x[0] > t);
  if (i < 1) return null;
  const [a, b] = [list[i - 1], list[i]];
  return { h: (a[1] + b[1]) / 2 + (a[1] - b[1]) / 2 * Math.cos(Math.PI * (t - a[0]) / (b[0] - a[0])), next: b, up: b[1] > a[1] };
}
function tidesHtml() {
  const id = $('tidest').value, now = Date.now(), live = cond.tide[id], saved = guide?.tides?.[id], covers = l => l && tideAt(l, now);
  // Live predictions first, then the yearly table carried in the guide file.
  const list = covers(live?.list) ? live.list : covers(saved) ? saved : live?.list, d = list && { list };
  const fromFile = list && list === saved, warn = fromFile ? '<p class="asof">From the yearly tide table in your guide file.</p>' : stale('tide' + id);
  if (!d) return `<h2>Tides</h2>${warn || '<p>Loading tides</p>'}`;
  const T = tideAt(d.list, now), from = new Date().setHours(0, 0, 0, 0);
  if (!T) return `<h2>Tides</h2>${warn}<p>The saved tides have run out. Connect to load more.</p>`;
  const hi = i => d.list[i][1] > (d.list[i + 1] || d.list[i - 1])[1], W = 360, H = 110, near = d.list.filter(x => Math.abs(x[0] - now) < 15 * 864e5).map(x => x[1]), top = Math.max(...near) + .3, low = Math.min(...near, 0) - .2;
  const X = t => (t - from) / 864e5 * W, Y = h => H - (h - low) / (top - low) * H, pts = [];
  for (let t = from; t <= from + 864e5; t += 9e5) { const q = tideAt(d.list, t); if (q) pts.push(`${X(t).toFixed(1)},${Y(q.h).toFixed(1)}`); }
  const days = new Map(); d.list.forEach((x, i) => { if (x[0] >= from && x[0] < from + 8 * 864e5) { const k = dayKey(x[0]); days.set(k, [...days.get(k) || [], `<span><b>${hi(i) ? 'High' : 'Low'}</b> ${esc(clock(x[0]))}<br>${both(x[1])}</span>`]); } });
  return `<h2>${T.up ? 'Rising' : 'Falling'} to ${both(T.next[1])} at ${esc(clock(T.next[0]))}</h2>${warn}
    <svg class="tide" viewBox="0 0 ${W} ${H + 18}" role="img" aria-label="Today's tide curve"><polygon points="${X(from)},${H} ${pts.join(' ')} ${W},${H}"/><line x1="${X(now)}" x2="${X(now)}" y1="0" y2="${H}"/><circle cx="${X(now)}" cy="${Y(T.h)}" r="5"/>${[[0, '12 am'], [6, '6 am'], [12, 'Noon'], [18, '6 pm']].map(([h, t]) => `<text x="${h / 24 * W + 2}" y="${H + 14}">${t}</text>`).join('')}</svg>
    <dl class="days">${[...days].map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${v.join('')}</dd></div>`).join('')}</dl>
    <p class="hint">Official predictions from the Canadian Hydrographic Service, in heights above chart datum. Wind and pressure can shift them. The curve is drawn between the official highs and lows. They work offline once loaded.</p>`;
}
function seaHtml() {
  const s = cond.sea, head = '<h2>Marine forecast</h2>';
  if (!s) return head + (stale('sea') || '<p>Loading the forecast</p>');
  const old = Date.now() - s.issued > 12 * 36e5;
  return `${head}<p class="asof">${SEA_NAME}, issued ${esc(fmt(s.issued))}</p>${stale('sea')}${old ? '<p class="warn">This forecast is more than 12 hours old. Get a current one before you go out.</p>' : ''}
    ${s.warn.map(([a, b, c]) => `<p class="${/ended/i.test(b) ? 'asof' : 'warn'}">${esc(a)}${b ? ': ' + esc(b.toLowerCase()) : ''}${c ? ` (${esc(c)})` : ''}</p>`).join('')}
    ${s.now.map(([p, w, v]) => `<h3>${esc(p)}</h3><p><b>Wind:</b> ${esc(w)}</p><p><b>Weather:</b> ${esc(v)}</p>`).join('')}
    ${s.waves.map(w => `<p><b>Waves:</b> ${esc(w)}</p>`).join('')}
    ${s.later.map(([d, t]) => `<h3>${esc(d)}</h3><p>${esc(t)}</p>`).join('')}
    <p class="hint">From Environment and Climate Change Canada. This feed is marked experimental, so check the marine radio forecast before heading offshore.</p>`;
}
function gaugeHtml(g) {
  const d = cond.g[g.id], bad = trouble['g' + g.id];
  if (!d) return `<div class="gauge"><b>${esc(g.name)}</b><p>${bad ? 'Could not load this gauge.' : 'Loading'}</p></div>`;
  const [t, lv, q] = d.rows[0], ago = h => { const r = d.rows.find(x => t - x[0] >= h * 36e5 - 6e5); return r && t - r[0] < (h + 3) * 36e5 ? r : null; }, y = ago(24);
  const ch = y && lv != null && y[1] != null ? lv - y[1] : null;
  const trend = ch == null ? '' : Math.abs(ch) < .02 ? 'Steady over 24 hours' : `${ch > 0 ? 'Up' : 'Down'} ${Math.abs(ch).toFixed(2)} m in 24 hours`;
  const v = d.rows.map(r => r[1]).filter(x => x != null), a = Math.min(...v), b = Math.max(...v), pad = Math.max(.05, (b - a) * .1), last = d.rows.at(-1)[0];
  const line = d.rows.filter(r => r[1] != null).map(r => `${((r[0] - last) / (t - last || 1) * 120).toFixed(1)},${(36 - (r[1] - a + pad) / (b - a + 2 * pad) * 36).toFixed(1)}`).join(' ');
  return `<div class="gauge"><div><b>${esc(g.name)}</b><p>${lv == null ? '' : lv.toFixed(2) + ' m'}${q == null ? '' : `${lv == null ? '' : ', '}${q < 10 ? q.toFixed(1) : Math.round(q)} m³/s`}</p>${trend ? `<p class="size">${trend}</p>` : ''}<p class="hint">Read ${esc(fmt(t))}${Date.now() - t > 6 * 36e5 ? ', so it may be out of date' : ''}</p></div><svg viewBox="0 0 120 36" aria-hidden="true"><polyline points="${line}"/></svg></div>`;
}
const allGauges = () => guide ? guide.rivers.flatMap(r => r.gauges || []) : [];
function renderCond() {
  $('tides').innerHTML = tidesHtml(); $('sea').innerHTML = seaHtml();
  const g = allGauges();
  $('gauges').innerHTML = '<h2>River levels</h2>' + (g.length ? g.map(gaugeHtml).join('') + '<p class="hint">Live gauges from the Water Survey of Canada. Readings are provisional. The line shows about two days. A level only means something compared with the same gauge on another day.</p>' : '<p>Load your guide in Backup to see gauges for its rivers.</p>');
}
async function openCond(force) {
  renderCond();
  $('refresh').disabled = true;
  await Promise.all([getTide($('tidest').value, force), getSea(force), getGauges(allGauges(), force)].map(p => p.then(renderCond)));
  $('refresh').disabled = false;
}
$('tidest').value = prefs.get('station') || $('tidest').value;
if (!$('tidest').value) $('tidest').selectedIndex = 0;
$('tidest').onchange = () => { prefs.set('station', $('tidest').value); openCond(); };
$('refresh').onclick = () => openCond(true);

/* ---------- backup ---------- */
let bk = null;
function renderBackup() {
  const t = prefs.get('lastBackup');
  const since = [...catches, ...spots].filter(x => x.updated > (t || 0)).length;
  $('lastbk').textContent = !catches.length && !spots.length ? 'Nothing to back up yet.'
    : t ? `Last backup ${fmt(t)}. ${since ? `${since} ${since === 1 ? 'entry' : 'entries'} added or changed since.` : 'Everything here is included.'}` : 'You have not made a backup yet.';
  $('mkbk').disabled = !catches.length && !spots.length;
}
const toData = b => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(r.error); r.readAsDataURL(b); });
$('mkbk').onclick = async () => {
  $('mkbk').disabled = true;
  try {
    const at = Date.now(), parts = [`{"app":"catchlog","version":1,"guide":${JSON.stringify(guide)},"spots":${JSON.stringify(spots)},"catches":[`];
    for (const [i, c] of catches.entries()) parts.push((i ? ',' : '') + JSON.stringify({ ...c, photo: c.photo ? await toData(c.photo) : null }));
    parts.push(']}');
    bk = { at, file: new File(parts, `catch-log-${localInput(at).slice(0, 10)}.json`, { type: 'application/json' }) };
    $('savebk').textContent = `Save backup file (${(bk.file.size / 1e6).toFixed(1)} MB)`;
    $('mkbk').hidden = true; $('savebk').hidden = false;
  } catch (e) { failed('Backup not created')(e); }
  $('mkbk').disabled = false;
};
// A second tap is needed because phones only open the save sheet straight from a tap.
$('savebk').onclick = async () => {
  let shared = false;
  if (navigator.canShare?.({ files: [bk.file] })) {
    try { await navigator.share({ files: [bk.file] }); shared = true; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  if (!shared) {
    const a = document.createElement('a'), u = URL.createObjectURL(bk.file);
    a.href = u; a.download = bk.file.name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 60000);
  }
  prefs.set('lastBackup', bk.at); bk = null;
  $('mkbk').hidden = false; $('savebk').hidden = true; renderBackup();
  toast('Check the file is where you saved it, ideally somewhere off this phone.');
};

const str = (v, n = 4000) => typeof v === 'string' ? v.slice(0, n) : '';
const oneOf = (v, a) => a.includes(v) ? v : a[0];
const num = v => Number.isFinite(v) && v > 0 ? v : null;
function cleanPos(p) {
  if (!p || !Number.isFinite(p.lat) || !Number.isFinite(p.lng) || Math.abs(p.lat) > 90 || Math.abs(p.lng) > 180) return null;
  return { lat: p.lat, lng: p.lng, ...(num(p.acc) && { acc: p.acc }) };
}
async function cleanCatch(c) {
  if (!str(c?.id) || !Number.isFinite(c.when)) return null;
  let photo = null;
  if (/^data:image\/jpeg;base64,/.test(c.photo)) photo = new Blob([Uint8Array.from(atob(c.photo.slice(23)), x => x.charCodeAt(0))], { type: 'image/jpeg' });
  return { id: str(c.id, 80), updated: num(c.updated) || 1, when: c.when, photo, pos: cleanPos(c.pos), spotId: str(c.spotId, 80), species: str(c.species, 100), lure: str(c.lure, 100), notes: str(c.notes), len: num(c.len), wt: num(c.wt), lenU: oneOf(c.lenU, ['cm', 'in']), wtU: oneOf(c.wtU, ['kg', 'lb']), water: oneOf(c.water, ['', 'fresh', 'salt']), kept: oneOf(c.kept, ['', 'kept', 'released']) };
}
function cleanSpot(s) {
  const p = cleanPos(s?.pos);
  return p && str(s.id) && str(s.name) ? { id: str(s.id, 80), updated: num(s.updated) || 1, name: str(s.name, 100), water: oneOf(s.water, ['', 'fresh', 'salt']), notes: str(s.notes), pos: p, unsure: s.unsure === true } : null;
}
const point = a => Array.isArray(a) && a.length === 2 && cleanPos({ lat: a[0], lng: a[1] }) ? [a[0], a[1]] : undefined;
function cleanGuide(g) {
  if (g?.app !== 'catchlog-guide' || g.version !== 1) return null;
  const list = a => Array.isArray(a) ? a : [], strs = a => list(a).map(x => str(x)), date = s => /^\d{4}-\d\d-\d\d$/.test(s) ? s : null;
  const out = {
    app: g.app, version: 1, asOf: date(g.asOf), expires: date(g.expires), note: str(g.note),
    rivers: list(g.rivers).map(r => ({
      name: str(r.name), area: str(r.area), ...(/^https:\/\//.test(r.rules?.url) && { rules: { text: str(r.rules.text), url: str(r.rules.url) } }),
      gauges: list(r.gauges).filter(x => /^\d\d[A-Z]{2}\d{3}$/.test(x?.id)).map(x => ({ id: x.id, name: str(x.name) })), status: strs(r.status),
      parts: list(r.parts).map(p => ({
        title: str(p.title), numbered: p.numbered === true, notes: strs(p.notes), facts: list(p.facts).map(f => [str(f[0]), str(f[1])]),
        ...(p.timing && { timing: { first: str(p.timing.first), best: str(p.timing.best), tails: str(p.timing.tails), sure: str(p.timing.sure) } }),
        spots: list(p.spots).filter(cleanSpotPos).map(s => ({ name: str(s.name), lat: s.lat, lng: s.lng, text: str(s.text), kind: oneOf(s.kind, ['fish', 'limit', 'closed', 'info']), dist: str(s.dist), type: str(s.type), park: point(s.park), to: point(s.to) })),
      })),
    })),
    tides: Object.fromEntries(Object.entries(g.tides || {}).filter(([k]) => /^[0-9a-f]{24}$/.test(k)).map(([k, v]) => [k, list(v).filter(x => Number.isFinite(x?.[0]) && Number.isFinite(x?.[1])).map(x => [x[0], x[1]])])),
    extra: list(g.extra).map(e => ({ title: str(e.title), items: strs(e.items), ...(e.table && { table: { head: strs(e.table.head), rows: list(e.table.rows).map(strs) } }) })),
  };
  return out.asOf && out.expires && out.rivers.length ? out : null;
}
const cleanSpotPos = s => !!cleanPos(s);
$('restore').onchange = async e => {
  const file = e.target.files[0]; e.target.value = '';
  if (!file) return;
  try {
    let d; try { d = JSON.parse(await file.text()); } catch {}
    if (d?.app === 'catchlog-depths') {
      const p = cleanPack(d); if (!p) throw Error('the depth file is damaged');
      await usePack(p); toast('Loaded your private depth file. Open the Map to see it.'); return;
    }
    if (d?.app === 'catchlog-guide') d = { app: 'catchlog', version: d.version, guide: d, catches: [], spots: d.spots || [] };
    const g = cleanGuide(d?.guide), useGuide = g && !(guide && guide.asOf > g.asOf);
    if (d?.app !== 'catchlog' || d.version !== 1 || !Array.isArray(d.catches) || !Array.isArray(d.spots)) throw Error('this is not a Catch Log backup');
    const inC = [], inS = d.spots.map(cleanSpot);
    for (const c of d.catches) inC.push(await cleanCatch(c));
    const bad = [...inC, ...inS].filter(x => !x).length;
    const newer = (list, have) => list.filter(x => x && !(have.find(h => h.id === x.id)?.updated >= x.updated));
    const c = newer(inC, catches), s = newer(inS, spots);
    await tx(['catches', 'spots', 'guide'], 'readwrite', t => { if (useGuide) t.objectStore('guide').put({ id: 'guide', data: g }); c.forEach(x => t.objectStore('catches').put(x)); s.forEach(x => t.objectStore('spots').put(x)); });
    await load();
    toast(`${useGuide ? `Loaded the guide with ${n(g.rivers.length, 'place', 'places')}. ` : ''}Restored ${n(c.length, 'catch', 'catches')} and ${n(s.length, 'spot', 'spots')}.${bad ? ` ${bad} damaged entries were skipped.` : ''}`);
  } catch (err) { failed('Nothing restored')(err); }
};

async function keepStorage() {
  let ok = false;
  try { ok = await navigator.storage.persisted() || await navigator.storage.persist(); } catch {}
  $('persist').textContent = ok ? 'This browser has agreed not to clear your log automatically.' : 'This browser may clear your log if space runs low or the app goes unused. Add the app to your home screen and keep backups.';
}

show('log');
load().then(() => { if (prefs.get('draft')) openCatch(); }).catch(e => { $('list').innerHTML = '<div class="empty"><h2>Storage is not available</h2><p>This browser will not let the app save. Private browsing can cause this.</p></div>'; console.error(e); });
keepStorage();
tx('guide', 'readonly', t => t.objectStore('guide').get('depths')).then(r => { pack ||= r?.data || null; renderPack(); }).catch(console.error);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(console.error);
}
