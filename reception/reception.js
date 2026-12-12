/* ClinicMate reception portal (clinicmate.medcortico.com/reception).
   The front desk signs in with its own account, joins a doctor with the single-use code from the doctor's
   Settings → Reception, and adds patients to that doctor's queue for today (public.queue). The doctor's app
   shows the queue live and starts a prescription from an entry.
   Reception never sees patient records: only today's queue of the doctors it works for (RLS). */
(function () {
'use strict';
const CFG = window.CM_SUPABASE || {};
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const digits = s => String(s ?? '').replace(/\D/g, '');
const here = () => location.origin + location.pathname;
function toast(msg, ms = 2600) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), ms); }

// Always on the form: name, age, sex, height, weight and these vitals. The doctor can turn on the rest.
const VITALS = {
  bp: { label: 'BP', ph: '120/80', im: 'numeric' }, pulse: { label: 'Pulse', ph: '/min', im: 'numeric' },
  temp: { label: 'Temp', ph: '°F', im: 'decimal' }, spo2: { label: 'SpO₂', ph: '%', im: 'numeric' },
  wt: { label: 'Wt (kg)', ph: 'kg', im: 'decimal' }, ht: { label: 'Ht (cm)', ph: 'cm', im: 'decimal' },
  rr: { label: 'Resp. rate', ph: '/min', im: 'numeric', opt: true }, rbs: { label: 'RBS', ph: 'mg/dL', im: 'numeric', opt: true }
};

// Email links (confirm address, reset password) come back as ?code=… (+ ?reset=1); a join link carries #join=CODE.
const back = (() => {
  const q = new URLSearchParams(location.search), h = new URLSearchParams(location.hash.replace(/^#/, ''));
  const r = { code: q.get('code'), err: q.get('error_description') || q.get('error'), reset: q.get('reset') === '1', join: h.get('join') || '' };
  if (r.code || r.err || r.reset || r.join) history.replaceState(null, '', location.pathname);
  if (r.join) sessionStorage.setItem('rc-join', r.join);
  r.join = r.join || sessionStorage.getItem('rc-join') || '';
  return r;
})();

let sb = null, session = null, me = null, clinics = [], cur = null, queue = [], channel = null, poll = 0, visit = '';
const user = () => session?.user || null;

function show(id) { ['rc-loading', 'rc-auth', 'rc-join', 'rc-main'].forEach(x => { $('#' + x).hidden = x !== id; }); $('#rc-menu').hidden = !user(); }

/* ---------- Sign in / create account ---------- */
let mode = 'in';
function setMode(m) {
  mode = m;
  $$('#aa-form [data-modes]').forEach(e => { e.hidden = !e.dataset.modes.split(' ').includes(m); });
  $$('#aa-tabs button').forEach(b => b.classList.toggle('on', b.dataset.m === m));
  $('#aa-tabs').hidden = m === 'forgot' || m === 'reset';
  $('#aa-h').textContent = { in: 'Sign in', up: 'Create reception account', forgot: 'Reset your password', reset: 'Set a new password' }[m];
  $('#aa-go').textContent = { in: 'Sign in', up: 'Create account', forgot: 'Send reset link', reset: 'Save password' }[m];
  $('#aa-pass').autocomplete = m === 'in' ? 'current-password' : 'new-password';
  authErr('');
}
const authErr = (msg, ok) => { const e = $('#aa-err'); e.textContent = msg; e.style.color = ok ? '#15803d' : ''; };
function normPhone(raw) { const d = digits(raw).replace(/^0+/, ''); if (d.length === 10) return '+91' + d; return d.length >= 11 && d.length <= 15 ? '+' + d : ''; }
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
async function submitAuth(e) {
  e.preventDefault();
  if (!navigator.onLine) return authErr('No internet connection');
  const email = $('#aa-email').value.trim().toLowerCase(), pass = $('#aa-pass').value, name = $('#aa-name').value.trim(), phone = normPhone($('#aa-phone').value);
  if (mode !== 'reset' && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return authErr('Enter a valid email');
  if (mode === 'up' && name.length < 2) return authErr('Enter your name');
  if (mode === 'up' && !phone) return authErr('Enter a valid mobile number');
  if (mode !== 'forgot' && pass.length < (mode === 'in' ? 1 : 8)) return authErr(mode === 'in' ? 'Enter your password' : 'Password must be at least 8 characters');
  const go = $('#aa-go'); go.disabled = true;
  try {
    if (mode === 'in') { const { data, error } = await sb.auth.signInWithPassword({ email, password: pass }); if (error) throw error; session = data.session; }
    else if (mode === 'up') {
      const { data, error } = await sb.auth.signUp({ email, password: pass, options: { emailRedirectTo: here(), data: { full_name: name, phone, role: 'reception' } } });
      if (error) throw error;
      if (data.user && Array.isArray(data.user.identities) && !data.user.identities.length) throw new Error('already registered');
      if (!data.session) { setMode('in'); authErr('Account created. Open the link we emailed to ' + email + ', then sign in here.', true); return; }
      session = data.session;
    } else if (mode === 'forgot') {
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: here() + '?reset=1' }); if (error) throw error;
      authErr('If an account exists for ' + email + ', a reset link is on its way.', true); return;
    } else if (mode === 'reset') {
      const { error } = await sb.auth.updateUser({ password: pass }); if (error) throw error; toast('Password changed');
    }
    $('#aa-pass').value = '';
    await afterSignIn();
  } catch (err) { authErr(authMsg(err)); }
  finally { go.disabled = false; }
}

/* ---------- After sign-in: which doctors? ---------- */
async function afterSignIn() {
  if (!user()) { show('rc-auth'); setMode('in'); return; }
  const { data: p } = await sb.from('profiles').select('name, role').eq('id', user().id).maybeSingle();
  me = p || {};
  $('#rc-acct-who').textContent = [me.name, user().email].filter(Boolean).join(' · ');
  await loadClinics();
  if (back.join) { $('#rc-code').value = back.join; await join(); return; }
  if (!clinics.length) { openJoin(false); return; }
  pick(clinics.find(c => c.doctor_id === localStorage.getItem('rc-doc')) || clinics[0]);
}
async function loadClinics() {
  const { data, error } = await sb.rpc('my_clinics');
  if (error) { toast('Could not load your doctors: ' + error.message, 4000); clinics = []; return; }
  clinics = data || [];
}
function openJoin(cancellable) {
  $('#rc-join-cancel').hidden = !cancellable; $('#rc-join-err').textContent = '';
  show('rc-join'); setTimeout(() => $('#rc-code').focus(), 100);
}
async function join(e) {
  e?.preventDefault();
  const code = $('#rc-code').value.replace(/[^a-z0-9]/gi, '').toUpperCase();
  if (code.length < 8) { show('rc-join'); $('#rc-join-err').textContent = 'Enter the 8-character code'; return; }
  $('#rc-join-go').disabled = true;
  try {
    const { data, error } = await sb.rpc('join_clinic', { p_code: code });
    if (error) throw error;
    sessionStorage.removeItem('rc-join'); back.join = ''; $('#rc-code').value = '';
    await loadClinics();
    const c = clinics.find(x => x.doctor_id === data);
    toast('Joined ' + (c?.doctor_name || 'the doctor') + ' ✓');
    pick(c || clinics[0]);
  } catch (err) {
    sessionStorage.removeItem('rc-join'); back.join = '';
    openJoin(clinics.length > 0); $('#rc-join-err').textContent = err.message || String(err);
  } finally { $('#rc-join-go').disabled = false; }
}

/* ---------- Doctor picker + form ---------- */
function pick(c) {
  if (!c) { openJoin(false); return; }
  cur = c; localStorage.setItem('rc-doc', c.doctor_id);
  $('#rc-docs').innerHTML = clinics.length > 1 ? clinics.map(x => `<button type="button" data-id="${x.doctor_id}" class="${x.doctor_id === c.doctor_id ? 'on' : ''}">${esc(x.doctor_name || 'Doctor')}</button>`).join('') : '';
  $('#rc-sub').textContent = [c.doctor_name, c.clinic].filter(Boolean).join(' · ') || 'ClinicMate';
  const on = new Set(c.fields || []);
  $$('#rc-form [data-opt]').forEach(el => { el.hidden = !on.has(el.dataset.opt); });
  $('#f-vitals').innerHTML = Object.entries(VITALS).filter(([k, v]) => !v.opt || on.has(k)).map(([k, v]) => {
    const lab = k === 'temp' ? `Temp (°${c.temp_unit === 'C' ? 'C' : 'F'})` : v.label, ph = k === 'temp' ? (c.temp_unit === 'C' ? '°C' : '°F') : v.ph;
    return `<div class="field"><label for="v-${k}">${esc(lab)}</label><input id="v-${k}" data-v="${k}" inputmode="${v.im}" placeholder="${esc(ph)}"></div>`;
  }).join('');
  show('rc-main');
  subscribe();
  loadQueue();
}
function resetForm() {
  $('#rc-form').reset(); visit = ''; renderVisit(); $('#f-bmi').textContent = ''; $('#f-err').textContent = '';
  setTimeout(() => $('#f-name').focus(), 50);
}
function renderVisit() { $$('#f-visit button').forEach(b => b.classList.toggle('on', b.dataset.v === visit)); }
function bmi() {
  const w = parseFloat($('#v-wt')?.value), h = parseFloat($('#v-ht')?.value) / 100;
  $('#f-bmi').textContent = w && h ? `BMI ${(w / (h * h)).toFixed(1)} kg/m²` : '';
}
const split = s => String(s || '').split(/[,;\n]+/).map(x => x.trim()).filter(Boolean).slice(0, 20);
async function addPatient(e) {
  e.preventDefault();
  const name = $('#f-name').value.trim().replace(/\s+/g, ' ');
  if (!name) { $('#f-err').textContent = 'Enter the patient\'s name'; $('#f-name').focus(); return; }
  const on = new Set(cur.fields || []), vitals = {};
  $$('#f-vitals [data-v]').forEach(i => { const v = i.value.trim(); if (v) vitals[i.dataset.v] = v.slice(0, 20); });
  const data = { name: name.slice(0, 200), age: $('#f-age').value.trim().slice(0, 10), sex: $('#f-sex').value, vitals };
  if (on.has('phone') && digits($('#f-phone').value)) data.phone = $('#f-phone').value.trim().slice(0, 20);
  if (on.has('visit') && visit) data.visit = visit;
  if (on.has('cc') && split($('#f-cc').value).length) data.cc = split($('#f-cc').value);
  if (on.has('alg') && split($('#f-alg').value).length) data.allergies = split($('#f-alg').value);
  if (on.has('note') && $('#f-note').value.trim()) data.note = $('#f-note').value.trim().slice(0, 1000);
  data.by = me?.name || '';
  if (!navigator.onLine) { $('#f-err').textContent = 'No internet connection – the patient was not added'; return; }
  const go = $('#f-go'); go.disabled = true;
  try {
    const { data: row, error } = await sb.from('queue').insert({ doctor_id: cur.doctor_id, data }).select().single();
    if (error) throw error;
    toast(`Added · Token ${row.token}`, 3500);
    upsertQ(row); resetForm();
  } catch (err) {
    $('#f-err').textContent = /row-level security|violates/i.test(err.message) ? 'You are no longer linked to this doctor – ask for a new code' : (err.message || String(err));
  } finally { go.disabled = false; }
}

/* ---------- Today's queue ---------- */
async function loadQueue() {
  if (!cur) return;
  const { data, error } = await sb.from('queue').select('*').eq('doctor_id', cur.doctor_id).order('token', { ascending: true });
  if (error) return;
  queue = data || []; renderQueue();
}
function upsertQ(row) {
  if (!cur || row.doctor_id !== cur.doctor_id) return;
  const i = queue.findIndex(q => q.id === row.id);
  if (i >= 0) queue[i] = row; else queue.push(row);
  queue.sort((a, b) => a.token - b.token); renderQueue();
}
function renderQueue() {
  const waiting = queue.filter(q => q.status === 'waiting').length;
  $('#rc-q-title').textContent = queue.length ? `Today's queue · ${waiting} waiting` : '';
  $('#rc-queue').innerHTML = queue.map(q => {
    const d = q.data || {}, v = d.vitals || {};
    const meta = [d.age && d.age + ' y', d.sex, v.bp && 'BP ' + v.bp, v.wt && v.wt + ' kg'].filter(Boolean).join(' · ');
    const time = new Date(q.created_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const badge = q.status === 'seen' ? '<span class="badge done">With doctor</span>' : q.status === 'cancelled' ? '<span class="badge">Cancelled</span>' : '<span class="badge wait">Waiting</span>';
    return `<div class="q-item ${q.status}"><span class="q-tok">${q.token}</span>
      <span class="q-info"><b>${esc(d.name)}</b><span>${esc(meta || '—')} · ${esc(time)}</span></span>${badge}
      ${q.status === 'waiting' ? `<button class="q-x" type="button" data-cancel="${q.id}">Cancel</button>` : ''}</div>`;
  }).join('') || '<p class="empty">No patients in the queue yet today.</p>';
}
async function cancel(id) {
  const q = queue.find(x => x.id === id); if (!q || !confirm(`Remove ${q.data?.name} (token ${q.token}) from the queue?`)) return;
  const { data, error } = await sb.from('queue').update({ status: 'cancelled' }).eq('id', id).select().single();
  if (error) { toast('Could not cancel: ' + error.message, 4000); return; }
  upsertQ(data);
}
function subscribe() {
  if (channel) { sb.removeChannel(channel); channel = null; }
  channel = sb.channel('rc-queue-' + cur.doctor_id)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'queue', filter: 'doctor_id=eq.' + cur.doctor_id }, p => { if (p.new?.id) upsertQ(p.new); })
    .subscribe();
  clearInterval(poll); poll = setInterval(() => { if (!document.hidden) loadQueue(); }, 30000); // in case live updates drop
}

/* ---------- Wiring ---------- */
$('#aa-tabs').addEventListener('click', e => { const b = e.target.closest('button[data-m]'); if (b) setMode(b.dataset.m); });
$('#aa-forgot').onclick = () => setMode('forgot');
$('#aa-back').onclick = () => setMode('in');
$('#aa-form').addEventListener('submit', submitAuth);
$('#rc-join-form').addEventListener('submit', join);
$('#rc-join-cancel').onclick = () => pick(cur || clinics[0]);
$('#rc-docs').addEventListener('click', e => { const b = e.target.closest('button[data-id]'); if (b) pick(clinics.find(c => c.doctor_id === b.dataset.id)); });
$('#rc-form').addEventListener('submit', addPatient);
$('#f-visit').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; visit = visit === b.dataset.v ? '' : b.dataset.v; renderVisit(); });
$('#f-vitals').addEventListener('input', e => { if (/^v-(wt|ht)$/.test(e.target.id)) bmi(); });
$('#rc-queue').addEventListener('click', e => { const b = e.target.closest('[data-cancel]'); if (b) cancel(b.dataset.cancel); });
$('#rc-menu').onclick = () => { $('#rc-acct').hidden = false; };
$('#rc-acct-close').onclick = () => { $('#rc-acct').hidden = true; };
$('#rc-acct').addEventListener('click', e => { if (e.target.id === 'rc-acct') $('#rc-acct').hidden = true; });
$('#rc-add-doc').onclick = () => { $('#rc-acct').hidden = true; openJoin(clinics.length > 0); };
$('#rc-signout').onclick = async () => {
  if (!confirm('Sign out of reception on this device?')) return;
  $('#rc-acct').hidden = true; if (channel) sb.removeChannel(channel); clearInterval(poll);
  await sb.auth.signOut().catch(() => {}); session = null; cur = null; clinics = []; queue = [];
  localStorage.removeItem('rc-doc'); show('rc-auth'); setMode('in');
};
document.addEventListener('visibilitychange', () => { if (!document.hidden && cur) loadQueue(); });
window.addEventListener('online', () => { if (cur) loadQueue(); });

/* ---------- Boot ---------- */
(async () => {
  if (!CFG.url) { $('#rc-loading').textContent = 'Reception is not set up yet.'; return; }
  try {
    await new Promise((res, rej) => { const s = document.createElement('script'); s.src = CFG.lib; s.onload = res; s.onerror = () => rej(new Error('offline')); document.head.appendChild(s); });
  } catch { $('#rc-loading').textContent = 'No internet connection. Reception needs the internet – reload when you are back online.'; return; }
  sb = window.supabase.createClient(CFG.url, CFG.key, { auth: { flowType: 'pkce', detectSessionInUrl: false, persistSession: true, autoRefreshToken: true, storageKey: 'clinicmate-reception-auth' } });
  let linkFailed = false;
  if (back.code) { const { error } = await sb.auth.exchangeCodeForSession(back.code); if (error) linkFailed = true; }
  session = (await sb.auth.getSession()).data.session;
  sb.auth.onAuthStateChange((ev, s) => { session = s; if (ev === 'SIGNED_OUT') { show('rc-auth'); setMode('in'); } });
  if (!user()) {
    show('rc-auth'); setMode(back.join ? 'up' : 'in');
    if (back.err) authErr('That link has expired – ' + back.err);
    else if (linkFailed) authErr(back.reset ? 'Open the reset link on the device where you asked for it, or ask for a new one.' : 'Email confirmed. Sign in with your password.', !back.reset);
    return;
  }
  if (back.reset) { show('rc-auth'); setMode('reset'); return; }
  await afterSignIn();
})();
})();
