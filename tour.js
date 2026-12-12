/* First open: doctor details + speciality (sent to MedCortico via OpnForms), then a guided tour on sample
   patients, a one-time "Clear samples" button in the header, and a nudge to install the app.
   rx.js calls CMTOUR.boot() once the app has loaded and exposes what this file needs as window.CMAPP. */
(function () {
'use strict';
const $ = s => document.querySelector(s);
const A = () => window.CMAPP;
const digits = s => String(s ?? '').replace(/\D/g, '');
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------- Where onboarding details go ----------
   OpnForms form in the MedCortico account. Until `slug` is filled in, details are kept on the device
   (kv 'lead') and sent automatically on the first open after this is set and released.
   slug: from the form's share link (opnform.com/forms/<slug>). fields: each question's field id. */
const OPNFORM = {
  slug: '',
  fields: { name: '', phone: '', email: '', spec: '' }
};

async function flushLead() {
  const { DB } = A();
  const lead = await DB.kvGet('lead', null);
  if (!lead || lead.sent || !OPNFORM.slug || !navigator.onLine) return;
  const body = {};
  for (const [k, id] of Object.entries(OPNFORM.fields)) if (id && lead[k]) body[id] = lead[k];
  if (!Object.keys(body).length) return;
  try {
    const r = await fetch(`https://api.opnform.com/forms/${OPNFORM.slug}/answer`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body)
    });
    if (r.ok) await DB.kvSet('lead', { ...lead, sent: Date.now() });
  } catch {}
}
window.addEventListener('online', () => { if (A()) flushLead(); });

/* ---------- Onboarding ---------- */
let pickedSpec = null;
function onbPane(n) {
  $('#onb-1').hidden = n !== 1; $('#onb-2').hidden = n !== 2;
  [...$('#onb-dots').children].forEach((d, i) => d.classList.toggle('on', i < n));
  $('#onb').scrollTop = 0;
}
function openOnboarding() {
  const { SP, specIcon, settings, esc } = A();
  pickedSpec = settings.modeChosen ? settings.mode : null;
  if (settings.name) $('#ob-name').value = settings.name;
  $('#ob-spec').innerHTML = SP.ORDER.map(id => { const s = SP.SPECS[id];
    return `<button type="button" class="spec-btn${id === pickedSpec ? ' on' : ''}" data-id="${id}"><span class="spec-ico">${specIcon(id)}</span><span class="spec-txt"><b>${esc(s.short || s.label)}</b></span></button>`; }).join('');
  $('#ob-go').disabled = !pickedSpec;
  onbPane(1);
  $('#onb').hidden = false;
  document.body.classList.add('onb-open');
  setTimeout(() => { if (!$('#ob-name').value) $('#ob-name').focus(); }, 250);
}
function onbError(msg, field) {
  $('#ob-err').textContent = msg;
  if (field) { field.focus(); field.setAttribute('aria-invalid', 'true'); }
}
$('#onb-1').addEventListener('input', e => { e.target.removeAttribute('aria-invalid'); $('#ob-err').textContent = ''; });
$('#onb-1').addEventListener('submit', e => {
  e.preventDefault();
  const name = $('#ob-name').value.trim(), phone = digits($('#ob-phone').value), email = $('#ob-email').value.trim();
  if (name.replace(/^dr\.?\s*/i, '').length < 2) return onbError('Enter your name', $('#ob-name'));
  const ph = phone.replace(/^0+/, '');
  if (ph.length < 10 || ph.length > 13) return onbError('Enter a valid mobile number', $('#ob-phone'));
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return onbError('Enter a valid email', $('#ob-email'));
  onbPane(2);
});
$('#ob-spec').addEventListener('click', e => {
  const b = e.target.closest('.spec-btn'); if (!b) return;
  pickedSpec = b.dataset.id;
  [...$('#ob-spec').children].forEach(x => x.classList.toggle('on', x === b));
  $('#ob-go').disabled = false;
});
$('#ob-back').onclick = () => onbPane(1);
$('#ob-go').onclick = async () => {
  if (!pickedSpec) return;
  const app = A(), { DB, settings } = app;
  $('#ob-go').disabled = true; $('#ob-go').textContent = 'Setting up…';
  const raw = $('#ob-name').value.trim(), name = /^dr\b/i.test(raw) ? raw.replace(/^dr\.?\s*/i, 'Dr. ') : 'Dr. ' + raw;
  // 98765 43210 / 098765 43210 / +91 98765 43210 → +919876543210; other country codes kept as typed
  const d = digits($('#ob-phone').value).replace(/^0+/, ''), phone = d.length === 10 ? '+91' + d : '+' + d;
  const lead = { name, phone, email: $('#ob-email').value.trim().toLowerCase(), spec: app.specOf(pickedSpec).label, at: new Date().toISOString(), sent: false };
  await DB.kvSet('lead', lead);
  flushLead();
  window.CMSYNC?.leadSaved(lead);
  if (!settings.name) settings.name = name;
  await app.setMode(pickedSpec);
  await DB.kvSet('onboarded', Date.now());
  $('#onb').hidden = true; document.body.classList.remove('onb-open');
  $('#ob-go').textContent = 'Show me around';
  await startTour();
};

/* ---------- Header "Clear samples" (only while the tour's sample patients are on the device) ---------- */
async function renderDemoBtn() {
  const { DB, patients } = A();
  const on = !!(await DB.kvGet('demoBtn', false));
  const has = patients.some(p => p.mock);
  if (on && !has) await DB.kvSet('demoBtn', false); // removed from Settings: the button goes for good
  $('#btn-demo').hidden = !(on && has);
}
async function clearSamples(ask = true) {
  const app = A(), n = app.patients.filter(p => p.mock).length;
  if (ask && !confirm(`Delete the ${n} sample patients and their prescriptions?\nYour own patients are not touched.`)) return false;
  await app.removeSamples();
  await app.DB.kvSet('demoBtn', false);
  $('#btn-demo').hidden = true;
  await app.nav('/');
  app.toast('Samples deleted. Ready for your first patient.');
  return true;
}
$('#btn-demo').onclick = () => clearSamples(true);

/* ---------- Guided tour ---------- */
const T = { on: false, i: 0, steps: [], dir: 1, target: null, raf: 0, last: '' };

async function startTour() {
  const app = A(), { DB } = app;
  if (!app.patients.some(p => p.mock)) await app.loadSamples();
  await DB.kvSet('demoBtn', true);
  await renderDemoBtn();
  await app.nav('/'); // redraw home with the samples and the chosen speciality
  // The sample visit of the doctor's own speciality (General if there is none).
  const rxs = (await DB.all('rx')).filter(r => r.mock);
  const mode = app.settings.mode;
  const rx = rxs.find(r => r.spec === mode) || rxs.find(r => r.spec === 'general') || rxs[0];
  const pt = rx && app.patients.find(p => p.id === rx.patientId);
  if (!rx || !pt) { await app.nav('/'); return endTour(); }
  const sp = app.specOf(rx.spec), first = pt.name.split(' ')[0];
  T.steps = [
    { path: '/', sel: '#home-results', t: 'Your patients', b: 'We added a few <b>sample</b> patients so you can try everything without risk.' },
    { path: '/', sel: '.search-box', t: 'Find anyone fast', b: 'Search by name, mobile number or clinic ID.' },
    { path: '/', sel: `.pt-item[data-id="${pt.id}"]`, t: `Open ${first}'s file`, b: 'Tap the highlighted patient.', tap: true },
    { path: '/p/' + pt.id, sel: '#pt-history', t: 'Every visit in one place', b: 'Tap a visit to view, edit or repeat it.' },
    { path: '/p/' + pt.id, sel: '#btn-new-rx', t: 'New prescription', b: "Starts today's visit. Last visit's medicines come back in one tap." },
    { path: '/rx/' + rx.id, sel: '#jump', t: 'The prescription', b: 'Jump to any section from here. Everything saves as you type.' },
    { path: '/rx/' + rx.id, sel: '#exam', t: `${sp.short || sp.label} examination`, b: 'Made for your speciality. Tap findings instead of typing.' },
    { path: '/rx/' + rx.id, sel: '#c-dx', t: 'Diagnosis', b: 'Type a name or ICD-10 code. ClinicMate learns the terms you use.' },
    { path: '/rx/' + rx.id, sel: '#med-card', t: 'Medicines', b: 'Search any brand or generic. Dose, timing and days in a few taps.' },
    { path: '/rx/' + rx.id, sel: '#btn-finish', t: 'Send to the patient', b: 'Share as a PDF on WhatsApp, or print it.' },
    { path: '/view/' + rx.id, sel: '#paper', t: 'Your prescription', b: 'Add your logo, signature and clinic details in Settings ⚙.' },
    { path: '/', sel: '#btn-demo', t: 'Explore freely', b: 'The samples stay so you can try things. Delete them anytime with <b>Clear samples</b> up here.', final: true }
  ];
  T.on = true; T.dir = 1;
  document.body.classList.add('touring');
  $('#tour').hidden = false;
  loop();
  await show(0);
}

// Bottom edge of the sticky header (and the section bar in the editor).
const topEdge = () => Math.max(...['.topbar', '.screen.active .jump'].map(q => { const e = document.querySelector(q); return shown(e) ? e.getBoundingClientRect().bottom : 0; }));
const shown = el => { if (!el || !el.isConnected) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
async function waitFor(sel, ms = 2000) {
  for (let t = 0; t < ms; t += 50) { const el = document.querySelector(sel); if (shown(el)) return el; await sleep(50); }
  return null;
}
async function show(i) {
  if (!T.on) return;
  i = Math.max(0, Math.min(i, T.steps.length - 1));
  const st = T.steps[i]; T.i = i;
  if (location.hash !== '#' + st.path) await A().nav(st.path);
  const el = await waitFor(st.sel);
  if (!T.on || T.i !== i) return;
  if (!el && !st.final) return show(i + T.dir); // not on this screen (e.g. no exam panel): skip it
  T.target = el;
  if (el) {
    const tall = el.getBoundingClientRect().height > innerHeight * 0.45;
    el.scrollIntoView({ block: tall ? 'start' : 'center' });
    if (tall && !el.closest('.topbar, .bottombar, .jump')) window.scrollBy(0, -(topEdge() + 10));
  }
  renderCard(st);
  T.last = '';
}
function renderCard(st) {
  const n = T.steps.length, k = T.i + 1;
  $('#tour-card').innerHTML = `
    <div class="tc-top"><span class="tc-count">${st.final ? 'All set' : `${k} of ${n - 1}`}</span>
      ${st.final ? '' : '<button class="tc-skip" type="button" data-a="skip">Skip tour</button>'}</div>
    <h3>${st.t}</h3><p>${st.b}</p>
    <div class="tc-act">${st.final
      ? '<button class="btn ghost sm" type="button" data-a="clear">Delete samples now</button><button class="btn primary sm" type="button" data-a="done">Start exploring</button>'
      : `${T.i ? '<button class="btn ghost sm" type="button" data-a="back">Back</button>' : '<span></span>'}${st.tap ? '' : '<button class="btn primary sm" type="button" data-a="next">Next</button>'}`}</div>
    ${st.final ? '' : `<div class="tc-bar"><i style="width:${Math.round(k / (n - 1) * 100)}%"></i></div>`}`;
  place();
}
function place() {
  const card = $('#tour-card'), el = T.target;
  card.classList.remove('top', 'bottom', 'sl', 'sr');
  if (!el) { card.classList.add('bottom'); return; }
  const r = el.getBoundingClientRect(), top = Math.max(r.top, 0), bottom = Math.min(r.bottom, innerHeight);
  // Wide screens: the side away from the target.
  if (innerWidth >= 900 && !el.closest('.topbar')) { card.classList.add('bottom', (r.left + r.right) / 2 > innerWidth / 2 ? 'sl' : 'sr'); return; }
  // Tall targets: cover their lower part. Otherwise sit on the side away from the target.
  card.classList.add(bottom - top < innerHeight * 0.45 && (top + bottom) / 2 > innerHeight * 0.55 ? 'top' : 'bottom');
}
// Keep the spotlight on the target while the page scrolls or re-renders.
function loop() {
  cancelAnimationFrame(T.raf);
  const tick = () => {
    if (!T.on) return;
    const hole = $('#tour-hole'), el = T.target;
    let key = 'none';
    if (shown(el)) {
      const r = el.getBoundingClientRect(), p = 6;
      // Keep the spotlight off the sticky header / bottom bar unless the target is in them.
      const bar = document.querySelector('.screen.active .bottombar');
      const minTop = el.closest('.topbar, .jump') ? 4 : topEdge() + 4;
      const maxBottom = el.closest('.bottombar') || !bar ? innerHeight - 4 : bar.getBoundingClientRect().top - 4;
      const top = Math.max(r.top - p, minTop), bottom = Math.min(r.bottom + p, maxBottom);
      const left = Math.max(r.left - p, 4), right = Math.min(r.right + p, innerWidth - 4);
      key = `${left|0},${top|0},${right|0},${bottom|0}`;
      if (key !== T.last) Object.assign(hole.style, { left: left + 'px', top: top + 'px', width: Math.max(right - left, 0) + 'px', height: Math.max(bottom - top, 0) + 'px' });
    }
    if (key !== T.last) { hole.classList.toggle('none', key === 'none'); T.last = key; }
    T.raf = requestAnimationFrame(tick);
  };
  T.raf = requestAnimationFrame(tick);
}
async function endTour(clear = false) {
  T.on = false; cancelAnimationFrame(T.raf); T.target = null;
  $('#tour').hidden = true; document.body.classList.remove('touring');
  const app = A();
  await app.DB.kvSet('tourDone', Date.now());
  if (clear) await clearSamples(false);
  else { if (location.hash !== '#/') await app.nav('/'); await renderDemoBtn(); }
  scheduleNudge();
}
$('#tour-card').addEventListener('click', e => {
  const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
  if (a === 'next') { T.dir = 1; show(T.i + 1); }
  else if (a === 'back') { T.dir = -1; show(T.i - 1); }
  else if (a === 'skip') { T.dir = 1; show(T.steps.length - 1); }
  else if (a === 'done') endTour(false);
  else if (a === 'clear') endTour(true);
});
// The shade swallows taps, except on the highlighted control of a "tap this" step.
$('#tour-block').addEventListener('click', e => {
  const st = T.steps[T.i], el = T.target;
  if (!st?.tap || !shown(el)) return;
  const r = el.getBoundingClientRect();
  if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) { T.dir = 1; show(T.i + 1); }
});
document.addEventListener('keydown', e => {
  if (!T.on) return;
  if (e.key === 'Escape') { T.dir = 1; show(T.steps.length - 1); }
  else if (e.key === 'ArrowRight' && !T.steps[T.i]?.tap && !T.steps[T.i]?.final) { T.dir = 1; show(T.i + 1); }
});
window.addEventListener('resize', () => { if (T.on) { T.last = ''; place(); } });
$('#btn-tour').onclick = async () => {
  if (location.hash !== '#/') await A().nav('/');
  startTour();
};

/* ---------- "Install as an app" nudge, after a little free use ---------- */
const NUDGE_AFTER = 15000;
let nudgeT = 0;
async function scheduleNudge(ms = NUDGE_AFTER) {
  const { DB, isStandalone } = A();
  if (isStandalone() || await DB.kvGet('installAsked', false)) return;
  clearTimeout(nudgeT); nudgeT = setTimeout(tryNudge, ms);
}
// Only on the home screen: never in the middle of a prescription or while sending one.
const busy = () => document.hidden || T.on || A().route.name !== 'home' || !$('#onb').hidden || [...document.querySelectorAll('.modal')].some(m => !m.hidden)
  || document.activeElement?.matches?.('input, textarea, select, [contenteditable]');
function tryNudge() {
  if (busy()) { nudgeT = setTimeout(tryNudge, 4000); return; }
  $('#nudge-yes').textContent = A().canInstall() ? 'Install app' : 'Show me how';
  $('#nudge').hidden = false;
}
async function closeNudge(install) {
  $('#nudge').hidden = true;
  await A().DB.kvSet('installAsked', Date.now());
  if (install) A().install();
}
$('#nudge-yes').onclick = () => closeNudge(true);
$('#nudge-no').onclick = () => closeNudge(false);
$('#nudge').addEventListener('click', e => { if (e.target.id === 'nudge') closeNudge(false); });

/* ---------- Boot ---------- */
async function boot() {
  const app = A(), { DB } = app;
  flushLead();
  if (!(await DB.kvGet('onboarded', false))) {
    // Already using the pad before onboarding existed: don't interrupt.
    if (app.patients.some(p => !p.mock)) await DB.kvSet('onboarded', Date.now());
    else return openOnboarding();
  }
  await renderDemoBtn();
  scheduleNudge();
}

window.CMTOUR = { boot, startTour, samplesChanged: () => { if (A()) renderDemoBtn(); }, flushLead };
})();
