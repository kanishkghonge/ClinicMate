/* MedCortico prescription pad – vanilla JS, all data stored on-device in IndexedDB.
   General mode + speciality modes (specs.js). FHIR R4 copy of everything (fhir.js). */
(() => {
'use strict';
const SP = window.SPECS, FM = window.FHIRMAP;
const APP_V = (() => { try { return new URL(document.currentScript.src).searchParams.get('v') || 'dev'; } catch { return 'dev'; } })();
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const el = (tag, attrs = {}, html) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); if (html != null) e.innerHTML = html; return e; };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = s => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
const digits = s => String(s ?? '').replace(/\D/g, '');
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const today = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const fmtDate = iso => { if (!iso) return ''; const [y, m, d] = iso.split('-'); return `${d}/${m}/${y}`; };
const debounce = (fn, ms) => { let t; const f = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; f.flush = (...a) => { clearTimeout(t); return fn(...a); }; return f; };
const fmtPhone = p => { const d = digits(p); return d.length === 10 ? d.slice(0, 5) + ' ' + d.slice(5) : p || ''; };
const uniq = a => { const s = new Set(); return a.filter(x => { const k = norm(x); if (!k || s.has(k)) return false; s.add(k); return true; }); };
// Age is kept as a birth date (exact, or estimated from an age typed on a given day), so it goes up every year.
const ageOn = (dob, on = today()) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob || '')) return '';
  const [y, m, d] = dob.split('-').map(Number), [Y, M, D] = (on || today()).split('-').map(Number);
  const a = Y - y - (M < m || (M === m && D < d) ? 1 : 0);
  return a >= 0 && a < 130 ? String(a) : '';
};
const dobFromAge = (age, on = today()) => {
  const s = String(age ?? '').trim(); if (!/^\d{1,3}$/.test(s) || +s >= 130) return '';
  const md = on.slice(5) === '02-29' ? '02-28' : on.slice(5);
  return String(+on.slice(0, 4) - +s).padStart(4, '0') + '-' + md;
};
const ageOf = (p, on) => (p?.dob && ageOn(p.dob, on)) || p?.age || '';
function setAge(p, age, on = today()) {
  age = String(age ?? '').trim(); if (!age || age === ageOf(p, on)) return;
  const d = dobFromAge(age, on);
  if (d) { p.dob = d; p.dobEst = true; } else { delete p.dob; delete p.dobEst; }
  p.age = ageOf(p) || age;
}
function toast(msg, ms = 2600) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), ms); }

/* ---------------- IndexedDB ---------------- */
// STORES = the app's own records (these go into backups). The 'fhir' store holds the same data as FHIR R4
// resources, written in the SAME transaction as every patient, prescription and settings save.
const STORES = ['terms', 'meddef', 'patients', 'rx', 'kv'];
const FHIR_V = FM ? 'm' + FM.MAP_V : '';
let INST = ''; // per-install id, namespaces Practitioner/Organization ids on shared FHIR servers
const fctx = () => ({ inst: INST, specs: SP, tempUnit: settings.tempUnit, footer: settings.footer });
const fhirOf = {
  patients: v => ({ grp: 'pt:' + v.id, res: FM.patientResources(v, fctx()) }),
  rx: v => ({ grp: 'rx:' + v.id, res: FM.rxResources(normRx(v), fctx()) }),
  kv: v => v.k === 'settings' ? { grp: 'settings', res: FM.settingsResources({ ...SETTINGS_DEFAULT, ...v.v }, fctx()) } : null
};
// Removed resources are remembered as tombstones in the fhir store (key "gone:Type/id", grp "gone") once this
// device has sent anything to a FHIR server, so the next send deletes them there too.
const GONE = 'gone';
const isGone = r => r.grp === GONE;
const fhirGrp = { patients: k => 'pt:' + k, rx: k => 'rx:' + k };
const DB = {
  db: null,
  open() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('clinicmate', 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        d.createObjectStore('terms', { keyPath: 'k' });
        d.createObjectStore('meddef', { keyPath: 'k' });
        d.createObjectStore('patients', { keyPath: 'id' });
        d.createObjectStore('rx', { keyPath: 'id' }).createIndex('patientId', 'patientId');
        d.createObjectStore('kv', { keyPath: 'k' });
        d.createObjectStore('fhir', { keyPath: 'key' }).createIndex('grp', 'grp');
      };
      r.onblocked = () => toast('Updating storage – please close other tabs of this app');
      r.onsuccess = () => {
        this.db = r.result;
        this.db.onversionchange = () => { this.db.close(); this.db = null; toast('App updated in another tab – reloading'); setTimeout(() => location.reload(), 800); };
        res();
      };
      r.onerror = () => rej(r.error);
    });
  },
  req(store, mode, fn) {
    return new Promise((res, rej) => {
      if (!this.db) return res(undefined);
      const stores = mode === 'readwrite' && FM && fhirOf[store] ? [store, 'fhir'] : store;
      const tx = this.db.transaction(stores, mode); const r = fn(tx.objectStore(store), tx);
      tx.oncomplete = () => res(r && r.result); tx.onerror = () => rej(tx.error);
      tx.onabort = () => rej(tx.error || new Error('Storage full or unavailable'));
    });
  },
  track: false, // true once anything was sent to a FHIR server
  bury(fs, key, mock) { if (this.track) fs.put({ key: 'gone:' + key, grp: GONE, gone: key, mock: !!mock }); },
  mirror(tx, s, v) {
    if (!FM || !fhirOf[s]) return;
    let m;
    try { m = fhirOf[s](v); } catch (e) { console.error('FHIR mapping failed', e); this.fhirBroken = true; return; }
    if (!m) return;
    const fs = tx.objectStore('fhir'), keep = new Set(m.res.map(FM.keyOf));
    const old = fs.index('grp').getAllKeys(m.grp);
    old.onsuccess = () => old.result.forEach(k => { if (!keep.has(k)) { fs.delete(k); this.bury(fs, k, v.mock); } });
    m.res.forEach(resource => { const key = FM.keyOf(resource); fs.put({ key, grp: m.grp, resource }); fs.delete('gone:' + key); });
  },
  unmirror(tx, s, k) {
    if (!FM || !fhirGrp[s]) return;
    const fs = tx.objectStore('fhir'), old = fs.index('grp').getAll(fhirGrp[s](k));
    old.onsuccess = () => old.result.forEach(r => { fs.delete(r.key); this.bury(fs, r.key, FM.isMock(r.resource)); });
  },
  get(s, k) { return this.req(s, 'readonly', o => o.get(k)); },
  all(s) { return this.req(s, 'readonly', o => o.getAll()).then(r => r || []); },
  put(s, v) { return this.req(s, 'readwrite', (o, tx) => { const r = o.put(v); this.mirror(tx, s, v); return r; }); },
  del(s, k) { return this.req(s, 'readwrite', (o, tx) => { const r = o.delete(k); this.unmirror(tx, s, k); return r; }); },
  putMany(s, list) { return this.req(s, 'readwrite', (o, tx) => { list.forEach(v => { o.put(v); this.mirror(tx, s, v); }); }); },
  async rebuildFhir() {
    if (!FM || !this.db) return;
    this.fhirBroken = false;
    // What the server may hold from before (old ids, earlier tombstones): anything not rebuilt is deleted there on the next send.
    const before = this.track ? await this.all('fhir') : [];
    await new Promise((res, rej) => {
      const tx = this.db.transaction(['fhir', 'patients', 'rx', 'kv'], 'readwrite');
      tx.objectStore('fhir').clear();
      const s = tx.objectStore('kv').get('settings');
      s.onsuccess = () => this.mirror(tx, 'kv', s.result || { k: 'settings', v: {} });
      for (const st of ['patients', 'rx']) {
        const c = tx.objectStore(st).openCursor();
        c.onsuccess = () => { const cur = c.result; if (!cur) return; this.mirror(tx, st, cur.value); cur.continue(); };
      }
      tx.oncomplete = res; tx.onerror = () => rej(tx.error);
    });
    if (before.length) {
      const now = new Set(await this.req('fhir', 'readonly', o => o.getAllKeys()));
      const lost = before.filter(r => isGone(r) ? !now.has(r.gone) : !now.has(r.key));
      await this.req('fhir', 'readwrite', o => lost.forEach(r => this.bury(o, isGone(r) ? r.gone : r.key, isGone(r) ? r.mock : FM.isMock(r.resource))));
    }
    if (!this.fhirBroken) await this.kvSet('fhirV', FHIR_V + ':' + INST);
  },
  byIndex(s, idx, k) { return this.req(s, 'readonly', o => o.index(idx).getAll(k)).then(r => r || []); },
  async kvGet(k, d) { const r = await this.get('kv', k); return r ? r.v : d; },
  kvSet(k, v) { return this.put('kv', { k, v }); },
  count(s) { return this.req(s, 'readonly', o => o.count()).then(n => n || 0); }
};

/* ---------------- Settings ---------------- */
const SETTINGS_DEFAULT = {
  mode: 'general', modeChosen: false, extraPanels: [],
  name: '', qual: '', spec: '', reg: '', council: '', clinic: '', address: '', timings: '', phone: '', email: '', website: '',
  footer: 'In case of emergency, contact the nearest hospital or call 112.',
  logo: '', signature: '', printExam: true, printHist: false, printVitals: true, printHopi: true, tempUnit: 'F',
  fhirUrl: '', fhirAuto: false, idPrefix: '',
  fuMsg: 'Namaste {name}, this is a reminder from {clinic}: your follow-up visit is due on {date}. Please call {phone} to confirm a time.'
};
let settings = { ...SETTINGS_DEFAULT };
const saveSettings = debounce(() => DB.kvSet('settings', settings), 300);
const specOf = id => SP.SPECS[id] || SP.SPECS.general;
const specIcon = id => `<svg class="si" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${specOf(id).icon}</svg>`;

/* ---------------- Learned terms ---------------- */
const learned = new Map();
let meddef = new Map();
function learnedFor(f) { if (!learned.has(f)) learned.set(f, new Map()); return learned.get(f); }
function learn(f, term) {
  term = String(term ?? '').replace(/\s+/g, ' ').trim();
  if (!term || term.length > 200) return;
  const m = learnedFor(f), key = norm(term);
  const rec = m.get(key) || { k: f + '|' + key, f, t: term, n: 0 };
  rec.n += 1; rec.t = term; rec.last = Date.now();
  m.set(key, rec); DB.put('terms', rec).catch(() => {});
}
const learnedTop = (f, n) => [...learnedFor(f).values()].sort((a, b) => b.n - a.n).slice(0, n).map(r => r.t);

/* ---------------- Suggestion sources ---------------- */
// Ranking: your own learned terms › this speciality's curated list › general curated list › MC database.
const fmtMed = ([g, strengths, form]) => strengths.map(st => `${/^[A-Za-z]{2,4}$/.test(form) ? form + '.' : form} ${g}${st ? ' ' + st : ''}`);
const curatedCache = new Map();
function curated(field, specId) {
  const key = field + '|' + specId;
  if (curatedCache.has(key)) return curatedCache.get(key);
  const s = specOf(specId), g = SP.SPECS.general, B = SP.BASE;
  const adv = x => Object.values(x.adviceGroups || {}).flat();
  const L = {
    cc: [s.complaints, g.complaints], dx: [s.dx, g.dx], med: [(s.meds || []).flatMap(fmtMed), g.meds.flatMap(fmtMed)],
    ix: [s.ix, g.ix], adv: [adv(s), adv(g)], proc: [s.procedures, g.procedures], hopi: [s.hopi || B.hopi, B.hopi],
    past: [s.pastHistory || B.pastHistory, B.pastHistory], family: [s.familyHistory || B.familyHistory, B.familyHistory],
    personal: [s.personalHistory || B.personalHistory, B.personalHistory], prevmeds: [[], []], dur: [B.durations, []],
    instr: [s.instructions || B.instructions, B.instructions], alg: [B.allergies, []]
  }[field] || [[], []];
  const out = [L[0] || [], specId === 'general' ? [] : (L[1] || [])];
  curatedCache.set(key, out);
  return out;
}
const loadJSON = url => fetch(url).then(r => r.ok ? r.json() : []).catch(() => []);
const dbLists = { cc: [], ix: [], adv: [] };
loadJSON('data/complaints.json').then(d => dbLists.cc = d);
loadJSON('data/investigations.json').then(d => dbLists.ix = d);
loadJSON('data/advice.json').then(d => dbLists.adv = d);

const shards = {};
const composition = new Map();
function shardKey(q) { const c = norm(q)[0]; return c && /[a-z]/.test(c) ? c : '0'; }
function getShard(kind, q) { // kind: meds | dx | px
  const k = kind + '/' + shardKey(q);
  if (!shards[k]) {
    shards[k] = loadJSON(`data/${k}.json`).then(d => {
      const list = kind === 'meds' ? (d.m || []).map(([t, gi]) => ({ t, c: gi != null ? d.g[gi] : '' })) : (Array.isArray(d) ? d : []).map(([t, code]) => ({ t, code }));
      return { list, low: list.map(e => norm(e.t)) };
    });
    if (kind === 'meds') {
      $('#med-db-status').textContent = 'Searching MC medicine database…';
      shards[k].then(s => { $('#med-db-status').textContent = s.list.length ? '' : 'Medicine database unavailable offline – your own and curated lists still work.'; });
    }
  }
  return shards[k];
}
let brands = { id: '', list: [] };
async function brandsFor(specId) {
  const s = specOf(specId);
  if (!s.brands) return [];
  if (brands.id !== specId) { brands = { id: specId, list: [] }; const d = await loadJSON(s.brands); if (brands.id === specId) brands.list = d.map(([t, c]) => ({ t, c, tl: norm(t), cl: norm(c) })); }
  return brands.list;
}

/* ---------------- Ranking ---------------- */
const SPLIT = /[\s\-\/(),.+;:]+/;
function matchLevel(tl, q, toks) {
  if (tl.startsWith(q)) return 3;
  const words = tl.split(SPLIT);
  if (toks.every(t => words.some(w => w.startsWith(t)))) return 2;
  if (q.length >= 3 && tl.includes(q)) return 1;
  return 0;
}
const TAGS = { mine: 'yours', sp: '', gen: 'general', db: 'MC db', sct: 'SNOMED' };
async function search(field, query, limit = 8) {
  const q = norm(query); if (!q) return [];
  const specId = curSpecId();
  const toks = q.split(SPLIT).filter(Boolean);
  const out = new Map();
  const add = (t, tag, base, n = 0, tl = norm(t), extra = {}, m = matchLevel(tl, q, toks)) => {
    if (!m) return;
    const sc = base + m * 300 + Math.min(n, 60) * 4 - t.length * 0.3;
    const prev = out.get(tl); if (!prev || prev.sc < sc) out.set(tl, { t, tag, sc, c: extra.c || prev?.c || '', code: extra.code || prev?.code || '' });
  };
  for (const r of learnedFor(field).values()) add(r.t, 'mine', 10000, r.n, undefined, { c: field === 'med' ? (meddef.get(norm(r.t))?.comp || '') : '' });
  const [own, gen] = curated(field, specId);
  own.forEach(t => add(t, 'sp', 6000));
  gen.forEach(t => add(t, 'gen', 4000));
  const dbl = dbLists[field];
  if (dbl) for (const t of dbl) { add(t, 'db', 1000); if (out.size > 200) break; }
  const scan = async (kind, tag, max) => {
    const sh = await getShard(kind, q); let hits = 0;
    for (let i = 0; i < sh.low.length && hits < max; i++) {
      const tl = sh.low[i];
      if (tl.startsWith(q) || (toks.length > 1 && matchLevel(tl, q, toks) >= 2) || (q.length >= 4 && toks.length === 1 && tl.includes(' ' + q))) { add(sh.list[i].t, tag, 1000, 0, tl, sh.list[i]); hits++; }
    }
  };
  if (field === 'med') {
    for (const b of await brandsFor(specId)) {
      let m = matchLevel(b.tl, q, toks);
      if (!m && q.length >= 3) { const mc = matchLevel(b.cl, q, toks); if (mc) m = Math.max(1, mc - 1); }
      if (m) add(b.t, 'sp', 4500, 0, b.tl, { c: b.c }, m);
    }
    await scan('meds', 'db', 60);
  }
  if (field === 'dx' || field === 'cc') await scan('dx', 'sct', field === 'dx' ? 40 : 15);
  if (field === 'proc') await scan('px', 'sct', 40);
  const res = [...out.values()].sort((a, b) => b.sc - a.sc).slice(0, limit);
  res.forEach(r => r.c && composition.set(norm(r.t), r.c));
  return res;
}
function highlight(t, q) {
  const toks = norm(q).split(SPLIT).filter(Boolean).sort((a, b) => b.length - a.length);
  if (!toks.length) return esc(t);
  const re = new RegExp('(^|[\\s\\-/(),.+;:])(' + toks.map(x => esc(x).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'gi');
  return esc(t).replace(re, (m, a, b) => `${a}<mark>${b}</mark>`);
}

/* ---------------- Autocomplete ---------------- */
function attachAC(input, { field, source, onPick, allowAdd = true, mount, showOnFocus = false, keepFocus = true }) {
  const ul = el('ul', { class: 'sugg', role: 'listbox' }); ul.hidden = true;
  (mount || input.parentElement).appendChild(ul);
  let items = [], active = -1, seq = 0, shownFor = null;
  source = source || (q => search(field, q));
  const close = () => { ul.hidden = true; active = -1; };
  const render = (q) => {
    const typed = input.value.trim();
    const exact = items.some(i => norm(i.t) === norm(typed));
    const rows = items.map((it, i) => `<li data-i="${i}" role="option"><span class="lt">${it.label || highlight(it.t, q)}${it.c ? `<small class="comp">${highlight(it.c, q)}</small>` : ''}</span>${it.tag && TAGS[it.tag] !== '' ? `<span class="tag ${it.tag}">${TAGS[it.tag] ?? it.tag}</span>` : ''}</li>`);
    if (allowAdd && typed && !exact) rows.push(`<li class="add" data-i="add">＋ Add “${esc(typed)}”</li>`);
    ul.innerHTML = rows.join(''); ul.hidden = !rows.length; active = -1;
  };
  const refresh = async () => {
    const q = input.value; const my = ++seq;
    if (!q.trim()) { if (showOnFocus && document.activeElement === input) { items = await source(''); if (my === seq) render(''); } else close(); return; }
    const r = await source(q); if (my !== seq) return;
    items = r; render(q); shownFor = q;
  };
  const setActive = (i) => { const lis = [...ul.children]; active = i; lis.forEach((li, j) => li.classList.toggle('active', j === active)); lis[active]?.scrollIntoView({ block: 'nearest' }); };
  const deb = debounce(refresh, 70);
  const pick = (i) => {
    const typed = input.value.trim();
    const it = i === 'add' ? { t: typed, tag: 'new' } : items[i];
    if (!it || !it.t) return;
    close(); onPick(it.t, it);
    if (!keepFocus) input.blur();
  };
  input.addEventListener('input', deb);
  input.addEventListener('focus', () => { if (showOnFocus || input.value) refresh(); });
  input.addEventListener('blur', () => setTimeout(close, 150));
  input.addEventListener('keydown', async e => {
    const lis = [...ul.children];
    if (e.key === 'ArrowDown' && !ul.hidden) { e.preventDefault(); setActive(Math.min(active + 1, lis.length - 1)); }
    else if (e.key === 'ArrowUp' && !ul.hidden) { e.preventDefault(); setActive(Math.max(active - 1, 0)); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      if (active >= 0 && lis[active]) return pick(lis[active].dataset.i);
      if (!input.value.trim()) return;
      if (shownFor !== input.value) { await refresh(); if (items.length && norm(items[0].t) !== norm(input.value)) return setActive(0); }
      pick('add');
    } else if (e.key === 'Escape') close();
  });
  ul.addEventListener('pointerdown', e => e.preventDefault());
  ul.addEventListener('click', e => { const li = e.target.closest('li'); if (li) pick(li.dataset.i); });
  return { close, refresh };
}

/* ================================================================
   SETTINGS UI
   ================================================================ */
function letterheadHTML(s, preview) {
  const title = s.clinic || s.name;
  const sub = [s.clinic && s.name, s.qual, s.spec].filter(Boolean).map(esc).join(' · ');
  return `<div class="lh">
    <div class="lh-side">${s.logo ? `<img class="lh-logo" src="${s.logo}" alt="">` : ''}</div>
    <div class="lh-mid">${title ? `<h1>${esc(title)}</h1>` : preview ? '<h1 class="lh-ph">Your clinic name</h1>' : ''}${sub ? `<div class="lh-sub">${sub}</div>` : ''}${s.timings ? `<div class="lh-tm">${esc(s.timings)}</div>` : ''}</div>
    <div class="lh-side"></div>
  </div>`;
}
function signatureHTML(s) {
  return `<div class="sig"><div>${s.signature ? `<img src="${s.signature}" alt="">` : '<div class="sig-space"></div>'}
    ${s.name ? `<div class="sig-name">${esc(s.name)}</div>` : ''}${s.spec || s.qual ? `<div class="sig-meta">${esc([s.qual, s.spec].filter(Boolean).join(', '))}</div>` : ''}
    ${s.reg ? `<div class="sig-meta">Reg. No.: ${esc(s.reg)}${s.council ? ` (${esc(s.council)})` : ''}</div>` : ''}</div></div>`;
}
function footerHTML(s) {
  const contact = [s.address && esc(s.address).replace(/\n/g, ', '), s.phone && esc(s.phone), s.email && esc(s.email), s.website && esc(s.website)].filter(Boolean);
  if (!s.footer && !s.clinic && !contact.length) return '';
  return `<div class="pfoot">
    ${s.footer ? `<div class="pf-note"><b>Note</b> — ${esc(s.footer)}</div>` : ''}
    ${s.clinic || contact.length ? `<div class="pf-org">${s.clinic ? `<b>${esc(s.clinic)}</b>` : ''}${contact.length ? `<div>${contact.join(' · ')}</div>` : ''}</div>` : ''}
  </div>`;
}
function renderLhPreview() { $('#lh-preview').innerHTML = `<div class="paper mini${innerWidth < 640 ? ' compact' : ''}">${letterheadHTML(settings, true)}${signatureHTML(settings)}${footerHTML(settings)}</div>`; renderImgSlots(); }
function renderImgSlots() {
  $('#logo-slot').innerHTML = settings.logo ? `<img src="${settings.logo}" alt="Logo">` : '<span>No logo</span>';
  $('#sig-slot').innerHTML = settings.signature ? `<img src="${settings.signature}" alt="Signature">` : '<span>No signature</span>';
  $('#logo-del').hidden = !settings.logo; $('#sig-del').hidden = !settings.signature;
}
function fillSettingsForm() {
  $$('#scr-settings [data-s]').forEach(i => { const k = i.dataset.s; if (i.type === 'checkbox') i.checked = !!settings[k]; else i.value = settings[k] ?? ''; });
  renderLhPreview(); renderSpecGrid($('#spec-grid')); renderExtraPanels(); renderFhirState();
  $('#spec-now').textContent = settings.modeChosen ? specOf(settings.mode).label : 'Not chosen';
}
$$('#scr-settings [data-s]').forEach(i => i.addEventListener(i.type === 'checkbox' || i.tagName === 'SELECT' ? 'change' : 'input', () => {
  settings[i.dataset.s] = i.type === 'checkbox' ? i.checked : i.value; saveSettings(); renderLhPreview();
  if (i.dataset.s === 'fhirUrl') renderFhirState();
}));

// Speciality picker (settings + first run on home)
function renderSpecGrid(box, compact) {
  box.innerHTML = SP.ORDER.map(id => { const s = SP.SPECS[id]; return `<button type="button" class="spec-btn${settings.mode === id && settings.modeChosen ? ' on' : ''}" data-id="${id}">
    <span class="spec-ico">${specIcon(id)}</span><span class="spec-txt"><b>${esc(s.label)}</b>${compact ? '' : `<small>${esc(s.desc)}</small>`}</span></button>`; }).join('');
}
async function setMode(id) {
  const prev = specOf(settings.mode);
  settings.mode = id; settings.modeChosen = true;
  const s = specOf(id);
  if (s.footer && (!settings.footer || settings.footer === SETTINGS_DEFAULT.footer || settings.footer === prev.footer)) settings.footer = s.footer;
  if (!s.footer && prev.footer && settings.footer === prev.footer) settings.footer = SETTINGS_DEFAULT.footer;
  settings.extraPanels = (settings.extraPanels || []).filter(p => !s.panels.includes(p));
  await saveSettings.flush();
  toast(`${s.label} mode`);
}
$('#spec-grid').addEventListener('click', async e => {
  const b = e.target.closest('.spec-btn'); if (!b || (settings.modeChosen && b.dataset.id === settings.mode)) return;
  if (settings.modeChosen && !confirm(`Switch ClinicMate to ${specOf(b.dataset.id).label}?\n\nThis changes your exam panels, vitals and suggestions for every new prescription.`)) return;
  await setMode(b.dataset.id); fillSettingsForm(); $('#spec-card').open = false;
});
$('#home-spec').addEventListener('click', async e => { const b = e.target.closest('.spec-btn'); if (!b) return; await setMode(b.dataset.id); render(); });

function renderExtraPanels() {
  const own = new Set(specOf(settings.mode).panels);
  const extra = new Set(settings.extraPanels || []);
  $('#extra-panels').innerHTML = Object.values(SP.PANELS).filter(p => !own.has(p.id)).map(p =>
    `<button type="button" class="${extra.has(p.id) ? 'on' : ''}" data-p="${p.id}">${extra.has(p.id) ? '✓ ' : '＋ '}${esc(p.title)}</button>`).join('');
}
$('#extra-panels').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  const s = new Set(settings.extraPanels || []); s.has(b.dataset.p) ? s.delete(b.dataset.p) : s.add(b.dataset.p);
  settings.extraPanels = [...s]; saveSettings(); renderExtraPanels();
});

function processImage(file, { max = 600, clearWhite = false } = {}) {
  return new Promise((res, rej) => {
    const img = new Image(); const url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      const x = c.getContext('2d'); x.drawImage(img, 0, 0, c.width, c.height);
      if (clearWhite) {
        const d = x.getImageData(0, 0, c.width, c.height), p = d.data;
        for (let i = 0; i < p.length; i += 4) { const l = (p[i] + p[i + 1] + p[i + 2]) / 3; if (l > 200) p[i + 3] = 0; else if (l > 150) p[i + 3] = Math.round(255 * (200 - l) / 50); }
        x.putImageData(d, 0, 0);
      }
      URL.revokeObjectURL(url); res(c.toDataURL('image/png'));
    };
    img.onerror = () => rej(new Error('Could not read image'));
    img.src = url;
  });
}
const imgUpload = (key, opts, done) => async e => {
  const f = e.target.files[0]; if (!f) return;
  try { settings[key] = await processImage(f, opts); saveSettings(); renderLhPreview(); toast(done); }
  catch { toast('Could not read that image – try a JPG or PNG'); }
  finally { e.target.value = ''; }
};
$('#logo-file').onchange = imgUpload('logo', { max: 400 }, 'Logo updated');
$('#sig-file').onchange = imgUpload('signature', { max: 500, clearWhite: true }, 'Signature updated');
$('#logo-del').onclick = () => { settings.logo = ''; saveSettings(); renderLhPreview(); };
$('#sig-del').onclick = () => { settings.signature = ''; saveSettings(); renderLhPreview(); };

/* ---------------- Backup ---------------- */
async function buildBackup() {
  await saveSettings.flush();
  const data = { app: 'clinicmate', v: 1, exported: new Date().toISOString() };
  for (const s of STORES) data[s] = await DB.all(s);
  const name = `clinicmate-backup-${today()}.json`;
  return { data, name, blob: new Blob([JSON.stringify(data)], { type: 'application/json' }) };
}
function download(blob, name) {
  const a = el('a', { href: URL.createObjectURL(blob), download: name });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
$('#btn-export').onclick = async () => {
  const { data, name, blob } = await buildBackup();
  download(blob, name);
  await DB.kvSet('lastBackup', Date.now());
  toast(`Backup saved: ${data.patients.length} patients, ${data.rx.length} prescriptions`);
  renderStats();
};

let shareFile = null;
async function markSent() { await DB.kvSet('lastSentMC', Date.now()); await DB.kvSet('lastBackup', Date.now()); renderBackupNag(); renderStats(); }
async function openMC() {
  $('#mc').hidden = false; shareFile = null;
  const btn = $('#mc-share'); btn.disabled = true; btn.textContent = 'Preparing backup…';
  const { name, blob } = await buildBackup();
  shareFile = new File([blob], name.replace(/\.json$/, '.txt'), { type: 'text/plain' });
  btn.disabled = false; btn.textContent = navigator.canShare?.({ files: [shareFile] }) ? 'Share backup file' : 'Download backup file';
}
$('#mc-close').onclick = () => { $('#mc').hidden = true; };
$('#mc').addEventListener('click', e => { if (e.target.id === 'mc') $('#mc').hidden = true; });
$('#mc-share').onclick = async () => {
  if (!shareFile) return;
  if (!navigator.canShare?.({ files: [shareFile] })) { download(shareFile, shareFile.name); await markSent(); toast('Backup downloaded – send the file to yourself on WhatsApp'); $('#mc').hidden = true; return; }
  try { await navigator.share({ files: [shareFile], title: 'Prescription backup' }); await markSent(); $('#mc').hidden = true; toast('Backup shared'); }
  catch (e) { if (e.name !== 'AbortError') { download(shareFile, shareFile.name); toast('Could not open sharing – backup downloaded instead'); } }
};
$('#btn-send-mc').onclick = openMC;

// Import: this app's backups, and backups from the psychiatry pad (app "altrx").
$('#btn-import').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    if (!['clinicmate', 'mcrxpad', 'altrx'].includes(d.app)) throw new Error('Not a prescription backup');
    if (!confirm(`Import ${d.patients?.length || 0} patients and ${d.rx?.length || 0} prescriptions? They are merged with the data on this device.`)) return;
    if (d.app === 'altrx') d.rx = (d.rx || []).map(normRx);
    // Device-only keys never come from a backup; the Rx number never goes backwards (no duplicate Rx numbers).
    const DEVICE_KV = ['inst', 'fhirV', 'fhirSync', 'onboarded', 'tourDone', 'demoBtn', 'installAsked', 'installDismissed', 'guideSeen', 'lead', 'medsOffline'];
    const seqHere = await DB.kvGet('rxSeq', 0), ptSeqHere = await DB.kvGet('ptSeq', 0);
    const configured = !!(settings.name || settings.clinic);
    for (const s of STORES) if (Array.isArray(d[s])) {
      let list = s === 'kv' ? d[s].filter(x => x && !DEVICE_KV.includes(x.k)) : d[s];
      if (s === 'kv') {
        const seq = list.find(x => x.k === 'rxSeq'); if (seq) seq.v = Math.max(+seq.v || 0, seqHere);
        const pts = list.find(x => x.k === 'ptSeq'); if (pts) pts.v = Math.max(+pts.v || 0, ptSeqHere);
        const st = list.find(x => x.k === 'settings');
        if (st) {
          const theirs = st.v?.name || st.v?.clinic;
          const takeTheirs = !configured || !theirs || confirm(`Also use the backup's doctor & clinic details (${theirs}) on this device?\n\nCancel keeps this device's settings (${settings.name || settings.clinic}).`);
          if (takeTheirs) st.v = { ...settings, ...st.v, ...(d.app === 'altrx' ? { mode: 'psych', modeChosen: true } : {}) };
          else list = list.filter(x => x !== st);
        }
      }
      await DB.putMany(s, list);
    }
    await loadAll(); await rebuildSummaries(); fillSettingsForm(); renderLearned(); renderStats();
    toast('Data imported');
  } catch (err) { toast('Import failed: ' + err.message); }
  finally { e.target.value = ''; }
};

async function loadSamples() {
  const S = window.RXSAMPLES();
  await DB.putMany('patients', S.patients); await DB.putMany('rx', S.rx);
  await rebuildSummaries(); renderStats();
  return S;
}
async function removeSamples() {
  const pts = (await DB.all('patients')).filter(p => p.mock), rxs = (await DB.all('rx')).filter(r => r.mock);
  for (const r of rxs) await DB.del('rx', r.id);
  for (const p of pts) await DB.del('patients', p.id);
  if (S.mock) S = blank();
  await loadPatients(); renderStats();
  window.CMTOUR?.samplesChanged();
  return pts.length;
}
$('#btn-mock').onclick = async () => {
  if (!confirm('Add 11 sample patients (one per speciality)? Your own data is not touched; samples are marked and can be removed together.')) return;
  const S = await loadSamples();
  toast(`Added ${S.patients.length} sample patients`);
};
$('#btn-unmock').onclick = async () => {
  const n = patients.filter(p => p.mock).length;
  if (!n) { toast('No sample data on this device'); return; }
  if (!confirm(`Remove ${n} sample patients and their prescriptions? Real records are not touched.`)) return;
  await removeSamples(); toast('Sample data removed');
};

$('#btn-wipe').onclick = async () => {
  const [nPts, nRx] = await Promise.all([DB.count('patients'), DB.count('rx')]);
  const typed = prompt(window.CMSYNC?.user
    ? `This removes all data from this device (${nPts} patients, ${nRx} prescriptions, learned terms and settings) and signs you out. Your account keeps its copy: sign in again to bring it back.\n\nType DELETE to confirm.`
    : `This permanently deletes ALL data on this device: ${nPts} patients, ${nRx} prescriptions, learned terms and settings. It cannot be undone, so take a backup first.\n\nType DELETE to confirm.`);
  if (typed == null) return;
  if (typed.trim().toUpperCase() !== 'DELETE') { toast('Not deleted – you must type DELETE'); return; }
  for (const s of [...STORES, 'fhir']) await DB.req(s, 'readwrite', o => o.clear());
  await window.CMSYNC?.deviceWiped(); // the cloud copy stays; signing in again brings it back
  DB.track = false;
  await DB.kvSet('inst', INST);
  await DB.rebuildFhir();
  await loadAll(); fillSettingsForm(); renderLearned(); renderStats();
  toast('All data removed');
};

async function renderStats() {
  const [nRx, nPts, nAll, nGone] = await Promise.all([DB.count('rx'), DB.count('patients'), DB.count('fhir'), DB.byIndex('fhir', 'grp', GONE).then(a => a.length)]);
  const nF = nAll - nGone;
  const n = [...learned.values()].reduce((s, m) => s + m.size, 0);
  const lb = await DB.kvGet('lastBackup', 0), synced = window.CMSYNC?.user ? window.CMSYNC.lastSync : 0;
  const when = synced ? `Last synced: ${new Date(synced).toLocaleString()}` : `Last backup: ${lb ? new Date(lb).toLocaleString() : 'never'}`;
  $('#db-stats').textContent = `${nPts} patients · ${nRx} prescriptions · ${n} learned terms · ${nF} FHIR resources. ${when}`;
}
async function renderBackupNag() {
  // Any backup counts: shared to WhatsApp or downloaded.
  const mc = Math.max(await DB.kvGet('lastSentMC', 0), await DB.kvGet('lastBackup', 0));
  const box = $('#backup-nag');
  // Signed in to cloud sync: records are already backed up to the account.
  if (window.CMSYNC?.user || !patients.some(p => !p.mock) || (mc && Date.now() - mc < 7 * 864e5)) { box.hidden = true; return; }
  box.innerHTML = `<span style="flex:1">Your data lives only on this device.${mc ? ` Last backup ${Math.floor((Date.now() - mc) / 864e5)} days ago.` : ''}</span><button class="btn wa sm" type="button">Back up now</button>`;
  box.querySelector('button').onclick = openMC; box.hidden = false;
}

/* ---------------- FHIR: export, server sync ---------------- */
async function fhirReady() {
  await saveSettings.flush(); await persist.flush();
  if (DB.fhirBroken || (await DB.kvGet('fhirV', '')) !== FHIR_V + ':' + INST) await DB.rebuildFhir();
}
$('#btn-fhir').onclick = async () => {
  if (!FM) { toast('FHIR unavailable – reload the app'); return; }
  await fhirReady();
  const recs = (await DB.all('fhir')).filter(r => !isGone(r));
  const bundle = FM.transactionBundle(recs.map(r => r.resource));
  download(new Blob([JSON.stringify(bundle, null, 1)], { type: 'application/fhir+json' }), `fhir-r4-bundle-${today()}.json`);
  toast(`FHIR bundle saved: ${recs.length} resources`);
};
const H = { 'Content-Type': 'application/fhir+json', Accept: 'application/fhir+json' };
const cleanUrl = u => String(u || '').trim().replace(/\/+$/, '');
function renderFhirState() {
  const u = cleanUrl(settings.fhirUrl);
  $('#fhir-pub').hidden = !(u && FM.isPublicTest(u));
  DB.kvGet('fhirSync', null).then(s => { $('#fhir-last').textContent = s ? `Last sent: ${new Date(s.t).toLocaleString()} · ${s.n} resources → ${s.host}` : ''; });
}
async function fhirPost(url, resources) {
  const res = await fetch(url, { method: 'POST', headers: H, body: JSON.stringify(FM.transactionBundle(resources, url)) });
  let body = null; try { body = await res.json(); } catch {}
  if (!res.ok || body?.resourceType !== 'Bundle') {
    const msg = body?.issue?.map(i => i.diagnostics).filter(Boolean).join('; ') || `HTTP ${res.status}`;
    throw new Error(msg.slice(0, 300));
  }
  const bad = body.entry.filter(e => !/^20[01]/.test(e.response?.status || ''));
  if (bad.length) throw new Error(`${bad.length} of ${body.entry.length} not stored`);
  return body.entry.length;
}
// Send the tombstones as DELETEs (after the PUTs, so nothing still points at them), then forget them.
// A transaction first; if the server rejects it (e.g. a 404 for something it never had), a batch, where
// "not found" / "gone" count as done.
async function fhirDeletes(url, mockOnly) {
  const gone = (await DB.byIndex('fhir', 'grp', GONE)).filter(r => !mockOnly || r.mock);
  if (!gone.length) return 0;
  const done = [];
  for (let i = 0; i < gone.length; i += 200) {
    const part = gone.slice(i, i + 200), keys = part.map(r => r.gone);
    const post = async type => { const res = await fetch(url, { method: 'POST', headers: H, body: JSON.stringify(FM.deleteBundle(keys, type)) }); let b = null; try { b = await res.json(); } catch {} return { ok: res.ok && b?.resourceType === 'Bundle', b }; };
    let { ok, b } = await post('transaction');
    if (ok) { done.push(...part); continue; }
    ({ ok, b } = await post('batch'));
    if (!ok) throw new Error('Server refused deletes');
    const list = FM.deleteBundle(keys, 'batch').entry.map(e => e.request.url); // same order as sent
    (b.entry || []).forEach((e, j) => { if (/^(20\d|404|410)/.test(e.response?.status || '')) { const r = part.find(x => x.gone === list[j]); if (r) done.push(r); } });
  }
  await DB.req('fhir', 'readwrite', o => done.forEach(r => o.delete(r.key)));
  return done.length;
}
async function markFhirSent(n, u) { DB.track = true; await DB.kvSet('fhirSync', { t: Date.now(), n, host: new URL(u).host }); }
// Send groups of resources in chunks that keep each record's resources together.
async function fhirSendGroups(url, groups, onProgress) {
  let sent = 0, batch = [];
  const flush = async () => { if (!batch.length) return; sent += await fhirPost(url, batch); batch = []; onProgress?.(sent); };
  for (const g of groups) { batch.push(...g); if (batch.length >= 400) await flush(); }
  await flush();
  return sent;
}
async function allGroups(mockOnly) {
  const recs = await DB.all('fhir'), by = new Map();
  for (const r of recs) { if (isGone(r) || (mockOnly && !FM.isMock(r.resource) && r.grp !== 'settings')) continue; (by.get(r.grp) || by.set(r.grp, []).get(r.grp)).push(r.resource); }
  const order = g => g === 'settings' ? 0 : g.startsWith('pt:') ? 1 : 2;
  return [...by.entries()].sort((a, b) => order(a[0]) - order(b[0])).map(([, v]) => v);
}
const sampleDoctor = () => FM.settingsResources({ ...window.RXSAMPLES('x').settings, mock: true }, fctx());
$('#fhir-test').onclick = async () => {
  const u = cleanUrl(settings.fhirUrl); if (!u) { toast('Enter the FHIR server URL first'); return; }
  const out = $('#fhir-out'); out.textContent = 'Connecting…';
  try {
    const r = await fetch(u + '/metadata', { headers: { Accept: 'application/fhir+json' } });
    const m = await r.json();
    out.textContent = m.resourceType === 'CapabilityStatement' ? `✓ Connected: FHIR ${m.fhirVersion} · ${m.software?.name || 'server'} ${m.software?.version || ''}` : `Unexpected reply (HTTP ${r.status})`;
  } catch (e) { out.textContent = '✗ Could not reach the server (check the URL, internet, or the server\'s CORS settings).'; }
};
$('#fhir-send').onclick = async () => {
  const u = cleanUrl(settings.fhirUrl); if (!u) { toast('Enter the FHIR server URL first'); return; }
  const pub = FM.isPublicTest(u);
  await fhirReady();
  let groups = await allGroups(pub);
  if (pub) groups = [sampleDoctor(), ...groups.slice(1)];
  const n = groups.reduce((s, g) => s + g.length, 0);
  if (pub && groups.length < 2) { toast('Public test servers take sample data only. Load sample data first.'); return; }
  if (!confirm(pub ? `Send ${n} sample resources to the public test server ${new URL(u).host}? Real patients are never sent there.` : `Send all records (${n} FHIR resources) to ${new URL(u).host}?`)) return;
  const out = $('#fhir-out'), btn = $('#fhir-send'); btn.disabled = true;
  try {
    const sent = await fhirSendGroups(u, groups, s => { out.textContent = `Sending… ${s}/${n}`; });
    const del = await fhirDeletes(u, pub);
    await markFhirSent(sent, u);
    out.textContent = `✓ ${sent} resources stored on ${new URL(u).host}${del ? ` · ${del} removed` : ''}`; renderFhirState();
  } catch (e) { out.textContent = '✗ ' + e.message; }
  finally { btn.disabled = false; }
};
// One-tap check against the public HAPI test server, with freshly made sample data only.
$('#fhir-hapi').onclick = async () => {
  const u = 'https://hapi.fhir.org/baseR4', out = $('#fhir-out'), btn = $('#fhir-hapi');
  btn.disabled = true; out.textContent = 'Sending sample data to hapi.fhir.org…';
  try {
    const S = window.RXSAMPLES(uid().slice(-6)), c = fctx();
    const groups = [sampleDoctor(), ...S.patients.map(p => FM.patientResources(p, c)), ...S.rx.map(r => FM.rxResources(normRx(r), c))];
    const sent = await fhirSendGroups(u, groups);
    const pid = groups[1][0].id;
    const back = await (await fetch(`${u}/Patient/${pid}/$everything`, { headers: { Accept: 'application/fhir+json' } })).json();
    out.innerHTML = `✓ HAPI stored ${sent} resources and returned ${back.entry?.length || 0} for one patient. <a href="${u}/Patient/${pid}/$everything" target="_blank" rel="noopener">View on HAPI</a>`;
  } catch (e) { out.textContent = '✗ ' + e.message; }
  finally { btn.disabled = false; }
};
// Auto-send (Settings → "Send each prescription when finished"): a patient and, if given, one visit, plus
// anything removed since the last send.
async function autoSend(patientId, rxId, mock) {
  const u = cleanUrl(settings.fhirUrl);
  if (!FM || !settings.fhirAuto || !u || !navigator.onLine) return;
  const pub = FM.isPublicTest(u);
  if (pub && !mock) { toast('Not sent: public test servers take sample data only'); return; }
  try {
    await persist.flush();
    // Only these records' resources (index lookup): reading the whole FHIR store took seconds on a busy clinic's device.
    const pick = async g => (await DB.byIndex('fhir', 'grp', g)).map(r => r.resource);
    const n = await fhirSendGroups(u, [pub ? sampleDoctor() : await pick('settings'), await pick('pt:' + patientId), ...(rxId ? [await pick('rx:' + rxId)] : [])]);
    await fhirDeletes(u, pub);
    await markFhirSent(n, u);
    toast('Sent to FHIR server ✓');
  } catch (e) { toast('FHIR send failed: ' + e.message, 4000); }
}
const autoSync = rx => autoSend(rx.patientId, rx.id, rx.mock);

/* ---------------- Learned list ---------------- */
const FIELD_NAMES = { cc: 'Complaint', dur: 'Duration', hopi: 'HOPI', past: 'Past hx', family: 'Family hx', personal: 'Personal hx', prevmeds: 'Medication hx', dx: 'Diagnosis',
  med: 'Medicine', instr: 'Instruction', ix: 'Investigation', adv: 'Advice', proc: 'Procedure', alg: 'Allergy' };
function renderLearned() {
  const q = norm($('#learn-search').value);
  const all = [...learned.values()].flatMap(m => [...m.values()]).filter(r => !q || norm(r.t).includes(q)).sort((a, b) => (b.last || 0) - (a.last || 0)).slice(0, 60);
  $('#learn-list').innerHTML = all.length ? all.map(r => `<div class="learn-item" data-k="${esc(r.k)}"><span>${esc(r.t)}</span><em>${FIELD_NAMES[r.f] || (r.f.startsWith('ex:') ? 'Exam' : r.f)} · ${r.n}×</em><button class="x" type="button" aria-label="Forget">×</button></div>`).join('') : '<p class="muted small">Nothing learned yet.</p>';
}
$('#learn-search').addEventListener('input', debounce(renderLearned, 120));
$('#learn-list').addEventListener('click', async e => {
  const b = e.target.closest('.x'); if (!b) return;
  const k = b.closest('.learn-item').dataset.k; const f = k.split('|')[0];
  const rec = [...learnedFor(f).values()].find(r => r.k === k);
  if (rec) { learnedFor(f).delete(norm(rec.t)); await DB.del('terms', k); renderLearned(); toast('Forgotten'); }
});

/* ================================================================
   PATIENTS
   ================================================================ */
let patients = [];
async function loadPatients() { patients = await DB.all('patients'); }
const byDateDesc = (a, b) => (b.patient.date || '').localeCompare(a.patient.date || '') || (b.created || 0) - (a.created || 0);
async function rxOf(pid) { return (await DB.byIndex('rx', 'patientId', pid)).sort(byDateDesc); }
const isFinal = r => r.status !== 'draft';
const SUM_V = 2; // bump when the patient summary gains a field: summaries are rebuilt on the next open
async function refreshSummary(pid) {
  const p = patients.find(x => x.id === pid); if (!p) return;
  const fin = (await rxOf(pid)).filter(isFinal);
  Object.assign(p, { lastVisit: fin[0]?.patient.date || '', rxCount: fin.length, lastDx: fin[0]?.dx[0] || '', nextFu: fin[0]?.fu?.date || '', fuNote: fin[0]?.fu?.note || '', sumV: SUM_V });
  await DB.put('patients', p);
}
async function rebuildSummaries() {
  const sum = new Map();
  await DB.req('rx', 'readonly', o => {
    const c = o.openCursor();
    c.onsuccess = () => {
      const cur = c.result; if (!cur) return;
      const r = cur.value;
      if (isFinal(r)) {
        const s = sum.get(r.patientId) || { n: 0, last: '', dx: '', fu: '', fuNote: '' };
        s.n++; const d = r.patient?.date || '';
        if (d >= s.last) { s.last = d; s.dx = r.dx?.[0] || ''; s.fu = r.fu?.date || ''; s.fuNote = r.fu?.note || ''; }
        sum.set(r.patientId, s);
      }
      cur.continue();
    };
  });
  const pts = await DB.all('patients');
  for (const p of pts) { const s = sum.get(p.id) || { n: 0, last: '', dx: '', fu: '', fuNote: '' }; Object.assign(p, { rxCount: s.n, lastVisit: s.last, lastDx: s.dx, nextFu: s.fu, fuNote: s.fuNote, sumV: SUM_V }); }
  await DB.putMany('patients', pts);
  patients = pts;
}
const ptMeta = p => { const a = ageOf(p); return [a && a + ' y', p.sex, p.phone && fmtPhone(p.phone)].filter(Boolean).join(' · '); };
const riskBadges = list => (list || []).filter(Boolean).map(t => `<span class="badge risk">${esc(t)}</span>`).join('');

/* Patient-level history: obstetric history, menstrual pattern, pregnancy status, LMP and EDD by USG belong to the
   patient, not to one visit. They live on patient.hx (same keys as the exam panels), are copied into each new
   prescription, and are saved back when the latest visit is finished or edited from the patient screen. */
const HX_KEY = /^(obstetric\.[a-z_]+|menstrual\.(preg|menarche|cycle|len|lmp)|anc\.edd_usg)$/;
const isPregnant = p => p?.hx?.['menstrual.preg'] === 'Pregnant';
const hxPick = exam => Object.fromEntries(Object.entries(exam || {}).filter(([k, v]) => HX_KEY.test(k) && hasVal(v)).map(([k, v]) => [k, structuredClone(v)]));
function hxForNewRx(p, last) {
  const src = p.hx || (last ? hxPick(normRx(last).exam) : {});
  const preg = src['menstrual.preg'] === 'Pregnant';
  // An LMP or USG date from a pregnancy that is over is not carried into the new visit.
  return Object.fromEntries(Object.entries(hxPick(src)).filter(([k]) => preg || !/^(menstrual\.lmp|anc\.edd_usg)$/.test(k)));
}
// EDD for the current pregnancy: USG date if given, else from the LMP. GA counted to `on`.
function pregDates(hx, on = today()) {
  if (!hx || hx['menstrual.preg'] !== 'Pregnant') return null;
  const lmp = hx['menstrual.lmp'], usg = hx['anc.edd_usg'];
  const fromLmp = lmp ? FM.obDates(lmp, on) : null;
  let edd = usg || fromLmp?.edd || '', ga = '', gaDays = null;
  if (usg) { const start = new Date(usg + 'T00:00:00Z'); start.setUTCDate(start.getUTCDate() - 280); const o = FM.obDates(start.toISOString().slice(0, 10), on); if (o?.ga) { ga = o.ga; gaDays = o.gaDays; } }
  else if (fromLmp?.ga) { ga = fromLmp.ga; gaDays = fromLmp.gaDays; }
  return edd ? { lmp, edd, eddLmp: fromLmp?.edd || '', usg, ga, gaDays } : null;
}
async function nextUhid() {
  const pre = String(settings.idPrefix || '').trim(); if (!pre) return '';
  const n = (await DB.kvGet('ptSeq', 0)) + 1; await DB.kvSet('ptSeq', n);
  return pre + n;
}
const initials = n => String(n || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase();

function renderHome() {
  const q = $('#home-search').value.trim(), nq = norm(q);
  const words = nq.split(' ').map(w => /^[\d+\-() ]+$/.test(w) ? digits(w) : w).filter(Boolean);
  const hay = p => norm(p.name) + ' ' + digits(p.phone) + ' ' + norm(p.uhid);
  let list = q ? patients.filter(p => { const h = hay(p); return words.every(w => h.includes(w)); }) : patients;
  const last = p => String(p.lastVisit || p.created || '');
  list = [...list].sort((a, b) => last(b).localeCompare(last(a)));
  $('#home-list-title').textContent = q ? (list.length ? `${list.length} match${list.length > 1 ? 'es' : ''}` : 'No patient found') : (list.length ? 'Recent patients' : '');
  $('#home-results').innerHTML = list.slice(0, q ? 50 : 30).map(p => `
    <button class="pt-item" data-id="${p.id}" type="button">
      <span class="pt-avatar">${esc(initials(p.name))}</span>
      <span class="pt-info"><b>${highlight(p.name, q)}${p.mock ? ' <i class="mock">sample</i>' : ''}</b><span>${esc(ptMeta(p)) || '&nbsp;'}</span>${p.lastDx ? `<span class="pt-dx">${esc(p.lastDx)}</span>` : ''}</span>
      <span class="pt-last">${p.lastVisit ? fmtDate(p.lastVisit) : 'New'}<small>${p.rxCount || 0} Rx</small></span>
    </button>`).join('') || (q ? '' : '<p class="empty">No patients yet.</p>');
  $('#btn-add-patient').textContent = q ? `＋ Add “${q}”` : '＋ New patient';
  const first = !settings.modeChosen;
  window.CMSYNC?.renderQueue();
  $('#home-spec-card').hidden = !first;
  if (first) renderSpecGrid($('#home-spec'), true);
}
$('#home-search').addEventListener('input', debounce(renderHome, 80));
$('#home-results').addEventListener('click', e => { const b = e.target.closest('.pt-item'); if (b) go('/p/' + b.dataset.id); });
$('#btn-add-patient').onclick = () => { const q = $('#home-search').value.trim(); go('/new' + (q ? '?q=' + encodeURIComponent(q) : '')); };

// Allergy chips (patient form + editor share the renderer)
function allergyChips(box, list, onChange) {
  box.innerHTML = list.map((t, i) => `<span class="chip alg"><span>${esc(t)}</span><button type="button" data-i="${i}" aria-label="Remove">×</button></span>`).join('');
  box.onclick = e => { const b = e.target.closest('button'); if (!b) return; list.splice(+b.dataset.i, 1); onChange(); };
}
let editingPt = null, pfAlg = [];
function openPtForm(pt, q) {
  editingPt = pt;
  $('#ptform-title').textContent = pt ? 'Edit patient' : 'New patient';
  $('#pf-save').textContent = pt ? 'Save' : 'Save & start prescription';
  const isNum = q && digits(q).length >= 5 && !/[a-z]/i.test(q);
  $('#pf-name').value = pt?.name || (!isNum ? q || '' : '');
  $('#pf-phone').value = pt?.phone || (isNum ? digits(q) : '');
  $('#pf-age').value = ageOf(pt) || ''; $('#pf-sex').value = pt?.sex || ''; $('#pf-uhid').value = pt?.uhid || '';
  $('#pf-uhid').placeholder = settings.idPrefix ? 'auto' : 'optional';
  $('#pf-dob').value = pt?.dob && !pt.dobEst ? pt.dob : '';
  pfAlg = [...(pt?.allergies || [])]; renderPfAlg();
  pfRisk = [...(pt?.risk || [])]; renderPfRisk();
  samePhone();
  setTimeout(() => ($('#pf-name').value ? $('#pf-phone') : $('#pf-name')).focus(), 50);
}
const renderPfAlg = () => allergyChips($('#pf-alg-chips'), pfAlg, renderPfAlg);
let pfRisk = [];
function renderPfRisk() {
  const opts = uniq([...(specOf(settings.mode).risks || SP.BASE.risks), ...learnedTop('risk', 6), ...pfRisk]);
  $('#pf-risk').innerHTML = opts.map(o => `<button type="button" class="${pfRisk.includes(o) ? 'on' : ''}" data-o="${esc(o)}">${esc(o)}</button>`).join('');
}
$('#pf-risk').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; const o = b.dataset.o, i = pfRisk.indexOf(o); i >= 0 ? pfRisk.splice(i, 1) : pfRisk.push(o); renderPfRisk(); });
const addOwnRisk = () => { const t = $('#pf-risk-own').value.trim(); if (!t) return; if (!pfRisk.includes(t)) pfRisk.push(t); learn('risk', t); $('#pf-risk-own').value = ''; renderPfRisk(); };
$('#pf-risk-add').onclick = addOwnRisk;
$('#pf-risk-own').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addOwnRisk(); } });
$('#pf-dob').addEventListener('input', () => { const a = ageOn($('#pf-dob').value); if (a) $('#pf-age').value = a; });
attachAC($('#pf-alg'), { field: 'alg', onPick: t => { if (!pfAlg.some(x => norm(x) === norm(t))) pfAlg.push(t); learn('alg', t); $('#pf-alg').value = ''; renderPfAlg(); } });
function samePhone() {
  const d = digits($('#pf-phone').value);
  const others = d.length >= 10 ? patients.filter(p => p.id !== editingPt?.id && digits(p.phone).endsWith(d.slice(-10))) : [];
  $('#pf-same-phone').hidden = !others.length;
  $('#pf-same-phone').textContent = others.length ? `Also on this number: ${others.map(p => p.name).join(', ')}` : '';
}
$('#pf-phone').addEventListener('input', samePhone);
$('#pf-save').onclick = async () => {
  const name = $('#pf-name').value.trim();
  if (!name) { toast('Enter patient name'); $('#pf-name').focus(); return; }
  const p = { ...(editingPt || { id: uid(), created: today(), rxCount: 0, lastVisit: '', lastDx: '', sumV: SUM_V }), name, phone: $('#pf-phone').value.trim(),
    sex: $('#pf-sex').value, uhid: $('#pf-uhid').value.trim(), allergies: [...pfAlg], risk: [...pfRisk] };
  const dob = $('#pf-dob').value;
  if (dob && ageOn(dob)) { p.dob = dob; p.dobEst = false; p.age = ageOn(dob); }
  else { if (p.dob && !p.dobEst) { delete p.dob; delete p.dobEst; } setAge(p, $('#pf-age').value); if (!$('#pf-age').value.trim()) { delete p.dob; delete p.dobEst; p.age = ''; } }
  if (!p.risk.length) delete p.risk;
  if (!editingPt && !p.uhid) p.uhid = await nextUhid();
  await DB.put('patients', p); await loadPatients();
  if (editingPt) { toast('Saved'); back(); autoSend(p.id, null, p.mock); return; }
  $('#home-search').value = ''; // the typed name/number has done its job; a stale filter invites duplicate patients
  history.replaceState({ ...(history.state || {}), d: depth }, '', '#/p/' + p.id);
  route = parse(); curPatient = p;
  await startNewRx(p);
};

let ptHistory = [];
async function renderPatient(p) {
  $('#pt-avatar').textContent = initials(p.name);
  $('#pt-name').textContent = p.name; $('#pt-meta').textContent = ptMeta(p) + (p.uhid ? ` · ID ${p.uhid}` : '');
  $('#pt-alg').innerHTML = ((p.allergies || []).length ? `<span class="alg-line">Allergies: ${esc(p.allergies.join(', '))}</span>` : '')
    + ((p.risk || []).length ? `<span class="risk-line">${riskBadges(p.risk)}</span>` : '');
  const list = ptHistory = await rxOf(p.id);
  renderPtCards(p, list);
  $('#pt-history').innerHTML = list.length ? list.map(r => {
    const cc = r.cc.map(c => c.t + (c.d ? ` (${c.d})` : '')).join(', '), sp = specOf(r.spec || 'general');
    return `<button class="rx-item" type="button" data-id="${r.id}">
      <div class="rx-item-top"><b>${fmtDate(r.patient.date)}</b><span class="badge sp">${specIcon(sp.id)}${esc(sp.short || sp.label)}</span>${r.status === 'draft' ? '<span class="badge draft">Draft</span>' : `<span class="badge">${esc(r.patient.visit || '')}</span>`}</div>
      ${cc ? `<div class="rx-line"><span>CC</span>${esc(cc)}</div>` : ''}
      ${r.dx.length ? `<div class="rx-line"><span>Dx</span>${esc(r.dx.join('; '))}</div>` : ''}
      ${r.meds.length ? `<div class="rx-line"><span>℞</span><div>${r.meds.map(m => `<div>${esc(m.name)}${m.freq ? ` <b>${esc(m.freq)}</b>` : ''}${m.dur ? ` · ${esc(durText(m))}` : ''}</div>`).join('')}</div></div>` : ''}
    </button>`;
  }).join('') : '<p class="empty">No prescriptions yet.</p>';
}
$('#pt-history').addEventListener('click', e => {
  const b = e.target.closest('.rx-item'); if (!b) return;
  const r = ptHistory.find(x => x.id === b.dataset.id); if (!r) return;
  go((isFinal(r) ? '/view/' : '/rx/') + r.id);
});
$('#pt-edit').onclick = () => go(`/p/${curPatient.id}/edit`);

/* ---------------- Sheet (bottom modal) ---------------- */
function openSheet(html, bind) { $('#sheet-body').innerHTML = html; $('#sheet').hidden = false; bind?.($('#sheet-body')); }
function closeSheet() { $('#sheet').hidden = true; $('#sheet-body').innerHTML = ''; }
$('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet') closeSheet(); });

/* ---------------- Patient screen cards ---------------- */
const showsObg = p => { const pan = [...specOf(settings.mode).panels, ...(settings.extraPanels || [])]; return pan.includes('obstetric') || pan.includes('menstrual') || !!p.hx || !!(p.pregs || []).length; };
const OUTCOMES = ['NVD', 'LSCS', 'Assisted delivery', 'Delivery', 'Preterm birth', 'Stillbirth', 'Abortion', 'Abortion – spontaneous', 'MTP', 'Ectopic'];
const DELIVERY = /^(NVD|LSCS|Assisted|Delivery|Preterm|Stillbirth)/, LOSS = /^(Abortion|MTP|Ectopic)/;
async function savePatient(p, msg) {
  await DB.put('patients', p); await loadPatients();
  curPatient = patients.find(x => x.id === p.id) || p;
  if (msg) toast(msg);
  if (route.name === 'patient') renderPatient(curPatient);
  autoSend(p.id, null, p.mock);
}
function renderPtCards(p, visits) {
  const box = $('#pt-cards'); const parts = [];
  if (showsObg(p)) parts.push(obCardHTML(p));
  const anc = ancRows(p, visits);
  if (anc) parts.push(anc);
  parts.push(labCardHTML(p));
  box.innerHTML = parts.join('');
}
// ANC chart: one row per visit of the current pregnancy, from the vitals and the antenatal exam panel.
const ANC_COLS = [['GA', null], ['BP', r => r.vitals.bp], ['Wt', r => r.vitals.wt], ['FH', r => r.exam['anc.fh']], ['FHR', r => r.exam['anc.fhr']],
  ['Pres.', r => r.exam['anc.pres']], ['FM', r => r.exam['anc.fm']], ['Oedema', r => r.exam['anc.oed']], ['Urine', r => r.exam['anc.urine']], ['P/A', r => r.exam['anc.pa']]];
function ancRows(p, visits) {
  const pd = pregDates(p.hx); if (!pd) return '';
  const start = new Date(pd.edd + 'T00:00:00Z'); start.setUTCDate(start.getUTCDate() - 280);
  const from = start.toISOString().slice(0, 10);
  const list = visits.filter(r => isFinal(r) && (r.patient.date || '') >= from).map(normRx).sort((a, b) => a.patient.date.localeCompare(b.patient.date));
  if (!list.length) return '';
  const rows = list.map(r => {
    const ga = pregDates(p.hx, r.patient.date)?.ga || '';
    return `<tr><td>${fmtDate(r.patient.date)}</td>${ANC_COLS.map(([l, f]) => `<td>${esc(l === 'GA' ? ga : (f(r) || ''))}</td>`).join('')}</tr>`;
  }).join('');
  return `<section class="card"><div class="card-head"><h2>ANC chart</h2><span class="muted small">${list.length} visit${list.length > 1 ? 's' : ''} this pregnancy</span></div>
    <div class="t-scroll"><table class="mini-t anc-t"><thead><tr><th>Date</th>${ANC_COLS.map(([l]) => `<th>${l}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div></section>`;
}
function obCardHTML(p) {
  const h = p.hx || {}, g = ['g', 'p', 'a', 'l'].map(k => h['obstetric.' + k]);
  const pd = pregDates(h);
  const prev = (h['obstetric.prev'] || []).join(', ');
  const status = h['menstrual.preg'] || '';
  const rows = (p.pregs || []).map(r => `<tr><td>${esc(r.y || '')}</td><td>${esc(r.out || '')}</td><td>${esc([r.sex, r.wt && r.wt + ' kg'].filter(Boolean).join(', '))}</td><td>${esc(r.note || '')}</td></tr>`).join('');
  return `<section class="card ob-card">
    <div class="card-head"><h2>Obstetric history</h2><button class="btn ghost sm" type="button" data-a="ob-edit">Edit</button></div>
    <div class="ob-sum">${g.some(Boolean) ? `<b class="gpal">G${g[0] || 0} P${g[1] || 0} A${g[2] || 0} L${g[3] || 0}</b>` : '<span class="muted">G P A L not recorded</span>'}${prev ? `<span>${esc(prev)}</span>` : ''}</div>
    ${pd ? `<div class="ob-preg"><span class="badge preg">Pregnant${pd.ga ? ' · ' + esc(pd.ga) : ''}</span>
        <span>EDD <b>${longDate(pd.edd)}</b>${pd.usg ? ' (USG)' : ''}</span>${pd.lmp ? `<span class="muted">LMP ${fmtDate(pd.lmp)}${pd.usg && pd.eddLmp ? ` · EDD by LMP ${fmtDate(pd.eddLmp)}` : ''}</span>` : ''}
        <button class="btn ghost sm" type="button" data-a="ob-ended">Pregnancy ended</button></div>`
      : status ? `<p class="muted small">${esc(status)}${h['menstrual.lmp'] ? ` · LMP ${fmtDate(h['menstrual.lmp'])}` : ''}</p>` : ''}
    ${rows ? `<table class="mini-t"><thead><tr><th>Year</th><th>Outcome</th><th>Baby</th><th>Notes</th></tr></thead><tbody>${rows}</tbody></table>` : ''}
  </section>`;
}
$('#pt-cards').addEventListener('click', e => {
  const a = e.target.closest('[data-a]')?.dataset.a; if (!a || !curPatient) return;
  if (a === 'ob-edit') openObSheet(curPatient);
  if (a === 'ob-ended') openObSheet(curPatient, true);
  ptCardAction(a, e.target.closest('[data-a]'));
});
let ptCardAction = (a, b) => {
  if (a === 'lab-add') openLabSheet(curPatient);
  if (a === 'lab-all') openLabList(curPatient);
};

/* ---------------- Lab results (patient.labs) ---------------- */
// { id, date, test, value, unit, range, note }. Values stay text: "Positive", "12.4", "B+".
const labsOf = p => (p.labs || []).slice().sort((a, b) => (b.date || '').localeCompare(a.date || '') || a.test.localeCompare(b.test));
const outOfRange = l => { const v = parseFloat(l.value), m = String(l.range || '').match(/^\s*([\d.]+)\s*[-–]\s*([\d.]+)/); return m && !isNaN(v) ? v < +m[1] || v > +m[2] : false; };
const labLine = l => `${esc(l.value)}${l.unit ? ' ' + esc(l.unit) : ''}`;
function labTable(list, del) {
  return `<div class="t-scroll"><table class="mini-t"><thead><tr><th>Date</th><th>Test</th><th>Result</th><th>Range</th>${del ? '<th></th>' : ''}</tr></thead><tbody>
    ${list.map(l => `<tr class="${outOfRange(l) ? 'flag' : ''}"><td>${fmtDate(l.date)}</td><td>${esc(l.test)}${l.note ? `<div class="muted small">${esc(l.note)}</div>` : ''}</td><td><b>${labLine(l)}</b></td><td class="muted">${esc(l.range || '')}</td>
      ${del ? `<td><button type="button" class="x" data-del="${l.id}" aria-label="Delete result">×</button></td>` : ''}</tr>`).join('')}</tbody></table></div>`;
}
function labCardHTML(p) {
  const list = labsOf(p);
  // Latest value of each test, newest first
  const seen = new Set(), latest = list.filter(l => { const k = norm(l.test); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 10);
  return `<section class="card"><div class="card-head"><h2>Lab results${list.length ? ` <span class="muted small">${list.length}</span>` : ''}</h2>
      <div class="btn-row tight">${list.length > latest.length ? '<button class="btn ghost sm" type="button" data-a="lab-all">All</button>' : ''}<button class="btn ghost sm" type="button" data-a="lab-add">＋ Add results</button></div></div>
    ${latest.length ? labTable(latest) : '<p class="muted small">No results on file.</p>'}</section>`;
}
function openLabList(p) {
  const draw = body => {
    const pt = patients.find(x => x.id === p.id) || p, list = labsOf(pt);
    body.innerHTML = `<h3>Lab results · ${esc(pt.name)}</h3>${list.length ? labTable(list, true) : '<p class="empty">No results on file.</p>'}
      <div class="btn-row"><button type="button" class="btn ghost" id="lab-close">Close</button><button type="button" class="btn primary" id="lab-new">＋ Add results</button></div>`;
    body.querySelector('#lab-close').onclick = closeSheet;
    body.querySelector('#lab-new').onclick = () => openLabSheet(pt);
    body.onclick = async e => {
      const b = e.target.closest('[data-del]'); if (!b || !confirm('Delete this result?')) return;
      const np = { ...pt, labs: (pt.labs || []).filter(l => l.id !== b.dataset.del) };
      await savePatient(np, 'Result deleted'); draw(body);
    };
  };
  openSheet('', draw);
}
// Several results from one report: one date, one row per test. Tests advised at the last visit are offered first.
async function openLabSheet(p) {
  const last = (await rxOf(p.id)).find(r => (r.ix || []).length);
  const rows = [{ test: '', value: '', unit: '', range: '' }];
  let date = today();
  const draw = body => {
    const offer = uniq((last?.ix || []).filter(t => !rows.some(r => norm(r.test) === norm(t))));
    body.innerHTML = `<h3>Add lab results</h3>
      <div class="field"><label>Report date</label><input type="date" id="lab-date" value="${date}" max="${today()}"></div>
      ${offer.length ? `<label class="sub">Advised on ${fmtDate(last.patient.date)}</label><div class="quick" id="lab-offer">${offer.map(t => `<button type="button" data-t="${esc(t)}">＋ ${esc(t)}</button>`).join('')}</div>` : ''}
      <div id="lab-rows">${rows.map((r, i) => `<div class="lab-row" data-i="${i}"><div class="ac"><input data-k="test" placeholder="Test" value="${esc(r.test)}" autocomplete="off" aria-label="Test"></div>
        <input data-k="value" placeholder="Result" value="${esc(r.value)}" autocomplete="off" aria-label="Result"><input data-k="unit" placeholder="Unit" value="${esc(r.unit)}" aria-label="Unit">
        <input data-k="range" placeholder="Range" value="${esc(r.range)}" aria-label="Normal range"><button type="button" class="x" data-x="${i}" aria-label="Remove">×</button></div>`).join('')}</div>
      <button type="button" class="btn ghost sm" id="lab-more">＋ Another test</button>
      <div class="btn-row"><button type="button" class="btn ghost" id="lab-cancel">Cancel</button><button type="button" class="btn primary" id="lab-save">Save</button></div>`;
    body.querySelector('#lab-date').oninput = e => { date = e.target.value; };
    body.querySelector('#lab-rows').addEventListener('input', e => { const r = e.target.closest('.lab-row'); if (r && e.target.dataset.k) rows[+r.dataset.i][e.target.dataset.k] = e.target.value; });
    body.querySelector('#lab-rows').addEventListener('click', e => { const x = e.target.closest('[data-x]'); if (x) { rows.splice(+x.dataset.x, 1); if (!rows.length) rows.push({ test: '', value: '', unit: '', range: '' }); draw(body); } });
    body.querySelectorAll('.lab-row').forEach(row => {
      const i = +row.dataset.i, inp = row.querySelector('[data-k=test]');
      attachAC(inp, { field: 'ix', keepFocus: false, onPick: t => { rows[i].test = t; inp.value = t; const prev = labsOf(patients.find(x => x.id === p.id) || p).find(l => norm(l.test) === norm(t)); if (prev) { rows[i].unit = rows[i].unit || prev.unit || ''; rows[i].range = rows[i].range || prev.range || ''; draw(body); } } });
    });
    body.querySelector('#lab-offer')?.addEventListener('click', e => { const b = e.target.closest('[data-t]'); if (!b) return; const empty = rows.find(r => !r.test); if (empty) empty.test = b.dataset.t; else rows.push({ test: b.dataset.t, value: '', unit: '', range: '' }); draw(body); });
    body.querySelector('#lab-more').onclick = () => { rows.push({ test: '', value: '', unit: '', range: '' }); draw(body); };
    body.querySelector('#lab-cancel').onclick = closeSheet;
    body.querySelector('#lab-save').onclick = async () => {
      const good = rows.filter(r => r.test.trim() && r.value.trim());
      if (!good.length) { toast('Enter at least one test and its result'); return; }
      if (!date || date > today()) { toast('Check the report date'); return; }
      const pt = patients.find(x => x.id === p.id) || p;
      const add = good.map(r => ({ id: uid(), date, test: r.test.trim(), value: r.value.trim(), unit: r.unit.trim(), range: r.range.trim() }));
      add.forEach(l => learn('ix', l.test));
      closeSheet(); await savePatient({ ...pt, labs: [...(pt.labs || []), ...add] }, `${add.length} result${add.length > 1 ? 's' : ''} saved`);
    };
  };
  openSheet('', draw);
}
$('#btn-labs').onclick = () => { const p = patients.find(x => x.id === S.patientId); if (p) openLabList(p); };

// Obstetric history editor: G P A L, pregnancy status with LMP / EDD by USG, one row per previous pregnancy.
function openObSheet(p, ended) {
  const h = structuredClone(p.hx || {}), rows = structuredClone(p.pregs || []);
  if (ended) { h['menstrual.preg'] = 'Not pregnant'; delete h['menstrual.lmp']; delete h['anc.edd_usg']; rows.push({ y: today().slice(0, 4), out: '', sex: '', wt: '', note: '' }); }
  const num = k => `<div class="field"><label>${k.toUpperCase()}</label><input data-h="obstetric.${k}" inputmode="numeric" value="${esc(h['obstetric.' + k] || '')}"></div>`;
  const rowHTML = (r, i) => `<div class="preg-row" data-i="${i}">
      <input data-r="y" inputmode="numeric" placeholder="Year" value="${esc(r.y || '')}" aria-label="Year">
      <select data-r="out" aria-label="Outcome"><option value="">Outcome…</option>${OUTCOMES.map(o => `<option ${r.out === o ? 'selected' : ''}>${o}</option>`).join('')}</select>
      <select data-r="sex" aria-label="Baby"><option value="">Baby…</option>${['Girl', 'Boy', 'Twins'].map(o => `<option ${r.sex === o ? 'selected' : ''}>${o}</option>`).join('')}</select>
      <input data-r="wt" inputmode="decimal" placeholder="kg" value="${esc(r.wt || '')}" aria-label="Birth weight">
      <input data-r="note" placeholder="Notes" value="${esc(r.note || '')}" aria-label="Notes">
      <button type="button" class="x" data-x="${i}" aria-label="Remove">×</button></div>`;
  const draw = body => {
    body.innerHTML = `<h3>Obstetric history</h3>
      ${ended ? '<p class="hint-box small">Add how the pregnancy ended below, then check G P A L.</p>' : ''}
      <div class="row4">${['g', 'p', 'a', 'l'].map(num).join('')}</div>
      <label class="sub">Status</label>
      <div class="seg" id="ob-st">${['Pregnant', 'Not pregnant', 'Post-menopausal'].map(o => `<button type="button" data-v="${o}" class="${h['menstrual.preg'] === o ? 'on' : ''}">${o}</button>`).join('')}</div>
      <div class="row2" style="margin-top:10px">
        <div class="field"><label>LMP</label><input type="date" data-h="menstrual.lmp" value="${esc(h['menstrual.lmp'] || '')}"></div>
        <div class="field"><label>EDD by USG</label><input type="date" data-h="anc.edd_usg" value="${esc(h['anc.edd_usg'] || '')}"></div>
      </div>
      <p class="small" id="ob-calc"></p>
      <div class="card-head"><label class="sub">Previous pregnancies</label><button type="button" class="linkbtn" id="ob-count">Count G P A L from list</button></div>
      <div id="ob-rows">${rows.map(rowHTML).join('')}</div>
      <button type="button" class="btn ghost sm" id="ob-add">＋ Add pregnancy</button>
      <div class="btn-row"><button type="button" class="btn ghost" id="ob-cancel">Cancel</button><button type="button" class="btn primary" id="ob-save">Save</button></div>`;
    const calc = () => { const pd = pregDates(h); $('#ob-calc').innerHTML = pd ? `EDD <b>${longDate(pd.edd)}</b>${pd.ga ? ` · GA ${pd.ga} today` : ''}` : ''; };
    calc();
    body.querySelectorAll('[data-h]').forEach(i => i.addEventListener('input', () => { if (i.value.trim()) h[i.dataset.h] = i.value.trim(); else delete h[i.dataset.h]; calc(); }));
    body.querySelector('#ob-st').onclick = e => { const b = e.target.closest('button'); if (!b) return; h['menstrual.preg'] = h['menstrual.preg'] === b.dataset.v ? '' : b.dataset.v; if (!h['menstrual.preg']) delete h['menstrual.preg']; draw(body); };
    body.querySelector('#ob-rows').addEventListener('input', e => { const r = e.target.closest('.preg-row'); if (r && e.target.dataset.r) rows[+r.dataset.i][e.target.dataset.r] = e.target.value.trim(); });
    body.querySelector('#ob-rows').addEventListener('click', e => { const x = e.target.closest('[data-x]'); if (x) { rows.splice(+x.dataset.x, 1); draw(body); } });
    body.querySelector('#ob-add').onclick = () => { rows.push({ y: '', out: '', sex: '', wt: '', note: '' }); draw(body); };
    body.querySelector('#ob-count').onclick = () => {
      const done = rows.filter(r => r.out);
      const P = done.filter(r => DELIVERY.test(r.out)).length, A = done.filter(r => LOSS.test(r.out)).length;
      const L = done.filter(r => DELIVERY.test(r.out) && r.out !== 'Stillbirth').reduce((s, r) => s + (r.sex === 'Twins' ? 2 : 1), 0);
      Object.assign(h, { 'obstetric.g': String(done.length + (h['menstrual.preg'] === 'Pregnant' ? 1 : 0)), 'obstetric.p': String(P), 'obstetric.a': String(A), 'obstetric.l': String(L) });
      const prev = uniq(done.map(r => r.out));
      if (prev.length) h['obstetric.prev'] = prev;
      draw(body);
    };
    body.querySelector('#ob-cancel').onclick = closeSheet;
    body.querySelector('#ob-save').onclick = async () => {
      const lmp = h['menstrual.lmp'];
      if (lmp && lmp > today()) { toast('LMP cannot be in the future'); return; }
      if (lmp && h['menstrual.preg'] === 'Pregnant' && (Date.now() - Date.parse(lmp)) / 864e5 > 44 * 7 && !confirm('That LMP is more than 44 weeks ago. Save anyway?')) return;
      const clean = rows.filter(r => r.y || r.out || r.note);
      const np = { ...p, hx: hxPick(h) };
      if (clean.length) np.pregs = clean; else delete np.pregs;
      if (!Object.keys(np.hx).length) delete np.hx;
      closeSheet(); await savePatient(np, 'Obstetric history saved');
    };
  };
  openSheet('', draw);
}
$('#btn-new-rx').onclick = () => startNewRx(curPatient);

/* ================================================================
   REPORTS: pregnancy list, follow-ups (+ the alerts on the home screen)
   ================================================================ */
const addDaysIso = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5);
const own = () => patients.filter(p => !p.mock || patients.every(x => x.mock));
function pregnancies() {
  return own().map(p => ({ p, d: pregDates(p.hx) })).filter(x => x.d).sort((a, b) => a.d.edd.localeCompare(b.d.edd));
}
function followUps() {
  return own().filter(p => p.nextFu).map(p => ({ p, due: p.nextFu, late: daysBetween(p.nextFu, today()) })).sort((a, b) => a.due.localeCompare(b.due));
}
function csvDownload(name, header, rows) {
  const cell = v => { const t = String(v ?? ''); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const text = '\ufeff' + [header, ...rows].map(r => r.map(cell).join(',')).join('\r\n');
  download(new Blob([text], { type: 'text/csv' }), `${name}-${today()}.csv`);
}
function fuMessage(p) {
  const s = settings;
  return String(s.fuMsg || SETTINGS_DEFAULT.fuMsg).replace(/\{name\}/g, p.name).replace(/\{date\}/g, longDate(p.nextFu)).replace(/\{clinic\}/g, s.clinic || s.name || 'the clinic')
    .replace(/\{phone\}/g, s.phone || '').replace(/\{doctor\}/g, s.name || '');
}
const waLink = (phone, msg) => { const d = digits(phone).slice(-10); return d.length === 10 ? `https://wa.me/91${d}?text=${encodeURIComponent(msg)}` : ''; };

function renderHomeAlerts() {
  const box = $('#home-alerts'); if (!box) return;
  const t = today(), m0 = t.slice(0, 7), m1 = addDaysIso(t.slice(0, 7) + '-01', 32).slice(0, 7);
  const pr = pregnancies(), fu = followUps();
  const thisM = pr.filter(x => x.d.edd.slice(0, 7) === m0).length, nextM = pr.filter(x => x.d.edd.slice(0, 7) === m1).length;
  const dueToday = fu.filter(x => x.late === 0).length, missed = fu.filter(x => x.late > 0 && x.late <= 30).length;
  const chips = [
    pr.length && `<button type="button" data-r="preg"><b>${thisM}</b> deliveries due this month · <b>${nextM}</b> next month</button>`,
    (dueToday || missed) && `<button type="button" data-r="fu"><b>${dueToday}</b> follow-ups today${missed ? ` · <b class="red">${missed}</b> missed` : ''}</button>`
  ].filter(Boolean);
  box.innerHTML = chips.join(''); box.hidden = !chips.length;
}
$('#home-alerts').addEventListener('click', e => { const b = e.target.closest('[data-r]'); if (b) go('/reports?t=' + b.dataset.r); });
$('#btn-reports').onclick = () => { if (route.name !== 'reports') go('/reports'); };

let repTab = 'preg', fuRange = 'due';
function renderReports() {
  [...$('#rep-tabs').children].forEach(b => b.classList.toggle('on', b.dataset.t === repTab));
  const body = $('#rep-body');
  if (repTab === 'preg') {
    const list = pregnancies(), t = today();
    const rows = list.map(({ p, d }) => {
      const toEdd = daysBetween(t, d.edd), gap = p.lastVisit ? daysBetween(p.lastVisit, t) : null;
      const flag = toEdd < 0 ? `EDD passed ${-toEdd} d ago` : toEdd <= 14 ? `EDD in ${toEdd} d` : '';
      const visitLate = gap != null && gap > (d.gaDays >= 252 ? 7 : d.gaDays >= 196 ? 14 : 31) ? `No visit for ${gap} d` : '';
      return { p, d, flag, visitLate };
    });
    body.innerHTML = `<div class="card"><div class="card-head"><h2>Pregnancies <span class="muted small">${list.length}</span></h2>
        <button class="btn ghost sm" type="button" id="rep-csv">Export CSV</button></div>
      ${list.length ? `<div class="t-scroll"><table class="mini-t rep-t"><thead><tr><th>Patient</th><th>GA today</th><th>EDD</th><th>Last visit</th><th>Notes</th></tr></thead><tbody>
      ${rows.map(({ p, d, flag, visitLate }) => `<tr data-p="${p.id}" class="${flag ? 'flag' : ''}"><td><b>${esc(p.name)}</b><div class="muted small">${esc([ageOf(p) && ageOf(p) + ' y', p.uhid, p.phone && fmtPhone(p.phone)].filter(Boolean).join(' · '))}</div>${(p.risk || []).length ? `<div class="risk-line">${riskBadges(p.risk)}</div>` : ''}</td>
        <td>${esc(d.ga || '')}</td><td>${fmtDate(d.edd)}${d.usg ? ' <span class="muted small">USG</span>' : ''}</td><td>${p.lastVisit ? fmtDate(p.lastVisit) : ''}</td><td>${esc([flag, visitLate].filter(Boolean).join(' · '))}</td></tr>`).join('')}
      </tbody></table></div>` : '<p class="empty">No patient is marked pregnant. Mark “Pregnant” in the menstrual history of a visit, or in the obstetric history on the patient screen.</p>'}</div>`;
    body.querySelector('#rep-csv').onclick = () => csvDownload('pregnancies', ['Name', 'Clinic ID', 'Mobile', 'Age', 'LMP', 'EDD', 'EDD by USG', 'GA today', 'Last visit', 'High risk', 'Notes'],
      rows.map(({ p, d, flag, visitLate }) => [p.name, p.uhid, p.phone, ageOf(p), d.lmp, d.edd, d.usg, d.ga, p.lastVisit, (p.risk || []).join('; '), [flag, visitLate].filter(Boolean).join('; ')]));
  } else {
    const all = followUps();
    const R = { missed: ['Missed (30 days)', x => x.late > 0 && x.late <= 30], due: ['Today', x => x.late === 0], week: ['Next 7 days', x => x.late < 0 && x.late >= -7], all: ['All upcoming', x => x.late <= 0] };
    const list = all.filter(R[fuRange][1]);
    if (fuRange === 'missed') list.reverse();
    body.innerHTML = `<div class="card"><div class="card-head"><h2>Follow-ups</h2><button class="btn ghost sm" type="button" id="rep-csv">Export CSV</button></div>
      <div class="quick" id="fu-range">${Object.entries(R).map(([k, [l, f]]) => `<button type="button" data-k="${k}" class="${fuRange === k ? 'on' : ''}">${l} · ${all.filter(f).length}</button>`).join('')}</div>
      ${list.length ? `<div class="fu-list">${list.map(({ p, due, late }) => { const wa = waLink(p.phone, fuMessage(p)); return `<div class="fu-row" data-p="${p.id}">
        <div class="fu-info"><b>${esc(p.name)}</b><span class="muted small">${esc([p.uhid, p.phone && fmtPhone(p.phone), p.lastDx].filter(Boolean).join(' · '))}</span>
          <span class="small">Due ${fmtDate(due)}${late > 0 ? ` · <b class="red">${late} d late</b>` : ''}${p.fuNote ? ' · ' + esc(p.fuNote) : ''}</span></div>
        ${wa ? `<a class="btn wa sm" href="${esc(wa)}" target="_blank" rel="noopener">WhatsApp</a>` : '<span class="muted small">No mobile</span>'}</div>`; }).join('')}</div>` : '<p class="empty">Nobody in this list.</p>'}
      <details class="fu-msg"><summary class="small">Reminder message</summary>
        <textarea id="fu-msg" rows="3">${esc(settings.fuMsg || SETTINGS_DEFAULT.fuMsg)}</textarea>
        <p class="muted small">{name}, {date}, {clinic}, {phone} and {doctor} are filled in for each patient.</p></details></div>`;
    body.querySelector('#fu-range').onclick = e => { const b = e.target.closest('button'); if (b) { fuRange = b.dataset.k; renderReports(); } };
    body.querySelector('#fu-msg').oninput = e => { settings.fuMsg = e.target.value; saveSettings(); };
    body.querySelector('#rep-csv').onclick = () => csvDownload('follow-ups', ['Name', 'Clinic ID', 'Mobile', 'Due', 'Days late', 'Note', 'Last visit', 'Last diagnosis'],
      list.map(({ p, due, late }) => [p.name, p.uhid, p.phone, due, late > 0 ? late : '', p.fuNote, p.lastVisit, p.lastDx]));
  }
}
$('#rep-tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { repTab = b.dataset.t; renderReports(); } });
$('#rep-body').addEventListener('click', e => { if (e.target.closest('a, button, textarea, details')) return; const r = e.target.closest('[data-p]'); if (r) go('/p/' + r.dataset.p); });

/* ================================================================
   PRESCRIPTION EDITOR
   ================================================================ */
const blank = () => ({
  id: null, patientId: null, status: 'draft', created: null, updated: null, spec: settings.mode || 'general',
  patient: { name: '', age: '', sex: '', phone: '', date: today(), visit: 'New' },
  cc: [], hopi: '', past: '', family: '', personal: '', prevmeds: '', allergies: [],
  vitals: {}, exam: {}, codes: {}, dx: [], meds: [], proc: [], ix: [], adv: [], fu: { date: '', note: '' }, prevOffer: null
});
const slug = s => s.toLowerCase().replace(/[^a-z]+/g, '-').replace(/-$/, '');
// Fill defaults for older records; converts psychiatry-pad records (mse/mseNotes) to exam panels.
function normRx(r) {
  const o = { ...blank(), spec: 'general', ...r, vitals: { ...(r.vitals || {}) }, exam: { ...(r.exam || {}) }, codes: { ...(r.codes || {}) } };
  if (r.mse || r.mseNotes) {
    for (const [d, a] of Object.entries(r.mse || {})) if (a?.length) o.exam['mse.' + slug(d)] = a;
    if (String(r.mseNotes || '').trim()) o.exam['mse.notes'] = r.mseNotes;
    if (!r.spec) o.spec = 'psych';
    delete o.mse; delete o.mseNotes;
  }
  return o;
}
let S = blank();
let curPatient = null;
const curSpecId = () => (route.name === 'rx' && S.spec) || settings.mode || 'general';
const clean = r => { const c = structuredClone(r); c.meds.forEach(m => delete m._learned); delete c._edited; return c; };
const persist = debounce(async () => {
  if (!S.id) return;
  S.updated = Date.now();
  await DB.put('rx', clean(S));
  if (route.name === 'rx') $('#top-sub').textContent = (S.status === 'draft' ? 'Draft' : 'Finalised') + ' · saved ✓';
}, 400);
function changed() { S._edited = true; if (route.name === 'rx') $('#top-sub').textContent = 'Saving…'; persist(); }
const isEmptyRx = r => !r.cc.length && !r.hopi.trim() && !r.meds.length && !r.dx.length && !r.ix.length && !r.adv.length && !r.proc.length && !r.past.trim()
  && !r.family.trim() && !r.personal.trim() && !r.prevmeds.trim() && !Object.keys(r.exam).length && !Object.values(r.vitals).some(Boolean) && !r.fu.date && !r.prevOfferTouched;

// What reception entered (queue entry): vitals, complaints, allergies, visit type, age/sex. Existing values win
// over nothing, reception's values fill the gaps.
function applyReception(r, d) {
  if (!d) return r;
  r.vitals = { ...(d.vitals || {}), ...Object.fromEntries(Object.entries(r.vitals || {}).filter(([, v]) => v)) };
  for (const t of d.cc || []) if (!r.cc.some(c => norm(c.t) === norm(t))) r.cc.push({ t, d: '' });
  for (const t of d.allergies || []) if (!r.allergies.some(x => norm(x) === norm(t))) r.allergies.push(t);
  if (d.visit) r.patient.visit = d.visit;
  if (d.age) r.patient.age = d.age;
  if (d.sex && !r.patient.sex) r.patient.sex = d.sex;
  return r;
}
async function startNewRx(p, pre) {
  const hist = await rxOf(p.id);
  const reuse = async r => { if (pre) await DB.put('rx', applyReception(normRx(r), pre)); go('/rx/' + r.id); return r.id; };
  const emptyDraft = hist.find(r => r.status === 'draft' && isEmptyRx(normRx(r)));
  if (emptyDraft) return reuse(emptyDraft);
  const draft = hist.find(r => r.status === 'draft');
  if (draft && confirm(`${p.name} has an unfinished prescription from ${fmtDate(draft.patient?.date)}.\n\nOK – continue it\nCancel – start a new one`)) return reuse(draft);
  const last = hist.find(isFinal);
  const r = blank();
  Object.assign(r, { id: uid(), patientId: p.id, created: Date.now(), updated: Date.now(), spec: settings.mode || 'general', allergies: [...(p.allergies || [])] });
  if (p.mock) r.mock = true; // a visit of a sample patient is sample data too
  r.patient = { name: p.name, age: ageOf(p), sex: p.sex || '', phone: p.phone || '', uhid: p.uhid || '', date: today(), visit: last ? 'Follow-up' : 'New' };
  if ((p.risk || []).length) r.risk = [...p.risk];
  if (last && (last.meds.length || last.dx.length)) r.prevOffer = { date: last.patient.date, meds: structuredClone(last.meds), dx: [...last.dx], ix: [...(last.ix || [])], adv: [...(last.adv || [])] };
  // Obstetric history and pregnancy status belong to the patient: carry them into the new visit.
  Object.assign(r.exam, hxForNewRx(p, last));
  applyReception(r, pre);
  await DB.put('rx', r);
  go('/rx/' + r.id);
  return r.id;
}
// Today's queue (sync.js) → the patient (matched by mobile, else by exact name) and a new prescription
// with reception's details filled in.
async function startFromQueue(d) {
  const own = patients.filter(x => !x.mock), nm = norm(d.name), ph = digits(d.phone).slice(-10);
  let p = null;
  if (ph.length === 10) {
    const same = own.filter(x => digits(x.phone).endsWith(ph));
    p = same.find(x => norm(x.name) === nm) || same.find(x => norm(x.name).split(' ')[0] === nm.split(' ')[0]) || null;
  }
  if (!p) { // by name only when the numbers can't disagree
    const same = own.filter(x => norm(x.name) === nm && (!ph || !digits(x.phone)));
    if (same.length === 1) p = same[0];
  }
  if (!p) p = { id: uid(), created: today(), rxCount: 0, lastVisit: '', lastDx: '', sumV: SUM_V, name: d.name, phone: d.phone || '', sex: d.sex || '', uhid: await nextUhid(), allergies: [] };
  else p = { ...p, sex: p.sex || d.sex || '', phone: p.phone || d.phone || '' };
  setAge(p, d.age);
  for (const t of d.allergies || []) if (!(p.allergies || []).some(x => norm(x) === norm(t))) p.allergies = [...(p.allergies || []), t];
  await DB.put('patients', p); await loadPatients();
  depth++; history.pushState({ d: depth }, '', '#/p/' + p.id); route = parse(); curPatient = p;
  const rxId = await startNewRx(p, d);
  return { patientId: p.id, rxId };
}
async function leaveEditor() {
  if (!S.id) return;
  await persist.flush();
  if (S.status === 'draft' && isEmptyRx(S)) await DB.del('rx', S.id);
  else if (S.status !== 'draft' && S._edited) autoSync(clean(S)); // a finished prescription changed without "Save & send"
  S = blank();
}

/* Patient strip */
const pf = { age: '#p-age', sex: '#p-sex', date: '#p-date' };
for (const [k, s] of Object.entries(pf)) $(s).addEventListener('input', e => {
  S.patient[k] = e.target.value; changed();
  if (k === 'date') document.querySelectorAll('.ob-calc').forEach(b => renderObCalc(b.id.replace('ob-calc-', ''))); // GA is counted to the visit date
});
$('#p-visit').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; S.patient.visit = b.dataset.v; renderVisit(); changed(); });
function renderVisit() { [...$('#p-visit').children].forEach(b => b.classList.toggle('on', b.dataset.v === S.patient.visit)); }
$('#p-spec').innerHTML = SP.ORDER.map(id => `<option value="${id}">${esc(SP.SPECS[id].label)}</option>`).join('');
$('#p-spec').addEventListener('change', e => { S.spec = e.target.value; changed(); renderVitals(); renderExam(); renderAdvQuick(); renderProcQuick(); renderFuQuick(); renderPhraseChipsAll(); });

/* Allergies in the editor (kept on the patient too) */
const renderRxAlg = () => allergyChips($('#rx-alg-chips'), S.allergies, () => { renderRxAlg(); saveAlgToPatient(); changed(); });
async function saveAlgToPatient() {
  const p = patients.find(x => x.id === S.patientId); if (!p) return;
  p.allergies = [...S.allergies]; await DB.put('patients', p);
}
attachAC($('#rx-alg'), { field: 'alg', onPick: t => { if (!S.allergies.some(x => norm(x) === norm(t))) S.allergies.push(t); learn('alg', t); $('#rx-alg').value = ''; renderRxAlg(); saveAlgToPatient(); changed(); } });

/* Chief complaints */
function renderCC() {
  const box = $('#cc-list'); box.innerHTML = '';
  S.cc.forEach((c, i) => {
    const row = el('div', { class: 'crow' });
    row.innerHTML = `<div class="cterm">${esc(c.t)}</div><div class="ac"><input placeholder="since…" value="${esc(c.d)}" autocomplete="off" enterkeyhint="done" aria-label="Duration"></div><button class="x" type="button" aria-label="Remove">×</button>`;
    const wrap = el('div'); wrap.appendChild(row);
    const inp = row.querySelector('input');
    inp.addEventListener('input', () => { S.cc[i].d = inp.value; changed(); });
    attachAC(inp, { field: 'dur', mount: wrap, showOnFocus: true, allowAdd: false, keepFocus: false,
      source: async q => q ? search('dur', q, 6) : uniq([...learnedTop('dur', 4), ...SP.BASE.durations.slice(4, 12)]).slice(0, 8).map(t => ({ t })),
      onPick: t => { inp.value = t; S.cc[i].d = t; changed(); } });
    row.querySelector('.x').onclick = () => { S.cc.splice(i, 1); renderCC(); changed(); };
    box.appendChild(wrap);
  });
}
const pickCode = (t, it) => { if (it?.code) S.codes[norm(t)] = 'sct|' + it.code; };
attachAC($('#cc-input'), { field: 'cc', onPick: (t, it) => {
  if (!S.cc.some(c => norm(c.t) === norm(t))) S.cc.push({ t, d: '' });
  pickCode(t, it); learn('cc', t); $('#cc-input').value = ''; renderCC(); changed();
} });

/* Phrase textareas (HOPI, history) */
const phraseAreas = {};
$$('.phrase').forEach(div => {
  const field = div.dataset.field;
  const ta = el('textarea', { rows: div.dataset.rows || 3, placeholder: div.dataset.placeholder || 'Type or tap…', id: 'f-' + field });
  const acWrap = el('div', { class: 'ac' }); acWrap.appendChild(ta);
  const chips = el('div', { class: 'pchips' });
  div.append(acWrap, chips);
  const fragment = () => { const v = ta.value.slice(0, ta.selectionEnd ?? ta.value.length); const m = v.match(/[^.\n;]*$/); return m ? m[0] : ''; };
  attachAC(ta, {
    field, allowAdd: false,
    source: async () => { const f = fragment().trim(); return f.length >= 2 ? search(field, f, 5) : []; },
    onPick: t => {
      const end = ta.selectionEnd ?? ta.value.length, frag = fragment();
      const before = ta.value.slice(0, end - frag.length), after = ta.value.slice(end);
      const lead = before && !/[\s\n]$/.test(before) ? ' ' : '';
      ta.value = before + lead + t + '. ' + after.replace(/^\s*/, '');
      const pos = (before + lead + t + '. ').length; ta.setSelectionRange(pos, pos);
      S[field] = ta.value; changed(); renderPhraseChips(field);
    }
  });
  ta.addEventListener('keydown', e => { if (e.key === 'Enter' && !acWrap.querySelector('.sugg li.active')) e.stopImmediatePropagation(); }, true);
  ta.addEventListener('input', () => { S[field] = ta.value; changed(); });
  chips.addEventListener('pointerdown', e => e.preventDefault());
  chips.addEventListener('click', e => {
    const b = e.target.closest('.pchip'); if (!b) return;
    const v = ta.value.replace(/\s+$/, '');
    ta.value = v + (v && !/[.\n]$/.test(v) ? '. ' : v ? ' ' : '') + b.dataset.t + '. ';
    S[field] = ta.value; changed(); renderPhraseChips(field);
  });
  phraseAreas[field] = { ta, chips };
});
function renderPhraseChips(field) {
  const { ta, chips } = phraseAreas[field];
  const used = norm(ta.value);
  const mine = [...learnedFor(field).values()].sort((a, b) => b.n - a.n).map(r => ({ t: r.t, mine: true }));
  const cur = curated(field, curSpecId())[0].map(t => ({ t }));
  const seen = new Set(); const out = [];
  for (const c of [...mine, ...cur]) { const k = norm(c.t); if (seen.has(k) || used.includes(k)) continue; seen.add(k); out.push(c); if (out.length >= 40) break; }
  chips.innerHTML = out.map(c => `<button type="button" class="pchip${c.mine ? ' mine' : ''}" data-t="${esc(c.t)}">${esc(c.t)}</button>`).join('');
  chips.hidden = !out.length;
}
const renderPhraseChipsAll = () => Object.keys(phraseAreas).forEach(renderPhraseChips);
const learnPhrases = (field, text) => String(text || '').split(/[.\n;]+/).map(s => s.trim()).filter(s => s.length >= 3 && s.length <= 120).forEach(s => learn(field, s));

/* Vitals */
const bmiOf = v => { const w = parseFloat(v.wt), h = parseFloat(v.ht) / 100; return w && h ? (w / (h * h)).toFixed(1) : ''; };
const extraVitals = new Set();
function renderVitals() {
  const keys = uniq([...specOf(S.spec).vitals, ...extraVitals, ...Object.keys(S.vitals).filter(k => S.vitals[k])]).filter(k => SP.VITALS[k]);
  const box = $('#vitals');
  box.innerHTML = keys.map(k => { const v = SP.VITALS[k], lab = k === 'temp' ? `Temp (°${settings.tempUnit === 'C' ? 'C' : 'F'})` : v.label;
    return `<div class="field"><label for="v-${k}">${esc(lab)}</label><input id="v-${k}" data-v="${k}" inputmode="${v.im}" placeholder="${esc(k === 'temp' ? (settings.tempUnit === 'C' ? '°C' : '°F') : v.ph)}" value="${esc(S.vitals[k] || '')}"></div>`; }).join('');
  const others = Object.keys(SP.VITALS).filter(k => !keys.includes(k));
  $('#vitals-more').innerHTML = others.map(k => `<button type="button" data-k="${k}">＋ ${esc(SP.VITALS[k].label)}</button>`).join('');
  renderBMI();
}
$('#vitals').addEventListener('input', e => { const k = e.target.dataset.v; if (!k) return; S.vitals[k] = e.target.value; renderBMI(); changed(); });
$('#vitals-more').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; extraVitals.add(b.dataset.k); renderVitals(); $('#v-' + b.dataset.k)?.focus(); });
function renderBMI() { const b = bmiOf(S.vitals); $('#v-bmi').textContent = b ? `BMI ${b} kg/m²` : ''; }

/* ---------------- Examination panels (from specs.js) ---------------- */
const exKey = (p, f) => `${p}.${f}`;
const hasVal = v => v != null && v !== '' && !(Array.isArray(v) && !v.length) && !(typeof v === 'object' && !Array.isArray(v) && !Object.values(v).some(x => x && (typeof x !== 'object' || Object.values(x).some(Boolean))));
const panelHasData = id => SP.PANELS[id]?.fields.some(f => hasVal(S.exam[exKey(id, f.id)]));
function panelIds(r = S) {
  const own = specOf(r.spec).panels;
  const withData = Object.keys(SP.PANELS).filter(id => SP.PANELS[id].fields.some(f => hasVal(r.exam[exKey(id, f.id)])));
  return uniq([...own, ...(settings.extraPanels || []), ...withData]);
}
const tokens = v => String(v || '').split(/\s*,\s*/).filter(Boolean);
function setEx(key, v) { if (hasVal(v)) S.exam[key] = v; else delete S.exam[key]; changed(); }
const openPanels = new Set();
function renderExam() {
  const box = $('#exam'); box.innerHTML = '';
  const own = new Set(specOf(S.spec).panels);
  for (const id of panelIds()) {
    const p = SP.PANELS[id];
    const d = el('details', { class: 'card panel', id: 'panel-' + id });
    d.open = own.has(id) || panelHasData(id) || openPanels.has(id);
    d.addEventListener('toggle', () => d.open ? openPanels.add(id) : openPanels.delete(id));
    d.innerHTML = `<summary><h2>${esc(p.title)}</h2></summary><div class="fx-grid"></div>`;
    const grid = d.querySelector('.fx-grid');
    for (const f of p.fields) grid.appendChild(fieldEl(id, f));
    box.appendChild(d);
  }
}
function quickRow(opts, isOn, onTap, cls = 'quick') {
  const q = el('div', { class: cls });
  q.innerHTML = opts.map(o => `<button type="button" class="${isOn(o) ? 'on' : ''}" data-o="${esc(o)}">${esc(o)}</button>`).join('');
  q.addEventListener('pointerdown', e => { if (e.target.closest('button')) e.preventDefault(); });
  q.addEventListener('click', e => { const b = e.target.closest('button'); if (b) onTap(b.dataset.o, b, q); });
  return q;
}
function fieldEl(pid, f) {
  const key = exKey(pid, f.id), v = S.exam[key];
  const wrap = el('div', { class: `fx fx-${f.type}${f.small ? ' s' : ''}` });
  wrap.appendChild(el('div', { class: 'lbl' }, esc(f.label) + (f.unit && f.type === 'num' ? ` <span class="u">${esc(f.unit)}</span>` : '')));
  const learnKey = 'ex:' + key;
  switch (f.type) {
    case 'chips': {
      const sel = Array.isArray(v) ? v : [];
      const opts = uniq([...f.opts, ...learnedTop(learnKey, 8), ...sel]);
      const q = quickRow(opts, o => sel.includes(o), (o, b) => {
        const cur = Array.isArray(S.exam[key]) ? [...S.exam[key]] : []; const i = cur.indexOf(o);
        i >= 0 ? cur.splice(i, 1) : cur.push(o); setEx(key, cur); b.classList.toggle('on', i < 0);
      });
      const own = el('div', { class: 'mse-own' }, `<input autocomplete="off" enterkeyhint="done" placeholder="${esc(f.ph || 'Write your own…')}" aria-label="${esc(f.label)}: write your own"><button type="button" class="btn ghost sm">Add</button>`);
      const inp = own.querySelector('input');
      const add = () => { const t = inp.value.trim(); if (!t) return; const cur = Array.isArray(S.exam[key]) ? [...S.exam[key]] : []; if (!cur.includes(t)) cur.push(t); setEx(key, cur); learn(learnKey, t); wrap.replaceWith(fieldEl(pid, f)); };
      own.querySelector('button').onclick = add;
      inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
      wrap.append(q, own); break;
    }
    case 'one':
      wrap.appendChild(quickRow(f.opts, o => v === o, (o, b, q) => {
        const nv = S.exam[key] === o ? '' : o; setEx(key, nv);
        q.querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.o === nv));
        if (f.id === 'preg') renderObCalc(pid);
      }));
      break;
    case 'num': case 'date': {
      const inp = el('input', { type: f.type === 'date' ? 'date' : 'text', inputmode: f.type === 'num' ? 'decimal' : 'none', value: v || '', placeholder: f.ph || '', 'aria-label': f.label });
      if (f.type === 'date') inp.removeAttribute('inputmode');
      inp.addEventListener('input', () => { setEx(key, inp.value.trim()); if (f.calc === 'lmp') renderObCalc(pid); });
      wrap.appendChild(inp);
      if (f.calc === 'lmp') { wrap.classList.add('wide'); wrap.appendChild(el('div', { class: 'ob-calc', id: 'ob-calc-' + pid })); setTimeout(() => renderObCalc(pid)); }
      break;
    }
    case 'text': {
      const inp = el('input', { value: v || '', placeholder: f.ph || '', autocomplete: 'off', 'aria-label': f.label, enterkeyhint: 'done' });
      inp.addEventListener('input', () => setEx(key, inp.value));
      inp.addEventListener('change', () => { if (inp.value.trim().length >= 3 && !(f.opts || []).includes(inp.value.trim())) learn(learnKey, inp.value.trim()); });
      wrap.appendChild(inp);
      const opts = uniq([...(f.opts || []), ...learnedTop(learnKey, 6)]);
      if (opts.length) wrap.appendChild(quickRow(opts, o => tokens(inp.value).includes(o), (o, b) => {
        const t = tokens(inp.value); const i = t.indexOf(o); i >= 0 ? t.splice(i, 1) : t.push(o);
        inp.value = t.join(', '); setEx(key, inp.value); b.classList.toggle('on', i < 0);
      }, 'pchips'));
      break;
    }
    case 'lr': {
      const val = { r: '', l: '', ...(v || {}) };
      const pair = el('div', { class: 'lr-pair' }); wrap.appendChild(pair);
      for (const side of ['r', 'l']) {
        const row = el('div', { class: 'lr-row' });
        row.appendChild(el('span', { class: 'lr-side' }, side.toUpperCase()));
        const body = el('div', { class: 'lr-body' });
        const inp = el('input', { value: val[side] || '', autocomplete: 'off', inputmode: f.num ? 'decimal' : 'text', placeholder: side === 'r' ? 'Right' : 'Left', 'aria-label': `${f.label} ${side === 'r' ? 'right' : 'left'}` });
        const save = () => { const cur = { r: '', l: '', ...(S.exam[key] || {}) }; cur[side] = inp.value.trim(); setEx(key, cur); };
        inp.addEventListener('input', save);
        body.appendChild(inp);
        if (f.opts?.length) body.appendChild(quickRow(f.opts, o => f.multi ? tokens(inp.value).includes(o) : inp.value === o, (o, b, q) => {
          if (f.multi) { const t = tokens(inp.value); const i = t.indexOf(o); i >= 0 ? t.splice(i, 1) : t.push(o); inp.value = t.join(', '); b.classList.toggle('on', i < 0); }
          else { inp.value = inp.value === o ? '' : o; q.querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.o === inp.value)); }
          save();
        }, 'pchips'));
        row.appendChild(body); pair.appendChild(row);
      }
      if (f.opts?.length && !f.multi) {
        const same = el('button', { type: 'button', class: 'linkbtn' }, 'Copy right → left');
        same.onclick = () => { const cur = { r: '', l: '', ...(S.exam[key] || {}) }; cur.l = cur.r; setEx(key, cur); wrap.replaceWith(fieldEl(pid, f)); };
        wrap.appendChild(same);
      }
      break;
    }
    case 'teeth': wrap.appendChild(teethEl(key)); break;
    case 'refraction': wrap.appendChild(refractionEl(key)); break;
  }
  return wrap;
}
function renderObCalc(pid) {
  const box = $('#ob-calc-' + pid); if (!box) return;
  const lmp = S.exam[exKey(pid, 'lmp')], preg = S.exam[exKey(pid, 'preg')] === 'Pregnant';
  const ob = lmp && FM.obDates(lmp, S.patient.date);
  box.innerHTML = ob && preg ? `<b>EDD ${longDate(ob.edd)}</b>${ob.ga ? ` · GA ${ob.ga}` : ''}` : (lmp && !preg ? '<span class="muted">Mark “Pregnant” to see EDD and GA</span>' : '');
}

/* Dental chart */
let toothKid = false;
// "Caries, Tender → RCT, Crown"
const toothText = t => [(t.f || []).join(', '), (t.p || []).length ? '→ ' + t.p.join(', ') : ''].filter(Boolean).join(' ');
function teethEl(key) {
  const box = el('div', { class: 'teeth' });
  const T = SP.TEETH, data = S.exam[key] || {};
  const btn = n => { const t = data[n] || {}; const f = t.f || [], p = t.p || [];
    const cls = f.includes('Missing') ? 'miss' : f.some(x => /caries|fractured|root stump|tender/i.test(x)) ? 'bad' : f.length ? 'done' : '';
    return `<button type="button" class="tooth ${cls}${p.length ? ' plan' : ''}" data-n="${n}" title="${esc([...f, ...p].join(', '))}">${n}</button>`; };
  const quad = (list, cls) => `<div class="quad ${cls}">${list.map(btn).join('')}</div>`;
  const up = toothKid ? T.upperKid : T.upper, lo = toothKid ? T.lowerKid : T.lower, h = up.length / 2;
  box.innerHTML = `<div class="seg mini" role="tablist"><button type="button" data-k="0" class="${toothKid ? '' : 'on'}">Permanent</button><button type="button" data-k="1" class="${toothKid ? 'on' : ''}">Primary</button></div>
    <div class="arch">${quad(up.slice(0, h), 'ur')}${quad(up.slice(h), 'ul')}${quad(lo.slice(0, h), 'lr')}${quad(lo.slice(h), 'll')}</div>
    <div class="teeth-sum">${Object.entries(data).filter(([, t]) => (t.f || []).length || (t.p || []).length).map(([n, t]) => `<div><b>${n}</b> ${esc(toothText(t))}</div>`).join('') || '<span class="muted small">Tap a tooth to chart it</span>'}</div>`;
  box.querySelector('.seg').onclick = e => { const b = e.target.closest('button'); if (!b) return; toothKid = b.dataset.k === '1'; box.replaceWith(teethEl(key)); };
  box.querySelector('.arch').onclick = e => { const b = e.target.closest('.tooth'); if (b) openTooth(key, b.dataset.n, () => box.replaceWith(teethEl(key))); };
  return box;
}
const PLAN_PROC = { Filling: 'Composite restoration', RCT: 'Root canal treatment (RCT)', Extraction: 'Extraction', Crown: 'Crown', Scaling: 'Scaling & polishing', Implant: 'Implant' };
function openTooth(key, n, after) {
  const T = SP.TEETH;
  const get = () => ({ f: [], p: [], ...((S.exam[key] || {})[n] || {}) });
  const draw = () => {
    const t = get();
    $('#tooth-title').textContent = 'Tooth ' + n;
    $('#tooth-f').innerHTML = T.findings.map(o => `<button type="button" class="${t.f.includes(o) ? 'on' : ''}" data-o="${esc(o)}">${esc(o)}</button>`).join('');
    $('#tooth-p').innerHTML = T.plans.map(o => `<button type="button" class="${t.p.includes(o) ? 'on' : ''}" data-o="${esc(o)}">${esc(o)}</button>`).join('');
  };
  const toggle = (which, o) => {
    const all = { ...(S.exam[key] || {}) }; const t = get(); const arr = t[which]; const i = arr.indexOf(o);
    i >= 0 ? arr.splice(i, 1) : arr.push(o);
    if (which === 'p' && PLAN_PROC[o]) { // keep the treatment plan in step
      const label = `${PLAN_PROC[o]} – tooth ${n}`; const j = S.proc.findIndex(x => x.t === label);
      if (i < 0 && j < 0) S.proc.push({ t: label, done: false }); if (i >= 0 && j >= 0) S.proc.splice(j, 1);
      renderProc();
    }
    if (t.f.length || t.p.length) all[n] = t; else delete all[n];
    S.exam[key] = all; if (!Object.keys(all).length) delete S.exam[key];
    changed(); draw();
  };
  $('#tooth-f').onclick = e => { const b = e.target.closest('button'); if (b) toggle('f', b.dataset.o); };
  $('#tooth-p').onclick = e => { const b = e.target.closest('button'); if (b) toggle('p', b.dataset.o); };
  $('#tooth-done').onclick = () => { $('#tooth').hidden = true; after(); };
  $('#tooth').onclick = e => { if (e.target.id === 'tooth') { $('#tooth').hidden = true; after(); } };
  draw(); $('#tooth').hidden = false;
}

/* Spectacle prescription */
function refractionEl(key) {
  const v = S.exam[key] || {};
  const box = el('div', { class: 'refr' });
  const cols = [['sph', 'SPH'], ['cyl', 'CYL'], ['axis', 'AXIS'], ['add', 'ADD'], ['va', 'VA']];
  box.innerHTML = `<table><thead><tr><th></th>${cols.map(([, l]) => `<th>${l}</th>`).join('')}</tr></thead><tbody>
    ${['r', 'l'].map(s => `<tr><th>${s.toUpperCase()}</th>${cols.map(([c]) => `<td><input data-s="${s}" data-c="${c}" inputmode="${c === 'va' ? 'text' : 'decimal'}" value="${esc(v[s]?.[c] || '')}" aria-label="${s === 'r' ? 'Right' : 'Left'} ${c}"></td>`).join('')}</tr>`).join('')}
    </tbody></table>
    <div class="refr-x"><div class="field"><label>PD (mm)</label><input data-x="pd" inputmode="decimal" value="${esc(v.pd || '')}"></div>
    <div class="field" style="flex:2"><label>Lens</label><input data-x="type" value="${esc(v.type || '')}" placeholder="Single vision / Bifocal / Progressive"></div></div>
    <div class="pchips">${['Single vision', 'Bifocal', 'Progressive', 'Anti-glare', 'Blue-cut', 'Photochromic'].map(o => `<button type="button" class="pchip" data-o="${o}">${o}</button>`).join('')}</div>`;
  const save = () => {
    const o = { r: {}, l: {} };
    box.querySelectorAll('input[data-s]').forEach(i => { if (i.value.trim()) o[i.dataset.s][i.dataset.c] = i.value.trim(); });
    box.querySelectorAll('input[data-x]').forEach(i => { if (i.value.trim()) o[i.dataset.x] = i.value.trim(); });
    setEx(key, o);
  };
  box.addEventListener('input', save);
  box.querySelector('.pchips').onclick = e => { const b = e.target.closest('button'); if (!b) return; const t = box.querySelector('[data-x=type]'); const k = tokens(t.value); const i = k.indexOf(b.dataset.o); i >= 0 ? k.splice(i, 1) : k.push(b.dataset.o); t.value = k.join(', '); save(); };
  return box;
}

/* Chip lists */
function chipList(key, field, inputSel, boxSel) {
  const render = () => {
    $(boxSel).innerHTML = S[key].map((t, i) => `<span class="chip"><span>${esc(t)}</span><button type="button" data-i="${i}" aria-label="Remove">×</button></span>`).join('');
    if (key === 'adv') renderAdvQuick();
    if (key === 'dx' || key === 'ix' || key === 'adv') renderPrevOffer();
  };
  $(boxSel).addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; S[key].splice(+b.dataset.i, 1); render(); changed(); });
  attachAC($(inputSel), { field, onPick: (t, it) => {
    if (!S[key].some(x => norm(x) === norm(t))) S[key].push(t);
    pickCode(t, it); learn(field, t); $(inputSel).value = ''; render(); changed();
  } });
  return render;
}
const renderDx = chipList('dx', 'dx', '#dx-input', '#dx-chips');
const renderIx = chipList('ix', 'ix', '#ix-input', '#ix-chips');
const renderAdv = chipList('adv', 'adv', '#adv-input', '#adv-chips');
const advOpen = new Set();
function renderAdvQuick() {
  const used = new Set(S.adv.map(norm));
  const s = specOf(S.spec);
  const curatedSet = new Set(Object.values(s.adviceGroups || {}).flat().map(norm));
  const mine = [...learnedFor('adv').values()].filter(r => !curatedSet.has(norm(r.t))).sort((a, b) => b.n - a.n).slice(0, 12).map(r => r.t);
  const groups = [...(mine.length ? [['Yours', mine]] : []), ...Object.entries(s.adviceGroups || {})];
  if (!advOpen.size && groups.length) advOpen.add(groups[0][0]);
  $('#adv-quick').innerHTML = groups.map(([g, items]) => {
    const n = items.filter(t => used.has(norm(t))).length;
    return `<details class="adv-group"${advOpen.has(g) ? ' open' : ''} data-g="${esc(g)}">
      <summary>${esc(g)}${n ? ` <span class="adv-n">${n}</span>` : ''}</summary>
      <div class="quick">${items.map(t => `<button type="button" class="${used.has(norm(t)) ? 'on' : ''}" data-t="${esc(t)}">${used.has(norm(t)) ? '✓' : '＋'} ${esc(t)}</button>`).join('')}</div>
    </details>`;
  }).join('');
}
$('#adv-quick').addEventListener('toggle', e => { const d = e.target.closest('details'); if (d) d.open ? advOpen.add(d.dataset.g) : advOpen.delete(d.dataset.g); }, true);
$('#adv-quick').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  const t = b.dataset.t, i = S.adv.findIndex(x => norm(x) === norm(t));
  if (i >= 0) S.adv.splice(i, 1); else { S.adv.push(t); learn('adv', t); }
  renderAdv(); changed();
});

/* Procedures: each is "advised" or "done today" */
function renderProc() {
  const s = specOf(S.spec);
  $('#proc-title').textContent = s.labels?.proc || 'Procedures';
  $('#proc-list').innerHTML = S.proc.map((p, i) => `<div class="proc"><span class="proc-t">${esc(p.t)}</span>
    <div class="seg mini"><button type="button" data-i="${i}" data-d="0" class="${p.done ? '' : 'on'}">Advised</button><button type="button" data-i="${i}" data-d="1" class="${p.done ? 'on' : ''}">Done</button></div>
    <button class="x" type="button" data-i="${i}" data-x="1" aria-label="Remove">×</button></div>`).join('');
  renderProcQuick();
}
function renderProcQuick() {
  const used = new Set(S.proc.map(p => norm(p.t)));
  const list = uniq([...learnedTop('proc', 6), ...(specOf(S.spec).procedures || [])]).filter(t => !used.has(norm(t))).slice(0, 14);
  $('#proc-quick').innerHTML = list.map(t => `<button type="button" class="pchip" data-t="${esc(t)}">＋ ${esc(t)}</button>`).join('');
}
$('#proc-list').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return; const i = +b.dataset.i;
  if (b.dataset.x) S.proc.splice(i, 1); else S.proc[i].done = b.dataset.d === '1';
  renderProc(); changed();
});
$('#proc-quick').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; S.proc.push({ t: b.dataset.t, done: false }); learn('proc', b.dataset.t); renderProc(); changed(); });
attachAC($('#proc-input'), { field: 'proc', onPick: (t, it) => {
  if (!S.proc.some(p => norm(p.t) === norm(t))) S.proc.push({ t, done: false });
  pickCode(t, it); learn('proc', t); $('#proc-input').value = ''; renderProc(); changed();
} });

/* Medicines */
const UNITS = ['days', 'weeks', 'months'];
const durText = m => `${m.dur} ${+m.dur === 1 ? String(m.unit || 'days').replace(/s$/, '') : m.unit || 'days'}`;
function newMed(name, comp) {
  const d = meddef.get(norm(name));
  return { name, comp: comp || d?.comp || composition.get(norm(name)) || '', freq: d?.freq || '', timing: d?.timing || '', dur: d?.dur || '', unit: d?.unit || 'days', instr: d?.instr || '', _learned: !!d };
}
attachAC($('#med-input'), { field: 'med', keepFocus: false, onPick: (t, it) => {
  S.meds.push(newMed(t, it.c)); learn('med', t);
  $('#med-input').value = ''; renderMeds(); changed();
  $$('.med').pop()?.scrollIntoView({ behavior: 'smooth', block: 'center' });
} });
const medSummary = m => [m.freq, m.timing, m.dur && durText(m)].filter(Boolean).join(' · ');

// "From last visit": medicines one by one, then diagnosis, tests and advice as groups.
const PO_GROUPS = [['dx', 'Diagnosis', 'renderDx'], ['ix', 'Tests', 'renderIx'], ['adv', 'Advice', 'renderAdv']];
const poLeft = (o, key) => (o[key] || []).filter(d => !S[key].some(x => norm(x) === norm(d)));
function renderPrevOffer() {
  const box = $('#prev-offer'); const o = S.prevOffer;
  const groups = o ? PO_GROUPS.map(([k, label]) => [k, label, poLeft(o, k)]).filter(([, , l]) => l.length) : [];
  if (!o || (!o.meds.length && !groups.length)) { box.innerHTML = ''; return; }
  box.innerHTML = `<div class="prev-offer">
    <div class="po-head"><div><b>From last visit</b><span>${fmtDate(o.date)} · continue?</span></div>
      ${o.meds.length + groups.length > 1 ? '<button type="button" class="btn sm primary" data-a="all">Repeat all</button>' : ''}</div>
    ${o.meds.map((m, i) => `<div class="po-row"><div class="po-med"><b>${esc(m.name)}</b><span>${esc(medSummary(m))}</span></div>
      <button type="button" class="po-yes" data-a="yes" data-i="${i}">✓ Add</button>
      <button type="button" class="po-no" data-a="no" data-i="${i}" aria-label="Don't add">✕</button></div>`).join('')}
    ${groups.map(([k, label, l]) => `<div class="po-row"><div class="po-med"><b>${label}</b><span>${esc(l.join('; '))}</span></div>
      <button type="button" class="po-yes" data-a="g-yes" data-k="${k}">✓ Add</button><button type="button" class="po-no" data-a="g-no" data-k="${k}" aria-label="Don't add">✕</button></div>`).join('')}
  </div>`;
}
$('#prev-offer').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  const o = S.prevOffer; const a = b.dataset.a, i = +b.dataset.i;
  const addMed = m => { if (!S.meds.some(x => norm(x.name) === norm(m.name))) S.meds.push(structuredClone(m)); };
  const addGroup = k => { poLeft(o, k).forEach(d => S[k].push(d)); o[k] = []; };
  if (a === 'all') { o.meds.forEach(addMed); o.meds = []; PO_GROUPS.forEach(([k]) => addGroup(k)); }
  if (a === 'yes') { addMed(o.meds[i]); o.meds.splice(i, 1); }
  if (a === 'no') o.meds.splice(i, 1);
  if (a === 'g-yes') addGroup(b.dataset.k);
  if (a === 'g-no') o[b.dataset.k] = [];
  S.prevOfferTouched = true;
  if (!o.meds.length && PO_GROUPS.every(([k]) => !poLeft(o, k).length)) S.prevOffer = null;
  renderDx(); renderIx(); renderAdv(); renderPrevOffer(); renderMeds(); changed();
});

function renderMeds() {
  const box = $('#med-list'); box.innerHTML = '';
  const s = specOf(S.spec), FREQ = s.frequencies || SP.BASE.frequencies;
  S.meds.forEach((m, i) => {
    const c = el('div', { class: 'med' });
    const freqs = uniq([...FREQ, ...(m.freq ? [m.freq] : [])]);
    c.innerHTML = `
      <div class="med-head"><span class="med-num">${i + 1}</span><div class="med-name">${esc(m.name)}${m.comp ? `<small class="comp">${esc(m.comp)}</small>` : ''}</div>
        <div class="med-tools"><button type="button" data-a="up" aria-label="Move up">↑</button><button type="button" data-a="edit" aria-label="Edit name">✎</button><button type="button" data-a="del" aria-label="Remove">×</button></div></div>
      ${m._learned ? '<div class="learned-note">✓ Filled from your last use</div>' : ''}
      <div class="lbl">Dose</div>
      <div class="quick q-freq">${freqs.map(f => `<button type="button" class="${m.freq === f ? 'on' : ''}" data-v="${esc(f)}">${esc(f)}</button>`).join('')}<button type="button" data-v="__custom">Other…</button></div>
      <div class="lbl">When</div>
      <div class="quick q-time">${SP.BASE.timings.map(t => `<button type="button" class="${m.timing === t ? 'on' : ''}" data-v="${esc(t)}">${esc(t)}</button>`).join('')}</div>
      <div class="med-grid">
        <div><div class="lbl">Duration</div><div class="dur"><input class="i-dur" inputmode="numeric" value="${esc(m.dur)}" placeholder="–" aria-label="Duration"><select class="i-unit" aria-label="Unit">${UNITS.map(u => `<option ${m.unit === u ? 'selected' : ''}>${u}</option>`).join('')}</select></div></div>
        <div><div class="lbl">Qty</div><input class="i-qty" readonly tabindex="-1" value="${esc(qty(m))}" placeholder="auto" aria-label="Quantity"></div>
      </div>
      <div class="lbl">Instructions</div>
      <div class="ac"><input class="i-instr" value="${esc(m.instr)}" placeholder="e.g. Complete the course" autocomplete="off" enterkeyhint="done" aria-label="Instructions"></div>`;
    const upd = () => { c.querySelector('.i-qty').value = qty(m); changed(); };
    c.querySelector('.med-tools').onclick = e => {
      const a = e.target.closest('button')?.dataset.a; if (!a) return;
      if (a === 'del') { S.meds.splice(i, 1); renderMeds(); changed(); }
      if (a === 'up' && i > 0) { [S.meds[i - 1], S.meds[i]] = [S.meds[i], S.meds[i - 1]]; renderMeds(); changed(); }
      if (a === 'edit') { const n = prompt('Medicine name', m.name); if (n && n.trim()) { m.name = n.trim(); m.comp = composition.get(norm(m.name)) || meddef.get(norm(m.name))?.comp || ''; learn('med', m.name); renderMeds(); changed(); } }
    };
    c.querySelector('.q-freq').onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      let v = b.dataset.v;
      if (v === '__custom') { v = prompt('Dose (e.g. 1-0-2, 2 puffs 1-0-1, 5 ml SOS)', m.freq || ''); if (v == null) return; v = v.trim(); }
      m.freq = m.freq === v ? '' : v; renderMeds(); changed();
    };
    c.querySelector('.q-time').onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      m.timing = m.timing === b.dataset.v ? '' : b.dataset.v;
      c.querySelectorAll('.q-time button').forEach(x => x.classList.toggle('on', x.dataset.v === m.timing)); changed();
    };
    c.querySelector('.i-dur').oninput = e => { m.dur = e.target.value.replace(/[^\d]/g, ''); upd(); };
    c.querySelector('.i-unit').onchange = e => { m.unit = e.target.value; upd(); };
    const ii = c.querySelector('.i-instr');
    ii.oninput = () => { m.instr = ii.value; changed(); };
    attachAC(ii, { field: 'instr', keepFocus: false, onPick: t => { ii.value = t; m.instr = t; learn('instr', t); changed(); } });
    box.appendChild(c);
  });
}
function perDay(freq) {
  const f = String(freq || '').replace(/½/g, '.5');
  if (!/^[\d.]+(-[\d.]+){1,3}$/.test(f)) return null;
  return f.split('-').reduce((s, x) => s + (parseFloat(x) || 0), 0);
}
function qty(m) {
  const pd = perDay(m.freq), d = parseInt(m.dur); if (!pd || !d) return '';
  // "Tab. X" / "Cap. X", and database brand names such as "Augmentin 625 Duo Tablet"
  if (!/^(tab|cap)|\b(tablets?|capsules?|tabs?|caps?)\b/i.test(m.name)) return '';
  return String(Math.ceil(pd * d * ({ days: 1, weeks: 7, months: 30 }[m.unit] || 1)));
}
function freqWords(f) {
  const n = String(f).split('-'); if (n.length !== 3 && n.length !== 4) return '';
  const lab = n.length === 3 ? ['Morning', 'Afternoon', 'Night'] : ['Morning', 'Afternoon', 'Evening', 'Night'];
  return n.map((x, i) => x !== '0' ? (x === '1' ? lab[i] : `${lab[i]} ${x}`) : null).filter(Boolean).join(' – ');
}

/* ---------------- Templates (kv 'templates'): complaints, diagnosis, medicines, tests, advice, procedures ---------------- */
let templates = [];
const TPL_KEYS = ['cc', 'dx', 'meds', 'ix', 'adv', 'proc'];
const saveTemplates = () => DB.kvSet('templates', templates);
const tplSummary = t => [t.dx?.length && t.dx.join(', '), t.meds?.length && `${t.meds.length} medicine${t.meds.length > 1 ? 's' : ''}`, t.ix?.length && `${t.ix.length} test${t.ix.length > 1 ? 's' : ''}`, t.adv?.length && `${t.adv.length} advice`].filter(Boolean).join(' · ');
function templateFrom(R, name) {
  const t = { id: uid(), name, created: Date.now() };
  for (const k of TPL_KEYS) if ((R[k] || []).length) t[k] = structuredClone(R[k]).map(x => { if (x && typeof x === 'object') delete x._learned; return x; });
  return t;
}
async function saveAsTemplate(R) {
  if (!TPL_KEYS.some(k => (R[k] || []).length)) { toast('Nothing to save yet'); return; }
  const name = prompt('Template name (e.g. “ANC 1st trimester”, “PCOS”)', R.dx?.[0] || ''); if (!name || !name.trim()) return;
  const ex = templates.find(t => norm(t.name) === norm(name));
  if (ex && !confirm(`Replace the template “${ex.name}”?`)) return;
  templates = [...templates.filter(t => t !== ex), templateFrom(R, name.trim())];
  await saveTemplates(); toast('Template saved');
}
function applyTemplate(t) {
  const has = (list, v, key) => list.some(x => norm(key ? x[key] : x) === norm(key ? v[key] : v));
  for (const c of t.cc || []) if (!has(S.cc, c, 't')) S.cc.push(structuredClone(c));
  for (const k of ['dx', 'ix', 'adv']) for (const v of t[k] || []) if (!has(S[k], v)) S[k].push(v);
  for (const m of t.meds || []) if (!has(S.meds, m, 'name')) S.meds.push(structuredClone(m));
  for (const x of t.proc || []) if (!has(S.proc, x, 't')) S.proc.push(structuredClone(x));
  renderCC(); renderDx(); renderIx(); renderAdv(); renderMeds(); renderProc(); changed();
  toast(`Added “${t.name}”`);
}
function openTemplates() {
  let q = '';
  const draw = body => {
    const list = templates.filter(t => !q || norm(t.name).includes(norm(q)) || norm(tplSummary(t)).includes(norm(q))).sort((a, b) => (b.used || 0) - (a.used || 0) || a.name.localeCompare(b.name));
    body.innerHTML = `<h3>Templates</h3>
      <input id="tpl-q" placeholder="Search templates…" autocomplete="off" value="${esc(q)}">
      <div class="tpl-list">${list.map(t => `<div class="tpl-row" data-id="${t.id}"><button type="button" class="tpl-use" data-a="use"><b>${esc(t.name)}</b><span class="muted small">${esc(tplSummary(t))}</span></button>
        <button type="button" class="x" data-a="del" aria-label="Delete template">×</button></div>`).join('') || `<p class="empty">${templates.length ? 'No match.' : 'No templates yet. Fill a prescription, then save it as a template.'}</p>`}</div>
      <div class="btn-row"><button type="button" class="btn ghost" id="tpl-close">Close</button><button type="button" class="btn primary" id="tpl-save">Save this prescription as a template</button></div>`;
    const qi = body.querySelector('#tpl-q'); qi.oninput = () => { q = qi.value; draw(body); body.querySelector('#tpl-q').focus(); body.querySelector('#tpl-q').setSelectionRange(q.length, q.length); };
    body.querySelector('.tpl-list').onclick = async e => {
      const b = e.target.closest('[data-a]'); if (!b) return; const t = templates.find(x => x.id === b.closest('.tpl-row').dataset.id); if (!t) return;
      if (b.dataset.a === 'use') { t.used = (t.used || 0) + 1; saveTemplates(); closeSheet(); applyTemplate(t); }
      if (b.dataset.a === 'del' && confirm(`Delete the template “${t.name}”?`)) { templates = templates.filter(x => x !== t); await saveTemplates(); draw(body); }
    };
    body.querySelector('#tpl-close').onclick = closeSheet;
    body.querySelector('#tpl-save').onclick = async () => { await saveAsTemplate(S); draw(body); };
  };
  openSheet('', draw);
}
$('#btn-tpl').onclick = openTemplates;

/* Follow-up */
const fuLabel = d => d % 365 === 0 ? `${d / 365} year${d > 365 ? 's' : ''}` : d % 30 === 0 ? `${d / 30} month${d > 30 ? 's' : ''}` : d % 7 === 0 ? `${d / 7} week${d > 7 ? 's' : ''}` : `${d} days`;
function renderFuQuick() { $('#fu-quick').innerHTML = (specOf(S.spec).fu || [7, 14, 30]).map(d => `<button type="button" data-d="${d}">${fuLabel(d)}</button>`).join(''); }
$('#fu-quick').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  const d = new Date((S.patient.date || today()) + 'T00:00:00'); d.setDate(d.getDate() + +b.dataset.d);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  S.fu.date = d.toISOString().slice(0, 10); $('#fu-date').value = S.fu.date;
  [...$('#fu-quick').children].forEach(x => x.classList.toggle('on', x === b)); changed();
});
$('#fu-date').addEventListener('input', e => { S.fu.date = e.target.value; [...$('#fu-quick').children].forEach(x => x.classList.remove('on')); changed(); });
$('#fu-note').addEventListener('input', e => { S.fu.note = e.target.value; changed(); });

// Jump bar
$('#jump').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; const t = $(b.dataset.t); if (!t) return;
  if (t.tagName === 'DETAILS') t.open = true; const y = t.getBoundingClientRect().top + scrollY - 112; scrollTo({ top: y, behavior: 'smooth' }); });

function renderEditor() {
  $('#rx-pt-name').textContent = S.patient.name;
  $('#rx-pt-phone').textContent = [S.patient.phone && fmtPhone(S.patient.phone), S.patient.uhid && 'ID ' + S.patient.uhid].filter(Boolean).join(' · ');
  $('#rx-pt-risk').innerHTML = riskBadges(S.risk);
  $('#p-spec').value = S.spec;
  for (const [k, s] of Object.entries(pf)) $(s).value = S.patient[k] || '';
  extraVitals.clear(); renderVisit(); renderRxAlg(); renderCC();
  for (const f of Object.keys(phraseAreas)) { phraseAreas[f].ta.value = S[f] || ''; }
  renderPhraseChipsAll();
  $('#hist-card').open = !!(S.past || S.family || S.personal || S.prevmeds);
  renderVitals(); renderExam(); renderDx(); renderIx(); renderAdv(); renderMeds(); renderPrevOffer(); renderProc();
  renderFuQuick();
  $('#fu-date').value = S.fu.date || ''; $('#fu-note').value = S.fu.note || '';
  $('#btn-finish').textContent = S.status === 'draft' ? 'Finish & send' : 'Save & send';
}

async function finish() {
  S._edited = false; // finish sends it below
  S.status = 'final'; S.finalized = S.finalized || Date.now();
  if (!S.no) { S.no = (await DB.kvGet('rxSeq', 0)) + 1; await DB.kvSet('rxSeq', S.no); }
  S.cc.forEach(c => c.d && learn('dur', c.d));
  for (const f of Object.keys(phraseAreas)) learnPhrases(f, S[f]);
  for (const m of S.meds) {
    const d = { k: norm(m.name), comp: m.comp || '', freq: m.freq, timing: m.timing, dur: m.dur, unit: m.unit, instr: m.instr };
    meddef.set(d.k, d); DB.put('meddef', d);
    if (m.instr) learn('instr', m.instr);
  }
  await persist.flush();
  const p = patients.find(x => x.id === S.patientId);
  if (p) {
    setAge(p, S.patient.age, S.patient.date); p.sex = S.patient.sex || p.sex;
    // The latest visit updates the patient's obstetric history and pregnancy status.
    const fin = (await rxOf(p.id)).filter(isFinal);
    if (fin[0]?.id === S.id) { const hx = hxPick(S.exam); if (Object.keys(hx).length) p.hx = hx; else if (p.hx && panelIds(S).some(id => /^(obstetric|menstrual)$/.test(id))) delete p.hx; }
    await refreshSummary(p.id);
  }
  autoSync(clean(S));
}
$('#btn-finish').onclick = async () => {
  if (S.status === 'draft' && isEmptyRx(S)) { toast('Prescription is empty'); return; }
  await finish();
  replace('/view/' + S.id + '?send=1');
};
$('#btn-preview').onclick = async () => {
  // An empty draft is deleted on leaving the editor, so previewing it used to drop the doctor on the home screen.
  if (S.status === 'draft' && isEmptyRx(S)) { toast('Nothing to preview yet'); return; }
  await persist.flush(); go('/view/' + S.id + '?preview=1');
};

/* ================================================================
   VIEW / PRINT / SEND
   ================================================================ */
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const longDate = iso => { if (!iso) return ''; const [y, m, d] = iso.split('-'); return `${+d} ${MONTHS[+m - 1]} ${y}`; };
const clock = t => t ? new Date(t).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true }).toUpperCase() : '';
const rxNo = R => R.no ? `RX-${String(R.patient.date || '').slice(0, 4)}-${String(R.no).padStart(4, '0')}` : `RX-${String(R.id || '').slice(-6).toUpperCase()}`;
const sec = (title, inner) => inner ? `<section class="ps"><h4>${esc(title)}</h4>${inner}</section>` : '';
const kv = (k, v) => v && String(v).trim() ? `<p class="kv"><b>${esc(k)}:</b> ${esc(String(v).trim())}</p>` : '';
// Exam panels as printable lines
function examHTML(R) {
  const out = [];
  for (const id of panelIds(R)) {
    const p = SP.PANELS[id]; const lines = []; let extra = '';
    for (const f of p.fields) {
      const v = R.exam[exKey(id, f.id)]; if (!hasVal(v)) continue;
      if (f.type === 'teeth') { for (const [n, t] of Object.entries(v)) lines.push([`Tooth ${n}`, toothText(t)]); continue; }
      if (f.type === 'refraction') {
        const cell = (s, c) => esc(v[s]?.[c] || '');
        extra = `<table class="rxt refr-p"><thead><tr><th></th><th>SPH</th><th>CYL</th><th>AXIS</th><th>ADD</th><th>VA</th></tr></thead><tbody>
          ${['r', 'l'].map(s => `<tr><td><b>${s === 'r' ? 'Right' : 'Left'}</b></td>${['sph', 'cyl', 'axis', 'add', 'va'].map(c => `<td>${cell(s, c)}</td>`).join('')}</tr>`).join('')}</tbody></table>
          ${v.pd || v.type ? `<p class="kv">${v.pd ? `<b>PD:</b> ${esc(v.pd)} mm ` : ''}${v.type ? `<b>Lens:</b> ${esc(v.type)}` : ''}</p>` : ''}`;
        continue;
      }
      if (f.type === 'lr') { lines.push([f.label, ['r', 'l'].map(s => v[s] ? `${s.toUpperCase()}: ${v[s]}` : '').filter(Boolean).join('  ·  ')]); continue; }
      if (f.type === 'date') {
        lines.push([f.label, longDate(v)]);
        if (f.calc === 'lmp' && R.exam[exKey(id, 'preg')] === 'Pregnant') { const ob = FM.obDates(v, R.patient.date); if (ob) { lines.push(['EDD', longDate(ob.edd)]); if (ob.ga) lines.push(['GA', ob.ga]); } }
        continue;
      }
      lines.push([f.label, (Array.isArray(v) ? v.join(', ') : String(v)) + (f.type === 'num' && f.unit ? ' ' + f.unit : '')]);
    }
    if (id === 'obstetric') { const g = ['g', 'p', 'a', 'l'].map(k => R.exam[exKey(id, k)]); if (g.some(Boolean)) { lines.splice(0, lines.filter(([l]) => /^[GPAL]$/.test(l)).length); lines.unshift(['GPAL', `G${g[0] || 0} P${g[1] || 0} A${g[2] || 0} L${g[3] || 0}`]); } }
    if (lines.length || extra) out.push(`<div class="kv ex"><b>${esc(p.title)}</b>${lines.length ? `<ul class="mse-l">${lines.map(([l, v]) => `<li><span>${esc(l)}</span> ${esc(v)}</li>`).join('')}</ul>` : ''}${extra}</div>`);
  }
  return out.join('');
}
function paperHTML(R) {
  const s = settings, p = R.patient, v = R.vitals, sp = specOf(R.spec);
  const b = bmiOf(v), tu = s.tempUnit === 'C' ? '°C' : '°F';
  const VU = { bp: ['BP', 'mmHg'], pulse: ['Pulse', '/min'], temp: ['Temp', tu], spo2: ['SpO₂', '%'], rr: ['RR', '/min'], wt: ['Wt', 'kg'], ht: ['Ht', 'cm'], rbs: ['RBS', 'mg/dL'], pefr: ['PEFR', 'L/min'] };
  const vit = [...Object.entries(VU).filter(([k]) => String(v[k] || '').trim()).map(([k, [l, u]]) => `${l} ${String(v[k]).trim()} ${u}`), b && `BMI ${b}`].filter(Boolean).join(' · ');
  const row = (k, val) => val ? `<dt>${k}</dt><dd>${esc(val)}</dd>` : '';
  const meds = R.meds.map(m => `<tr><td><div class="mn">${esc(m.name)}</div>${m.comp ? `<div class="mc">${esc(m.comp)}</div>` : ''}</td>
    <td class="c-fq"><span class="fq">${esc(m.freq)}</span>${freqWords(m.freq) ? `<div class="mc">${esc(freqWords(m.freq))}</div>` : ''}</td>
    <td class="c-tm">${esc(m.timing)}</td><td class="c-du">${m.dur ? esc(durText(m)) : ''}${qty(m) ? `<div class="mc">Qty ${qty(m)}</div>` : ''}</td>
    <td class="c-in">${esc(m.instr)}</td></tr>`).join('');
  const ex = s.printExam ? examHTML(R) : '';
  const assess = [
    s.printHist ? kv('Past history', R.past) + kv('Family history', R.family) + kv('Personal history', R.personal) : '',
    kv('Current / previous medication', R.prevmeds),
    s.printVitals && vit ? kv('Vitals', vit) : '',
    ex,
    R.dx.length ? `<p class="kv dx"><b>Diagnosis:</b> ${esc(R.dx.join('; '))}</p>` : ''
  ].join('');
  const procT = sp.labels?.proc || 'Procedures';
  const alg = (R.allergies || []).filter(Boolean);
  return `${letterheadHTML(s)}
    <div class="pbox">
      <div class="pbox-h">Patient &amp; consultation details</div>
      <div class="pbox-g">
        <dl>${row('Patient', p.name)}${row('Clinic ID', p.uhid)}${row('Age / Sex', [p.age && p.age + ' yrs', ({ M: 'Male', F: 'Female' })[p.sex] || p.sex].filter(Boolean).join(' / '))}${row('Mobile', p.phone && fmtPhone(p.phone))}</dl>
        <dl>${row('Doctor', s.name)}${row('Department', sp.id === 'general' ? s.spec : sp.label)}${row('Visit', p.visit && (p.visit === 'New' ? 'New consultation' : 'Follow-up'))}</dl>
        <div class="pbox-id"><b>${esc(rxNo(R))}</b><span>${longDate(p.date)}</span><span>${clock(R.finalized || R.created)}</span></div>
      </div>
      ${alg.length ? `<div class="pbox-alg"><b>Allergies:</b> ${esc(alg.join(', '))}</div>` : ''}
      ${(R.risk || []).length ? `<div class="pbox-alg"><b>High risk:</b> ${esc(R.risk.join(', '))}</div>` : ''}
    </div>
    ${sec('Chief complaints', R.cc.length ? `<p>${R.cc.map(c => esc(c.t) + (c.d ? ` – ${esc(c.d)}` : '')).join(', ')}</p>` : '')}
    ${s.printHopi && R.hopi.trim() ? sec('History of present illness', `<p>${esc(R.hopi.trim())}</p>`) : ''}
    ${sec('Clinical assessment', assess)}
    ${sec('℞ Medicines', R.meds.length ? `<table class="rxt"><thead><tr><th>Medicine</th><th>Dose</th><th>When</th><th>Duration</th><th>Instructions</th></tr></thead><tbody>${meds}</tbody></table>` : '')}
    ${sec(procT, R.proc.length ? `<ul class="adv-l px">${R.proc.map(x => `<li>${esc(x.t)}${x.done ? ' <i>(done)</i>' : ''}</li>`).join('')}</ul>` : '')}
    ${sec('Investigations', R.ix.length ? `<p>${esc(R.ix.join(', '))}</p>` : '')}
    ${sec('Advice', R.adv.length ? `<ol class="adv-l">${R.adv.map(x => `<li>${esc(x)}</li>`).join('')}</ol>` : '')}
    ${sec('Follow-up', R.fu.date || R.fu.note ? `<p>Next visit: <b>${R.fu.date ? longDate(R.fu.date) : ''}</b>${R.fu.note ? `${R.fu.date ? ' — ' : ''}${esc(R.fu.note)}` : ''}</p>` : '')}
    ${signatureHTML(s)}
    ${footerHTML(s)}`;
}
let V = null;
function renderView() {
  const paper = $('#paper');
  paper.innerHTML = paperHTML(V);
  paper.classList.toggle('compact', innerWidth < 640);
}
$('#v-edit').onclick = () => { if (history.state?.fromRx === V.id) back(); else go('/rx/' + V.id); };
$('#v-print').onclick = () => {
  const paper = $('#paper'); paper.classList.remove('compact');
  const t = document.title; document.title = pdfName(V).replace(/\.pdf$/, '');
  window.print(); document.title = t;
  paper.classList.toggle('compact', innerWidth < 640);
};
$('#v-send').onclick = () => openSend(V, false);

let sendRx = null;
function openSend(R, justSaved) {
  sendRx = R;
  $('#send-title').textContent = justSaved ? 'Prescription saved ✓' : 'Send prescription';
  $('#send-sub').textContent = `${R.patient.name} · ${fmtDate(R.patient.date)}`;
  pdfBlob = null; $('#send-pdf').textContent = 'Share as PDF';
  $('#send').hidden = false;
}
const closeSend = () => { $('#send').hidden = true; };
$('#send-close').onclick = closeSend;
$('#send').addEventListener('click', e => { if (e.target.id === 'send') closeSend(); });

const loadScript = src => new Promise((res, rej) => { if ([...document.scripts].some(s => s.src === src)) return res(); const s = el('script', { src }); s.onload = res; s.onerror = () => rej(new Error('Could not load PDF tools – check internet')); document.head.appendChild(s); });
const pdfName = R => `Prescription_${R.patient.name.replace(/[^\w]+/g, '_')}_${R.patient.date}.pdf`;
async function makePdf(R) {
  await Promise.all([
    loadScript('https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js'),
    loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js')
  ]);
  const host = el('div', { class: 'pdf-host' });
  const paper = el('article', { class: 'paper' }, paperHTML(R));
  host.appendChild(paper); document.body.appendChild(host);
  try {
    await document.fonts?.ready;
    await Promise.all([...paper.querySelectorAll('img')].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; })));
    const canvas = await window.html2canvas(paper, { scale: 2, backgroundColor: '#ffffff', windowWidth: 794 });
    const pdf = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4' });
    const img = canvas.toDataURL('image/jpeg', 0.92);
    const h = canvas.height * 210 / canvas.width;
    let y = 0;
    while (true) { pdf.addImage(img, 'JPEG', 0, -y, 210, h); y += 297; if (y >= h - 2) break; pdf.addPage(); }
    return pdf.output('blob');
  } finally { host.remove(); }
}
let pdfBlob = null;
$('#send-pdf').onclick = async () => {
  const btn = $('#send-pdf'); const R = sendRx;
  try {
    if (!pdfBlob) { btn.textContent = 'Creating PDF…'; btn.disabled = true; pdfBlob = await makePdf(R); }
    const file = new File([pdfBlob], pdfName(R), { type: 'application/pdf' });
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title: 'Prescription' }); }
      catch (e) { if (e.name === 'NotAllowedError') { btn.textContent = 'PDF ready – tap to share'; return; } if (e.name !== 'AbortError') throw e; }
    } else { download(pdfBlob, file.name); toast('PDF downloaded'); }
    btn.textContent = 'Share as PDF';
  } catch (e) { toast(e.message || 'Could not create PDF'); btn.textContent = 'Share as PDF'; }
  finally { btn.disabled = false; }
};

/* ================================================================
   ROUTER
   ================================================================ */
let route = { name: 'home' };
let depth = 0;
function parse() {
  const h = location.hash.replace(/^#/, '') || '/';
  const [path, qs] = h.split('?'); const q = new URLSearchParams(qs || '');
  const seg = path.split('/').filter(Boolean);
  if (seg[0] === 'p' && seg[2] === 'edit') return { name: 'ptedit', id: seg[1], q };
  if (seg[0] === 'p') return { name: 'patient', id: seg[1], q };
  if (seg[0] === 'rx') return { name: 'rx', id: seg[1], q };
  if (seg[0] === 'view') return { name: 'view', id: seg[1], q };
  if (seg[0] === 'new') return { name: 'new', q };
  if (seg[0] === 'settings') return { name: 'settings', q };
  if (seg[0] === 'reports') return { name: 'reports', q };
  return { name: 'home', q };
}
function go(path, extra = {}) { depth++; history.pushState({ d: depth, ...extra, fromRx: route.name === 'rx' ? S.id : undefined }, '', '#' + path); render(); }
function replace(path) { history.replaceState({ ...(history.state || {}), d: depth }, '', '#' + path); render(); }
function back() { if (depth > 0) history.back(); else replace(parentOf(route)); }
function parentOf(r) {
  if (r.name === 'rx' || r.name === 'view') { const pid = r.name === 'rx' ? S.patientId : V?.patientId; return pid ? '/p/' + pid : '/'; }
  if (r.name === 'ptedit') return '/p/' + r.id;
  return '/';
}
window.addEventListener('popstate', e => { depth = e.state?.d || 0; render(); });
$('#btn-back').onclick = back;
$('#btn-settings').onclick = () => { if (route.name !== 'settings') go('/settings'); };

function show(id, title, sub = '') {
  $$('.screen').forEach(s => s.classList.toggle('active', s.id === id));
  $('#top-title').textContent = title; $('#top-sub').textContent = sub;
  $('#btn-back').hidden = id === 'scr-home';
  $('#btn-settings').hidden = id === 'scr-settings';
  $('#btn-reports').hidden = id !== 'scr-home';
  document.body.dataset.screen = id;
}
let renderSeq = 0;
async function render() {
  const my = ++renderSeq;
  const prev = route; route = parse();
  if (prev.name === 'rx' && !(route.name === 'rx' && route.id === prev.id)) await leaveEditor();
  closeSend(); closeSheet(); $('#tooth').hidden = true; if (route.name !== 'home' || prev.name !== 'home') $('#guide').hidden = true;
  window.scrollTo(0, 0);
  if (my !== renderSeq) return;
  switch (route.name) {
    case 'home': { const sp = specOf(settings.mode);
      show('scr-home', 'ClinicMate', [settings.name, settings.modeChosen ? (sp.short || sp.label) : ''].filter(Boolean).join(' · ')); renderHome(); renderHomeAlerts(); renderBackupNag(); renderInstallBox(); break; }
    case 'new':
      show('scr-ptform', 'New patient'); openPtForm(null, route.q.get('q') || ''); break;
    case 'ptedit': {
      const p = patients.find(x => x.id === route.id); if (!p) return replace('/');
      show('scr-ptform', 'Edit patient'); openPtForm(p); break;
    }
    case 'patient': {
      const p = patients.find(x => x.id === route.id); if (!p) return replace('/');
      curPatient = p; show('scr-patient', p.name, ptMeta(p)); renderPatient(p); break;
    }
    case 'rx': {
      const r = await DB.get('rx', route.id); if (my !== renderSeq) return; if (!r) return replace('/');
      if (S.id !== r.id) S = normRx(r);
      curPatient = patients.find(x => x.id === S.patientId) || curPatient;
      show('scr-rx', S.patient.name, (S.status === 'draft' ? 'Draft' : 'Finalised') + ' · auto-saved'); renderEditor(); break;
    }
    case 'view': {
      const r = await DB.get('rx', route.id); if (my !== renderSeq) return; if (!r) return replace('/');
      V = normRx(r);
      show('scr-view', V.patient.name, fmtDate(V.patient.date) + (V.status === 'draft' ? ' · draft preview' : '')); renderView();
      if (route.q.get('send')) { openSend(V, true); history.replaceState(history.state, '', '#/view/' + V.id); }
      break;
    }
    case 'reports':
      if (route.q.get('t')) repTab = route.q.get('t');
      show('scr-reports', 'Reports'); renderReports(); break;
    case 'settings':
      show('scr-settings', 'Settings'); fillSettingsForm(); renderLearned(); renderStats(); break;
  }
}

/* ---------------- Installable app + offline (PWA) ---------------- */
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let installPrompt = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; renderInstallBox(); });
window.addEventListener('appinstalled', () => { installPrompt = null; renderInstallBox(); toast('Installed – open it from your home screen'); });
async function renderInstallBox() {
  const box = $('#install-box');
  if (isStandalone() || await DB.kvGet('installDismissed', false)) { box.hidden = true; return; }
  box.innerHTML = `<span class="ib-logo"><img src="logo.svg" alt=""></span><span style="flex:1">Use ClinicMate as an app – full screen, works offline.</span>
    <button class="btn primary sm" type="button" data-a="how">${installPrompt ? 'Install' : 'How?'}</button><button class="x" type="button" data-a="no" aria-label="Dismiss">×</button>`;
  box.hidden = false;
  box.onclick = async e => {
    const a = e.target.closest('button')?.dataset.a; if (!a) return;
    if (a === 'how') { if (installPrompt) return promptInstall(); return openGuide(); }
    if (a === 'no') { await DB.kvSet('installDismissed', true); renderInstallBox(); }
  };
}
async function promptInstall() {
  if (!installPrompt) return openGuide();
  installPrompt.prompt();
  const r = await installPrompt.userChoice; installPrompt = null;
  if (r.outcome === 'accepted') closeGuide(); else renderGuide();
  renderInstallBox();
}

/* ---------------- First-open install guide (install.js draws the steps) ---------------- */
const IG = window.INSTALLGUIDE;
let guidePlat = null;
function renderGuide() {
  if (!IG) return;
  const d = IG.detect();
  const p = guidePlat || d.platform;
  [...$('#guide-tabs').children].forEach(b => { b.classList.toggle('on', b.dataset.p === p); b.setAttribute('aria-selected', b.dataset.p === p); });
  $('#guide-where').textContent = IG.where(p);
  const note = p === d.platform ? IG.note(p, d.browser) : '';
  $('#guide-note').innerHTML = note; $('#guide-note').hidden = !note;
  const direct = !!installPrompt && p === d.platform;
  $('#guide-install').hidden = !direct;
  $('#guide-steps').innerHTML = IG.steps(p).map((s, i) => `<li class="gstep"><div class="gpic">${s.svg}</div><div class="gtxt"><span class="gnum">${i + 1}</span><span>${s.t}</span></div></li>`).join('');
  $('#guide-steps').classList.toggle('dim', direct);
}
async function openGuide() { guidePlat = null; renderGuide(); $('#guide').hidden = false; await DB.kvSet('guideSeen', true); }
function closeGuide() { $('#guide').hidden = true; }
$('#guide-tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; guidePlat = b.dataset.p; renderGuide(); });
$('#guide-install').onclick = promptInstall;
$('#guide-later').onclick = closeGuide;
$('#guide-x').onclick = closeGuide;
$('#guide').addEventListener('click', e => { if (e.target.id === 'guide') closeGuide(); });
$('#btn-guide').onclick = openGuide;
window.addEventListener('beforeinstallprompt', () => { if (!$('#guide').hidden) renderGuide(); });
const DATA_V = 'd1';
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.addEventListener('message', e => { if (e.data === 'meds-warm-done') DB.kvSet('medsOffline', DATA_V); });
  window.addEventListener('load', async () => {
    try {
      await navigator.serviceWorker.register(`sw.js?v=${APP_V}&d=${DATA_V}`);
      const reg = await navigator.serviceWorker.ready;
      if (!navigator.connection?.saveData && (await DB.kvGet('medsOffline', '')) !== DATA_V) reg.active?.postMessage('warm-meds');
    } catch {}
  });
}
window.addEventListener('offline', () => toast('Offline – everything still works'));
window.addEventListener('online', () => toast('Back online'));

/* ---------------- Boot ---------------- */
async function loadAll() {
  learned.clear();
  for (const r of await DB.all('terms')) learnedFor(r.f).set(norm(r.t), r);
  meddef = new Map((await DB.all('meddef')).map(d => [d.k, d]));
  templates = await DB.kvGet('templates', []);
  settings = { ...SETTINGS_DEFAULT, ...(await DB.kvGet('settings', {})) };
  curatedCache.clear();
  await loadPatients();
}
(async () => {
  try {
    await DB.open();
    INST = await DB.kvGet('inst', '');
    if (!INST) { INST = Math.random().toString(36).slice(2, 10); await DB.kvSet('inst', INST); }
    DB.track = !!(await DB.kvGet('fhirSync', null));
    await loadAll();
    if (patients.some(p => p.sumV !== SUM_V)) await rebuildSummaries();
  } catch { toast('Storage unavailable – data will not be saved'); }
  try { navigator.storage?.persist?.(); } catch {}
  history.replaceState({ d: 0 }, '', location.pathname + (location.hash || '#/'));
  await render();
  window.__rxStarted = true;
  // First open: onboarding, sample-data tour, then the install nudge (tour.js).
  try { await window.CMTOUR?.boot(); } catch (e) { console.error('Onboarding failed', e); }
  // Optional Google sign-in + cloud sync (sync.js).
  window.CMSYNC?.boot().catch(e => console.error('Sync failed to start', e));
  const bf = document.getElementById('boot-fail'); if (bf) bf.style.display = 'none';
  try { if (FM && (await DB.kvGet('fhirV', '')) !== FHIR_V + ':' + INST) await DB.rebuildFhir(); } catch (e) { console.error('FHIR rebuild failed', e); }
})();
// Small surface for tour.js (onboarding, demo tour, install nudge).
window.CMAPP = {
  DB, SP, specOf, specIcon, toast, esc, setMode, loadSamples, removeSamples, isStandalone, openGuide,
  get settings() { return settings; }, saveSettings: () => saveSettings.flush(),
  get route() { return route; }, get patients() { return patients; },
  // After sync brings in other devices' records: reload memory and redraw (not while a prescription is open).
  reload: async () => { await loadAll(); await rebuildSummaries(); fillSettingsForm(); renderLearned(); renderStats(); if (route.name !== 'rx') await render(); },
  nav: path => { history.replaceState({ d: 0 }, '', '#' + path); depth = 0; return render(); },
  install: () => (installPrompt ? promptInstall() : openGuide()), canInstall: () => !!installPrompt,
  startFromQueue, go: path => go(path)
};
window.addEventListener('pagehide', () => { persist.flush(); saveSettings.flush(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) { persist.flush(); saveSettings.flush(); } });
window.addEventListener('resize', debounce(() => { if (route.name === 'view') $('#paper').classList.toggle('compact', innerWidth < 640); }, 150));
})();
