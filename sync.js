/* ClinicMate cloud sync (optional): email + password sign-in through Supabase Auth, the doctor's mobile number in
   public.profiles, and two-way sync of the app's IndexedDB stores to public.records
   (schema: supabase/migrations/0001_clinicmate_sync.sql).

   The app stays offline-first: everything is still written to IndexedDB first. This file wraps
   DB.put / putMany / del (window.CMAPP.DB) to note which records changed, pushes them a few seconds later,
   and pulls other devices' changes (rows with seq above the last one seen). Last write wins by the time
   the change was made on the device (records.client_ts; the server never lets an older write replace a newer one).

   Not synced: sample (mock) records, the FHIR mirror (rebuilt from the records), and device-only kv keys. */
(function () {
'use strict';

// Project URL + publishable key live in config.js (shared with the reception portal).
const CONFIG = window.CM_SUPABASE || {};
const LIB = CONFIG.lib;

const SYNCED = ['patients', 'rx', 'terms', 'meddef', 'kv'];
const DEVICE_KV = new Set(['inst', 'fhirV', 'fhirSync', 'onboarded', 'tourDone', 'demoBtn', 'installAsked', 'installDismissed',
  'guideSeen', 'lead', 'medsOffline', 'lastBackup', 'lastSentMC']);
const KEYPATH = { patients: 'id', rx: 'id', terms: 'k', meddef: 'k', kv: 'k' };
const PUSH_DELAY = 3000, POLL_MS = 60000, PAGE = 500, CHUNK = 200;

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const A = () => window.CMAPP;
const digits = s => String(s ?? '').replace(/\D/g, '');
const enabled = !!(CONFIG.url && CONFIG.key);

// Links in Supabase emails (confirm address, reset password) come back as ?code=… (PKCE), with ?reset=1 for a
// password reset. rx.js rewrites the URL on boot, so read it now.
const back = (() => {
  try {
    const q = new URLSearchParams(location.search);
    const code = q.get('code'), err = q.get('error_description') || q.get('error'), reset = q.get('reset') === '1';
    if (code || err || reset) history.replaceState(history.state, '', location.pathname + location.hash);
    return { code, err, reset };
  } catch { return {}; }
})();
const here = () => location.origin + location.pathname;

/* ---------- Local sync state: a separate small IndexedDB (the app's own schema stays untouched) ----------
   pending: "store\u0001key" → { s, k, ts, del }   meta: cursor, owner (user id these records belong to) */
const SDB = {
  db: null,
  open() {
    if (this.db) return Promise.resolve();
    return new Promise((res, rej) => {
      const r = indexedDB.open('clinicmate-sync', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('pending', { keyPath: 'id' }); r.result.createObjectStore('meta', { keyPath: 'k' }); };
      r.onsuccess = () => { this.db = r.result; res(); };
      r.onerror = () => rej(r.error);
    });
  },
  tx(store, mode, fn) {
    return this.open().then(() => new Promise((res, rej) => {
      const t = this.db.transaction(store, mode), r = fn(t.objectStore(store));
      t.oncomplete = () => res(r && r.result); t.onerror = () => rej(t.error);
    }));
  },
  all(store) { return this.tx(store, 'readonly', o => o.getAll()).then(r => r || []); },
  get(store, k) { return this.tx(store, 'readonly', o => o.get(k)); },
  async meta(k, d) { const r = await this.get('meta', k); return r ? r.v : d; },
  setMeta(k, v) { return this.tx('meta', 'readwrite', o => o.put({ k, v })); },
  mark(list) { return this.tx('pending', 'readwrite', o => list.forEach(p => o.put(p))); },
  clear(store) { return this.tx(store, 'readwrite', o => o.clear()); }
};
const pid = (s, k) => s + '\u0001' + k;
const syncable = (s, v) => SYNCED.includes(s) && v && !v.mock && !(s === 'kv' && DEVICE_KV.has(v.k));

/* ---------- State ---------- */
let sb = null, session = null, profile = null, applying = false, busy = null, pushTimer = 0, pollTimer = 0;
const state = { status: enabled ? 'signed-out' : 'off', last: 0, error: '' };
const user = () => session?.user || null;

function loadLib() {
  if (window.supabase?.createClient) return Promise.resolve();
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = LIB; s.async = true; s.onload = res; s.onerror = () => rej(new Error('Could not load sign-in (offline?)'));
    document.head.appendChild(s);
  });
}
async function client() {
  if (sb) return sb;
  await loadLib();
  sb = window.supabase.createClient(CONFIG.url, CONFIG.key, {
    auth: { flowType: 'pkce', detectSessionInUrl: false, persistSession: true, autoRefreshToken: true, storageKey: 'clinicmate-auth' }
  });
  sb.auth.onAuthStateChange((ev, s) => {
    session = s;
    if (ev === 'SIGNED_OUT') { profile = null; setStatus('signed-out'); }
  });
  return sb;
}

/* ---------- Hooks on the app's DB ---------- */
function hook(DB) {
  const put = DB.put.bind(DB), putMany = DB.putMany.bind(DB), del = DB.del.bind(DB);
  const note = list => { if (applying || !list.length) return; SDB.mark(list).then(schedulePush).catch(() => {}); };
  DB.put = (s, v) => put(s, v).then(r => { if (syncable(s, v)) note([{ id: pid(s, v[KEYPATH[s]]), s, k: v[KEYPATH[s]], ts: Date.now(), del: false }]); return r; });
  DB.putMany = (s, list) => putMany(s, list).then(r => { const ts = Date.now(); note(list.filter(v => syncable(s, v)).map(v => ({ id: pid(s, v[KEYPATH[s]]), s, k: v[KEYPATH[s]], ts, del: false }))); return r; });
  DB.del = (s, k) => DB.get(s, k).then(old => del(s, k).then(r => { if (syncable(s, old)) note([{ id: pid(s, k), s, k, ts: Date.now(), del: true }]); return r; }));
}

/* ---------- Push ---------- */
function schedulePush() {
  if (!user()) return;
  clearTimeout(pushTimer); pushTimer = setTimeout(() => syncNow({ quiet: true }), PUSH_DELAY);
}
async function push() {
  const { DB } = A(), inst = await DB.kvGet('inst', '');
  const pend = await SDB.all('pending');
  let n = 0;
  for (let i = 0; i < pend.length; i += CHUNK) {
    const part = pend.slice(i, i + CHUNK), rows = [];
    for (const p of part) {
      const data = p.del ? null : await DB.get(p.s, p.k);
      if (!p.del && !data) { rows.push({ user_id: user().id, store: p.s, key: String(p.k), data: null, deleted: true, client_ts: p.ts, device: inst }); continue; }
      if (data && data.mock) continue;
      rows.push({ user_id: user().id, store: p.s, key: String(p.k), data, deleted: !!p.del, client_ts: p.ts, device: inst });
    }
    if (rows.length) {
      const { error } = await sb.from('records').upsert(rows, { onConflict: 'user_id,store,key', returning: 'minimal' });
      if (error) throw new Error(error.message);
      n += rows.length;
    }
    // Forget only what was sent and not changed again meanwhile.
    await SDB.tx('pending', 'readwrite', o => part.forEach(p => {
      const g = o.get(p.id); g.onsuccess = () => { if (g.result && g.result.ts === p.ts) o.delete(p.id); };
    }));
  }
  return n;
}

/* ---------- Pull ---------- */
async function pull() {
  const { DB } = A();
  let cursor = await SDB.meta('cursor', 0), got = 0;
  const pending = new Map((await SDB.all('pending')).map(p => [p.id, p]));
  for (;;) {
    const { data, error } = await sb.from('records').select('store,key,data,deleted,client_ts,seq')
      .gt('seq', cursor).order('seq', { ascending: true }).limit(PAGE);
    if (error) throw new Error(error.message);
    if (!data.length) break;
    applying = true;
    try {
      for (const r of data) {
        const mine = pending.get(pid(r.store, r.key));
        if (mine && mine.ts > r.client_ts) continue; // this device's change is newer: it gets pushed instead
        if (r.deleted) await DB.del(r.store, r.key);
        else if (r.data) {
          let v = r.data;
          if (r.store === 'kv' && (v.k === 'rxSeq' || v.k === 'ptSeq')) v = { k: v.k, v: Math.max(+v.v || 0, await DB.kvGet(v.k, 0)) }; // Rx and clinic ID numbers never go backwards
          if (r.store === 'kv' && DEVICE_KV.has(v.k)) continue;
          await DB.put(r.store, v);
        }
        if (mine) await SDB.tx('pending', 'readwrite', o => o.delete(mine.id));
        got++;
      }
    } finally { applying = false; }
    cursor = data[data.length - 1].seq;
    await SDB.setMeta('cursor', cursor);
    if (data.length < PAGE) break;
  }
  return got;
}

// First sync of this device for this account: take what the cloud has, then queue every local record the
// cloud does not have yet.
async function firstSync() {
  const { DB } = A();
  await pull();
  const { data, error } = await sb.from('records').select('store,key').limit(100000);
  if (error) throw new Error(error.message);
  const have = new Set(data.map(r => pid(r.store, r.key))), ts = Date.now(), list = [];
  for (const s of SYNCED) for (const v of await DB.all(s)) {
    if (!syncable(s, v)) continue;
    const k = v[KEYPATH[s]];
    if (!have.has(pid(s, k))) list.push({ id: pid(s, k), s, k, ts: s === 'kv' ? 1 : ts, del: false });
  }
  if (list.length) await SDB.mark(list);
}

async function syncNow({ quiet = false } = {}) {
  if (!enabled || !user() || !navigator.onLine) return;
  if (busy) return busy;
  busy = (async () => {
    setStatus('syncing');
    try {
      await A().saveSettings();
      const owner = await SDB.meta('owner', '');
      if (owner !== user().id) {
        if (owner && !confirm('This device was synced with a different account. Merge this device\'s records into ' + (user().email || 'this account') + '?')) {
          await signOut(); return;
        }
        await SDB.setMeta('cursor', 0); await SDB.setMeta('owner', user().id);
        await firstSync();
      }
      const got = await pull();
      const sent = await push();
      state.last = Date.now(); await SDB.setMeta('last', state.last); state.error = '';
      setStatus('synced');
      if (got) { applying = true; try { await A().reload(); } finally { applying = false; } } // derived fields only: don't send them back
      if (!quiet && (got || sent)) A().toast(`Synced ✓ ${got ? got + ' received' : ''}${got && sent ? ' · ' : ''}${sent ? sent + ' sent' : ''}`);
    } catch (e) {
      state.error = e.message || String(e); setStatus('error');
      if (!quiet) A().toast('Sync failed: ' + state.error, 4000);
    } finally { busy = null; }
  })();
  return busy;
}

/* ---------- Auth: email + password ---------- */
const emailOk = e => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
const authMsg = e => {
  const m = String(e?.message || e || '');
  if (/invalid login credentials/i.test(m)) return 'Wrong email or password';
  if (/email not confirmed/i.test(m)) return 'Confirm your email first – open the link we sent you';
  if (/already registered|already been registered|user already exists/i.test(m)) return 'An account with this email already exists – sign in instead';
  if (/rate limit/i.test(m)) return 'Too many attempts – try again in a few minutes';
  if (/password should be|weak password/i.test(m)) return 'Choose a stronger password (at least 8 characters)';
  if (/failed to fetch|network/i.test(m)) return 'No internet connection';
  return m || 'Something went wrong';
};
let authMode = 'in';
function openAuth(mode = 'in') {
  if (!enabled) return;
  const onb = $('#onb'), fromOnb = onb && !onb.hidden;
  // Prefill from onboarding (or settings) so a new doctor doesn't type the same thing twice.
  const st = A().settings;
  if (!$('#aa-name').value) $('#aa-name').value = (fromOnb && $('#ob-name').value) || st.name || '';
  if (!$('#aa-phone').value) $('#aa-phone').value = (fromOnb && $('#ob-phone').value) || st.phone || '';
  if (!$('#aa-email').value) $('#aa-email').value = (fromOnb && $('#ob-email').value) || st.email || '';
  setAuthMode(mode);
  $('#acct-auth').hidden = false;
  setTimeout(() => { const f = [...$('#aa-form').querySelectorAll('input')].find(i => !i.closest('[hidden]') && !i.value); (f || $('#aa-go')).focus(); }, 200);
}
function setAuthMode(mode) {
  authMode = mode;
  $$('#aa-form [data-modes]').forEach(e => { e.hidden = !e.dataset.modes.split(' ').includes(mode); });
  $$('#aa-tabs button').forEach(b => b.classList.toggle('on', b.dataset.m === mode));
  $('#aa-tabs').hidden = mode === 'forgot' || mode === 'reset';
  $('#aa-h').textContent = { in: 'Sign in to sync', up: 'Create your account', forgot: 'Reset your password', reset: 'Set a new password' }[mode];
  $('#aa-go').textContent = { in: 'Sign in', up: 'Create account', forgot: 'Send reset link', reset: 'Save password' }[mode];
  $('#aa-pass').autocomplete = mode === 'in' ? 'current-password' : 'new-password';
  $('#aa-err').textContent = ''; $('#aa-err').classList.remove('ok');
}
const authErr = (msg, ok) => { const e = $('#aa-err'); e.textContent = msg; e.classList.toggle('ok', !!ok); };
async function submitAuth() {
  if (!navigator.onLine) return authErr('Connect to the internet to sign in');
  const email = $('#aa-email').value.trim().toLowerCase(), pass = $('#aa-pass').value;
  const name = $('#aa-name').value.trim(), phone = normPhone($('#aa-phone').value);
  if (authMode !== 'reset' && !emailOk(email)) return authErr('Enter a valid email');
  if (authMode === 'up' && name.replace(/^dr\.?\s*/i, '').length < 2) return authErr('Enter your name');
  if (authMode === 'up' && !phone) return authErr('Enter a valid mobile number');
  if (authMode !== 'forgot' && pass.length < (authMode === 'in' ? 1 : 8)) return authErr(authMode === 'in' ? 'Enter your password' : 'Password must be at least 8 characters');
  const go = $('#aa-go'); go.disabled = true;
  try {
    await A().saveSettings();
    const c = await client();
    if (authMode === 'in') {
      const { data, error } = await c.auth.signInWithPassword({ email, password: pass });
      if (error) throw error;
      session = data.session;
    } else if (authMode === 'up') {
      const full = /^dr\b/i.test(name) ? name.replace(/^dr\.?\s*/i, 'Dr. ') : 'Dr. ' + name;
      const st = A().settings;
      const { data, error } = await c.auth.signUp({ email, password: pass, options: {
        emailRedirectTo: here(),
        data: { full_name: full, phone, speciality: st.modeChosen ? A().specOf(st.mode).label : null } } });
      if (error) throw error;
      if (data.user && Array.isArray(data.user.identities) && !data.user.identities.length) throw new Error('already registered');
      if (!data.session) { setAuthMode('in'); authErr('Account created. Open the link we emailed to ' + email + ', then sign in here.', true); return; }
      session = data.session;
    } else if (authMode === 'forgot') {
      const { error } = await c.auth.resetPasswordForEmail(email, { redirectTo: here() + '?reset=1' });
      if (error) throw error;
      authErr('If an account exists for ' + email + ', a reset link is on its way.', true); return;
    } else if (authMode === 'reset') {
      const { error } = await c.auth.updateUser({ password: pass });
      if (error) throw error;
      A().toast('Password changed');
    }
    $('#acct-auth').hidden = true; $('#aa-pass').value = '';
    await afterSignIn(true);
  } catch (e) { authErr(authMsg(e)); }
  finally { go.disabled = false; }
}
// Signed in (form, email link, or a saved session): profile, first sync, then keep syncing.
async function afterSignIn(fresh) {
  if (!user()) { setStatus('signed-out'); return; }
  setStatus('synced');
  if (fresh) A().toast('Signed in as ' + user().email);
  try { await loadProfile(); } catch (e) { console.error('Profile load failed', e); }
  if (profile?.role === 'reception') { // a front-desk account: it has no records of its own
    await sb.auth.signOut().catch(() => {}); session = null; profile = null; setStatus('signed-out');
    A().toast('This is a reception account – use clinicmate.medcortico.com/reception', 5000); return;
  }
  await syncNow({ quiet: !fresh });
  startQueue(); renderReception();
  // Signed in from onboarding on a new device: the account's settings came down, so skip the rest of setup.
  const onb = $('#onb'), app = A();
  if (onb && !onb.hidden && app.settings.modeChosen && app.settings.name) {
    onb.hidden = true; document.body.classList.remove('onb-open');
    await app.DB.kvSet('onboarded', Date.now()); await app.nav('/');
  }
  clearInterval(pollTimer);
  pollTimer = setInterval(() => { if (!document.hidden) syncNow({ quiet: true }); }, POLL_MS);
}
async function signOut() {
  if (!sb) return;
  if (await SDB.all('pending').then(p => p.length) && navigator.onLine) await syncNow({ quiet: true }).catch(() => {});
  await sb.auth.signOut().catch(() => {});
  session = null; profile = null; clearInterval(pollTimer); stopQueue();
  setStatus('signed-out'); renderReception();
  A().toast('Signed out. Sync is paused until you sign in again.');
}

/* ---------- Profile + mobile number ---------- */
async function loadProfile() {
  const { data, error } = await sb.from('profiles').select('*').eq('id', user().id).maybeSingle();
  if (error) throw new Error(error.message);
  profile = data || { id: user().id };
  const app = A(), lead = await app.DB.kvGet('lead', null), st = app.settings, meta = user().user_metadata || {};
  const patch = {};
  if (!profile.email && user().email) patch.email = user().email;
  if (!profile.name) patch.name = meta.full_name || st.name || lead?.name || null;
  if (!profile.speciality && st.modeChosen) patch.speciality = app.specOf(st.mode).label;
  if (!profile.phone) { const p = normPhone(meta.phone || lead?.phone || st.phone); if (p) patch.phone = p; }
  if (Object.keys(patch).some(k => patch[k])) await saveProfile(patch);
  const onb = $('#onb');
  if (onb && !onb.hidden) { // signed in from onboarding: fill in its fields in case setup continues
    if (!$('#ob-name').value) $('#ob-name').value = profile.name || '';
    if (!$('#ob-email').value) $('#ob-email').value = user().email || '';
    if (!$('#ob-phone').value && profile.phone) $('#ob-phone').value = profile.phone;
  } else if (!profile.phone) askPhone();
}
// Onboarding finished (tour.js): its name, mobile and speciality fill any gaps in the profile.
async function leadSaved(lead) {
  if (!user() || !profile) return;
  const patch = {};
  if (!profile.phone && normPhone(lead.phone)) patch.phone = normPhone(lead.phone);
  if (!profile.name && lead.name) patch.name = lead.name;
  if (!profile.speciality && lead.spec) patch.speciality = lead.spec;
  if (Object.keys(patch).length) await saveProfile(patch).catch(e => console.error('Profile save failed', e));
}
async function saveProfile(patch) {
  const row = { id: user().id, ...patch };
  const { data, error } = await sb.from('profiles').upsert(row, { onConflict: 'id' }).select().single();
  if (error) throw new Error(error.message);
  profile = data; renderCard();
}
// 98765 43210 / 098765 43210 / +91 98765 43210 → +919876543210; other country codes kept as typed.
function normPhone(raw) {
  const d = digits(raw).replace(/^0+/, '');
  if (d.length === 10) return '+91' + d;
  return d.length >= 11 && d.length <= 15 ? '+' + d : '';
}
function askPhone() {
  const m = $('#acct-phone'); if (!m) return;
  $('#ap-phone').value = A().settings.phone || '';
  $('#ap-err').textContent = '';
  m.hidden = false; setTimeout(() => $('#ap-phone').focus(), 200);
}

/* ---------- UI: Settings → Account & sync ---------- */
function setStatus(s) { state.status = s; renderCard(); }
// Wording that depends on whether records are backed up to the account.
const OFF_TEXT = { backup: 'Data stays on this device unless you sign in to sync. Back up weekly.', onb: 'Patient records stay on this device unless you sign in to sync.' };
function renderBackupText() {
  const on = !!user(), b = $('#backup-note'), o = $('#ob-note'), nag = $('#backup-nag');
  if (b) b.textContent = on ? 'Your records sync to your ClinicMate account automatically. A downloaded copy is optional.' : OFF_TEXT.backup;
  if (o) o.textContent = on ? 'Signed in – your records sync to your account.' : OFF_TEXT.onb;
  if (nag && on) nag.hidden = true;
}
function renderCard() {
  renderBackupText();
  const card = $('#acct-card'); if (!card) return;
  card.hidden = !enabled; if (!enabled) return;
  const u = user(), on = !!u;
  $('#acct-out').hidden = on; $('#acct-in').hidden = !on;
  if (!on) return;
  $('#acct-who').textContent = [profile?.name || u.user_metadata?.full_name, u.email].filter(Boolean).join(' · ');
  const ob = $('#ob-signin'); if (ob) ob.hidden = true;
  $('#acct-phone-line').textContent = profile?.phone ? 'Mobile: ' + profile.phone : 'Mobile: not added';
  const t = state.last ? new Date(state.last).toLocaleString() : '';
  $('#acct-status').textContent = {
    syncing: 'Syncing…', synced: 'Synced' + (t ? ' · ' + t : ''), error: '✗ ' + state.error,
    'signed-out': '', off: ''
  }[state.status] || (navigator.onLine ? '' : 'Offline – syncs when back online');
}
function wireUI() {
  wireReception();
  const on = (sel, ev, fn) => { const e = $(sel); if (e) e.addEventListener(ev, fn); };
  on('#acct-signin', 'click', () => openAuth('in'));
  on('#acct-signup', 'click', () => openAuth('up'));
  on('#ob-signin', 'click', () => openAuth('in'));
  on('#aa-tabs', 'click', e => { const b = e.target.closest('button[data-m]'); if (b) setAuthMode(b.dataset.m); });
  on('#aa-forgot', 'click', () => setAuthMode('forgot'));
  on('#aa-back', 'click', () => setAuthMode('in'));
  on('#aa-cancel', 'click', () => { $('#acct-auth').hidden = true; });
  on('#aa-form', 'submit', e => { e.preventDefault(); submitAuth(); });
  on('#acct-sync', 'click', () => syncNow());
  on('#acct-signout', 'click', () => { if (confirm('Sign out? Sync pauses until you sign in again. Your account keeps everything synced so far.')) signOut(); });
  on('#acct-edit-phone', 'click', askPhone);
  on('#ap-later', 'click', () => { $('#acct-phone').hidden = true; });
  on('#ap-form', 'submit', async e => {
    e.preventDefault();
    const p = normPhone($('#ap-phone').value);
    if (!p) { $('#ap-err').textContent = 'Enter a valid mobile number'; return; }
    try {
      await saveProfile({ phone: p });
      const app = A();
      if (!app.settings.phone) { app.settings.phone = digits(p).slice(-10); await app.saveSettings(); }
      $('#acct-phone').hidden = true; app.toast('Mobile number saved');
    } catch (err) { $('#ap-err').textContent = err.message; }
  });
  const ob = $('#ob-signin'); if (ob) ob.hidden = !enabled;
  renderCard();
}

/* ---------- Today's queue (from the reception portal) ---------- */
// Entries reception added for this doctor today (India time); live via Supabase Realtime, re-read every 30 s
// and when the app comes back to the front in case the live channel dropped.
let qRows = [], qChannel = null, qTimer = 0;
const todayIST = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
async function loadQueue() {
  if (!user() || !navigator.onLine) return;
  const { data, error } = await sb.from('queue').select('*').eq('doctor_id', user().id).eq('visit_date', todayIST()).order('token');
  if (error) { console.error('Queue load failed', error); return; }
  qRows = data || []; renderQueue();
}
function startQueue() {
  stopQueue();
  loadQueue();
  qChannel = sb.channel('queue-' + user().id)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'queue', filter: 'doctor_id=eq.' + user().id }, p => {
      const row = p.new; if (!row?.id || row.visit_date !== todayIST()) return;
      const i = qRows.findIndex(q => q.id === row.id), isNew = i < 0;
      if (isNew) qRows.push(row); else qRows[i] = row;
      qRows.sort((a, b) => a.token - b.token); renderQueue();
      if (isNew && row.status === 'waiting' && row.created_by !== user().id) A().toast(`New in queue: ${row.data?.name} (token ${row.token})`, 3500);
    })
    .subscribe();
  qTimer = setInterval(() => { if (!document.hidden) loadQueue(); }, 30000);
}
function stopQueue() { if (qChannel && sb) sb.removeChannel(qChannel); qChannel = null; clearInterval(qTimer); qRows = []; renderQueue(); }
const qesc = s => A().esc(s);
function renderQueue() {
  const box = $('#home-queue'); if (!box) return;
  const live = qRows.filter(q => q.status !== 'cancelled');
  box.hidden = !user() || !live.length;
  if (box.hidden) return;
  const waiting = live.filter(q => q.status === 'waiting');
  $('#queue-count').textContent = waiting.length ? `${waiting.length} waiting` : 'All seen ✓';
  $('#queue-list').innerHTML = live.map(q => {
    const d = q.data || {}, v = d.vitals || {};
    const vit = [v.bp && 'BP ' + v.bp, v.pulse && 'P ' + v.pulse, v.temp && 'T ' + v.temp, v.spo2 && 'SpO₂ ' + v.spo2, v.wt && v.wt + ' kg', v.ht && v.ht + ' cm', v.rbs && 'RBS ' + v.rbs].filter(Boolean).join(' · ');
    const meta = [d.age && d.age + ' y', d.sex, d.visit].filter(Boolean).join(' · ');
    const seen = q.status === 'seen';
    return `<div class="q-row${seen ? ' seen' : ''}">
      <button class="q-open" type="button" data-q="${q.id}">
        <span class="q-tok">${q.token}</span>
        <span class="q-info"><b>${qesc(d.name)}</b><span>${qesc(meta || '—')}</span>${vit ? `<span class="q-vit">${qesc(vit)}</span>` : ''}${(d.cc || []).length ? `<span class="q-vit">CC: ${qesc(d.cc.join(', '))}</span>` : ''}${d.note ? `<span class="q-note">“${qesc(d.note)}”</span>` : ''}</span>
        <span class="q-go">${seen ? 'Open' : 'Start ›'}</span>
      </button>
      ${seen ? '' : `<button class="q-x" type="button" data-qx="${q.id}" aria-label="Remove ${qesc(d.name)} from queue">×</button>`}
    </div>`;
  }).join('');
}
async function openQueue(id) {
  const q = qRows.find(x => x.id === id); if (!q) return;
  if (q.status === 'seen' && q.rx_id) { A().go('/rx/' + q.rx_id); return; }
  const { patientId, rxId } = await A().startFromQueue({ ...(q.data || {}) });
  if (q.data?.note) A().toast('Reception: ' + q.data.note, 6000);
  const { data, error } = await sb.from('queue').update({ status: 'seen', patient_id: patientId, rx_id: rxId }).eq('id', id).select().single();
  if (!error && data) { const i = qRows.findIndex(x => x.id === id); if (i >= 0) qRows[i] = data; }
}
async function removeQueue(id) {
  const q = qRows.find(x => x.id === id); if (!q || !confirm(`Remove ${q.data?.name} (token ${q.token}) from today's queue?`)) return;
  const { data, error } = await sb.from('queue').update({ status: 'cancelled' }).eq('id', id).select().single();
  if (error) { A().toast('Could not remove: ' + error.message, 4000); return; }
  const i = qRows.findIndex(x => x.id === id); if (i >= 0) qRows[i] = data; renderQueue();
}

/* ---------- Settings → Reception ---------- */
const RC_DEFAULT = ['phone'];
let rcLink = '';
const rcBase = () => location.origin + location.pathname.replace(/[^/]*$/, '') + 'reception/';
async function renderReception() {
  const card = $('#rc-card'); if (!card) return;
  card.hidden = !user();
  if (card.hidden) return;
  $('#rc-url').textContent = rcBase().replace(/^https?:\/\//, '');
  const [{ data: staff }, { data: cfg }] = await Promise.all([
    sb.from('clinic_staff').select('staff_id, name, email, created_at').eq('doctor_id', user().id).order('created_at'),
    sb.from('reception_config').select('fields').eq('doctor_id', user().id).maybeSingle()
  ]);
  $('#rc-staff').innerHTML = (staff || []).length ? `<label class="sub">Receptionists</label>` + staff.map(s => `<div class="rc-staff-row"><span><b>${qesc(s.name || 'Receptionist')}</b><span class="muted small">${qesc(s.email || '')}</span></span><button class="btn ghost sm" type="button" data-unlink="${s.staff_id}">Remove</button></div>`).join('') : '';
  const on = new Set(cfg?.fields || RC_DEFAULT);
  $$('#rc-fields input').forEach(i => { i.checked = on.has(i.value); });
}
async function invite() {
  const btn = $('#rc-invite'); btn.disabled = true;
  try {
    const { data, error } = await sb.rpc('create_staff_invite');
    if (error) throw error;
    rcLink = rcBase() + '#join=' + data;
    $('#rc-code').textContent = data.slice(0, 4) + '-' + data.slice(4); $('#rc-code-box').hidden = false;
  } catch (e) { A().toast('Could not make a code: ' + (e.message || e), 4000); }
  finally { btn.disabled = false; }
}
function wireReception() {
  const on = (sel, ev, fn) => { const e = $(sel); if (e) e.addEventListener(ev, fn); };
  on('#rc-invite', 'click', invite);
  on('#rc-share', 'click', () => {
    const msg = `Join ${A().settings.clinic || A().settings.name || 'our clinic'} on ClinicMate reception:\n${rcLink}\n\nCreate your account there; the code ${$('#rc-code').textContent} is filled in for you. It works once, for 48 hours.`;
    window.open('https://wa.me/?text=' + encodeURIComponent(msg), '_blank', 'noopener');
  });
  on('#rc-copy', 'click', async () => { try { await navigator.clipboard.writeText(rcLink); A().toast('Link copied'); } catch { prompt('Copy this link:', rcLink); } });
  on('#rc-staff', 'click', async e => {
    const b = e.target.closest('[data-unlink]'); if (!b) return;
    if (!confirm('Remove this receptionist? They will no longer be able to add patients to your queue.')) return;
    const { error } = await sb.from('clinic_staff').delete().eq('doctor_id', user().id).eq('staff_id', b.dataset.unlink);
    if (error) { A().toast('Could not remove: ' + error.message, 4000); return; }
    A().toast('Receptionist removed'); renderReception();
  });
  on('#rc-fields', 'change', async () => {
    const fields = $$('#rc-fields input').filter(i => i.checked).map(i => i.value);
    const { error } = await sb.from('reception_config').upsert({ doctor_id: user().id, fields, updated_at: new Date().toISOString() }, { onConflict: 'doctor_id' });
    A().toast(error ? 'Could not save: ' + error.message : 'Reception form updated');
  });
  on('#queue-list', 'click', e => {
    const x = e.target.closest('[data-qx]'); if (x) { removeQueue(x.dataset.qx); return; }
    const b = e.target.closest('[data-q]'); if (b) openQueue(b.dataset.q);
  });
}

/* ---------- Boot (called by rx.js once the app has loaded) ---------- */
async function boot() {
  wireUI();
  if (!enabled) return;
  hook(A().DB);
  state.last = await SDB.meta('last', 0);
  if (back.err) A().toast('Link expired or invalid: ' + back.err, 5000);
  // Only load the Supabase library when there is (or is about to be) a session.
  const hasSession = back.code || localStorage.getItem('clinicmate-auth');
  if (!hasSession) return;
  let linkFailed = false;
  try {
    const c = await client();
    if (back.code) { const { error } = await c.auth.exchangeCodeForSession(back.code); if (error) linkFailed = true; }
    session = (await c.auth.getSession()).data.session;
  } catch (e) { console.error('Session restore failed', e); }
  // An email link opened on another device/browser can't finish sign-in there (PKCE): the address is confirmed anyway.
  if (linkFailed && !user()) { openAuth('in'); authErr(back.reset ? 'Open the reset link on the device where you asked for it, or ask for a new one.' : 'Email confirmed. Sign in with your password.', !back.reset); return; }
  if (back.reset && user()) { openAuth('reset'); }
  await afterSignIn(!!back.code && !back.reset);
}
window.addEventListener('online', () => { renderCard(); syncNow({ quiet: true }); loadQueue(); });
window.addEventListener('offline', renderCard);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { syncNow({ quiet: true }); loadQueue(); } else if (user()) push().catch(() => {}); });

// "Remove all data" wipes this device only: forget sync position and sign out, so the cloud copy stays and
// signing in again brings it back.
async function deviceWiped() {
  await SDB.clear('pending').catch(() => {}); await SDB.setMeta('cursor', 0).catch(() => {}); await SDB.setMeta('owner', '').catch(() => {});
  if (user()) await signOut();
}

window.CMSYNC = {
  boot, openAuth, signOut, syncNow, deviceWiped, askPhone, leadSaved, renderQueue,
  get enabled() { return enabled; }, get user() { return user(); }, get profile() { return profile; }, get lastSync() { return state.last; }
};
})();
