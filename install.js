/* First-open guide: how to add ClinicMate to the home screen / desktop.
   Detects the device and browser, and draws each step as a small picture of the screen
   with the button to tap highlighted. rx.js decides when to show it. */
(function () {
'use strict';
const UA = navigator.userAgent;
function detect() {
  const ios = /iPhone|iPad|iPod/i.test(UA) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const android = /Android/i.test(UA);
  const platform = ios ? 'ios' : android ? 'android' : 'desktop';
  let browser = 'chrome';
  if (ios) browser = /CriOS/.test(UA) ? 'chrome' : /FxiOS/.test(UA) ? 'firefox' : /EdgiOS/.test(UA) ? 'edge' : 'safari';
  else if (/SamsungBrowser/i.test(UA)) browser = 'samsung';
  else if (/Firefox\//.test(UA)) browser = 'firefox';
  else if (/Edg\//.test(UA)) browser = 'edge';
  else if (/Safari\//.test(UA) && !/Chrome|Chromium/.test(UA)) browser = 'safari';
  return { platform, browser, ipad: ios && !/iPhone|iPod/.test(UA) };
}

/* ---------- drawing helpers (SVG, blue & white) ---------- */
const B = '#2563eb', INK = '#0f172a', SOFT = '#e2e8f0', BG = '#f5f8ff', MUTE = '#94a3b8';
const ring = (cx, cy, r = 11) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${B}" stroke-width="2.5">
  <animate attributeName="r" values="${r};${r + 5};${r}" dur="1.6s" repeatCount="indefinite"/>
  <animate attributeName="opacity" values="1;.25;1" dur="1.6s" repeatCount="indefinite"/></circle>`;
const finger = (x, y) => `<g transform="translate(${x} ${y})"><path d="M0 0 l0 -9 a2.2 2.2 0 0 1 4.4 0 v6 l6 1.2 a2.4 2.4 0 0 1 1.9 2.7 l-1.3 7.5 h-9.5 l-4.2 -6.2 a1.8 1.8 0 0 1 2.7 -2.3z" fill="#fff" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"/></g>`;
const lines = (x, y, w, n, gap = 9) => Array.from({ length: n }, (_, i) => `<rect x="${x}" y="${y + i * gap}" width="${i % 3 === 2 ? w * .6 : w}" height="4" rx="2" fill="${SOFT}"/>`).join('');
const appIcon = (x, y, s = 30, label = true) => `<rect x="${x}" y="${y}" width="${s}" height="${s}" rx="${s * .24}" fill="#fff" stroke="${SOFT}"/>
  <image href="logo.svg" x="${x + s * .12}" y="${y + s * .12}" width="${s * .76}" height="${s * .76}"/>
  ${label ? `<text x="${x + s / 2}" y="${y + s + 9}" font-size="7" text-anchor="middle" fill="${INK}">ClinicMate</text>` : ''}`;
const pageBody = (x, y, w) => `<rect x="${x}" y="${y}" width="${w}" height="16" fill="${B}"/>
  <image href="logo.svg" x="${x + 5}" y="${y + 3}" width="17" height="10"/><text x="${x + 26}" y="${y + 11}" font-size="7" fill="#fff" font-weight="700">ClinicMate</text>
  ${lines(x + 8, y + 26, w - 16, 7)}`;
const phone = inner => `<svg viewBox="0 0 150 250" role="img" aria-hidden="true"><rect x="4" y="4" width="142" height="242" rx="24" fill="${INK}"/>
  <rect x="10" y="10" width="130" height="230" rx="19" fill="#fff"/><rect x="58" y="14" width="34" height="7" rx="3.5" fill="${INK}"/>${inner}</svg>`;
const screenClip = inner => `<clipPath id="sc"><rect x="10" y="10" width="130" height="230" rx="19"/></clipPath><g clip-path="url(#sc)">${inner}</g>`;
const shareIcon = (cx, cy, c = B) => `<path d="M${cx - 5} ${cy - 2} h-2.5 v10 h15 v-10 h-2.5" fill="none" stroke="${c}" stroke-width="1.6" stroke-linejoin="round"/>
  <path d="M${cx} ${cy + 3} v-11 M${cx - 3.5} ${cy - 4.5} l3.5 -3.5 l3.5 3.5" fill="none" stroke="${c}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>`;
const plusSquare = (x, y, c = INK) => `<rect x="${x}" y="${y}" width="11" height="11" rx="2.5" fill="none" stroke="${c}" stroke-width="1.3"/><path d="M${x + 5.5} ${y + 3} v5 M${x + 3} ${y + 5.5} h5" stroke="${c}" stroke-width="1.3" stroke-linecap="round"/>`;
const dots = (x, y, c = INK) => [0, 5, 10].map(d => `<circle cx="${x}" cy="${y + d}" r="1.6" fill="${c}"/>`).join('');
const menuRow = (y, text, hi, icon = '') => `<rect x="62" y="${y}" width="74" height="17" fill="${hi ? '#dbeafe' : '#fff'}"/>${icon}<text x="${icon ? 80 : 68}" y="${y + 11.5}" font-size="7.4" fill="${INK}" ${hi ? 'font-weight="700"' : ''}>${text}</text>`;

/* ---------- iPhone / iPad (Safari) ---------- */
const ios = [
  { t: 'Tap <b>Share</b> <span class="gi">⬆︎</span> at the bottom of Safari', svg: phone(screenClip(`
      <rect x="10" y="10" width="130" height="230" fill="${BG}"/>${pageBody(10, 26, 130)}
      <rect x="10" y="176" width="130" height="64" fill="#f8fafc"/><rect x="22" y="182" width="106" height="17" rx="8.5" fill="#fff" stroke="${SOFT}"/>
      <text x="75" y="193.5" font-size="7.5" text-anchor="middle" fill="${INK}">medcortico.com</text>
      <path d="M26 214 l-5 5 l5 5" fill="none" stroke="${MUTE}" stroke-width="1.6"/><path d="M47 214 l5 5 l-5 5" fill="none" stroke="${MUTE}" stroke-width="1.6"/>
      ${shareIcon(75, 218)}<path d="M98 213 h7 a3 3 0 0 1 3 3 v9 l-5 -3 l-5 3z" fill="none" stroke="${MUTE}" stroke-width="1.4"/>
      <rect x="118" y="213" width="10" height="10" rx="2" fill="none" stroke="${MUTE}" stroke-width="1.4"/>
      ${ring(75, 217, 12)}${finger(80, 232)}`)) },
  { t: 'Scroll down and tap <b>Add to Home Screen</b> <span class="gi">⊞</span>', svg: phone(screenClip(`
      <rect x="10" y="10" width="130" height="230" fill="${BG}"/>${pageBody(10, 26, 130)}<rect x="10" y="10" width="130" height="230" fill="rgba(15,23,42,.35)"/>
      <rect x="10" y="92" width="130" height="150" rx="14" fill="#f1f5f9"/>
      ${appIcon(20, 102, 20, false)}<text x="47" y="111" font-size="7.5" font-weight="700" fill="${INK}">ClinicMate</text><text x="47" y="120" font-size="6.5" fill="${MUTE}">medcortico.com</text>
      <rect x="18" y="134" width="114" height="76" rx="8" fill="#fff"/>
      <text x="26" y="148" font-size="7.5" fill="${INK}">Copy</text><line x1="26" y1="153" x2="124" y2="153" stroke="${SOFT}"/>
      <text x="26" y="166" font-size="7.5" fill="${INK}">Add to Reading List</text><line x1="26" y1="171" x2="124" y2="171" stroke="${SOFT}"/>
      <rect x="18" y="172" width="114" height="19" fill="#dbeafe"/><text x="26" y="184.5" font-size="7.6" font-weight="700" fill="${INK}">Add to Home Screen</text>${plusSquare(113, 176)}
      <text x="26" y="203" font-size="7.5" fill="${INK}">Add Bookmark</text>
      ${ring(118, 181, 10)}${finger(118, 196)}`)) },
  { t: 'Tap <b>Add</b>. Open ClinicMate from your home screen', svg: phone(screenClip(`
      <rect x="10" y="10" width="130" height="230" fill="#f1f5f9"/>
      <text x="18" y="40" font-size="6.5" fill="${B}">Cancel</text><rect x="52" y="35" width="46" height="5" rx="2.5" fill="${SOFT}"/>
      <text x="132" y="40" font-size="7" font-weight="700" text-anchor="end" fill="${B}">Add</text>${ring(125, 37, 9)}
      <rect x="18" y="52" width="114" height="44" rx="8" fill="#fff"/>${appIcon(26, 59, 28, false)}<text x="62" y="72" font-size="8" fill="${INK}">ClinicMate</text><line x1="62" y1="77" x2="124" y2="77" stroke="${SOFT}"/>
      <text x="62" y="88" font-size="6.5" fill="${MUTE}">medcortico.com</text>
      <rect x="18" y="112" width="114" height="104" rx="10" fill="#dbeafe"/>
      ${[0, 1, 2].map(i => `<rect x="${30 + i * 32}" y="124" width="22" height="22" rx="5.5" fill="#fff" opacity=".7"/>`).join('')}
      ${appIcon(30, 160, 22)}${[1, 2].map(i => `<rect x="${30 + i * 32}" y="160" width="22" height="22" rx="5.5" fill="#fff" opacity=".7"/>`).join('')}${ring(41, 171, 15)}`)) }
];

/* ---------- Android (Chrome) ---------- */
const android = [
  { t: 'Tap the menu <b>⋮</b> at the top right of Chrome', svg: phone(screenClip(`
      <rect x="10" y="10" width="130" height="230" fill="${BG}"/><rect x="10" y="22" width="130" height="24" fill="#fff"/>
      <rect x="18" y="27" width="96" height="14" rx="7" fill="#f1f5f9"/><text x="26" y="36.5" font-size="7" fill="${INK}">clinicmate.medcortico.com</text>
      ${dots(128, 29)}${pageBody(10, 46, 130)}${ring(128, 34, 10)}${finger(131, 50)}`)) },
  { t: 'Tap <b>Install app</b> (or <b>Add to Home screen</b>)', svg: phone(screenClip(`
      <rect x="10" y="10" width="130" height="230" fill="${BG}"/><rect x="10" y="22" width="130" height="24" fill="#fff"/>
      <rect x="18" y="27" width="96" height="14" rx="7" fill="#f1f5f9"/>${pageBody(10, 46, 130)}
      <rect x="60" y="26" width="78" height="112" rx="6" fill="#fff" stroke="${SOFT}"/>
      ${menuRow(30, 'New tab')}${menuRow(47, 'History')}${menuRow(64, 'Bookmarks')}
      ${menuRow(81, 'Install app', true, `<rect x="67" y="84" width="9" height="11" rx="1.5" fill="none" stroke="${INK}" stroke-width="1.2"/><path d="M71.5 86 v5 M69.5 89 l2 2 l2 -2" stroke="${INK}" stroke-width="1.1" fill="none"/>`)}
      ${menuRow(98, 'Share…')}${menuRow(115, 'Settings')}${ring(127, 89, 10)}${finger(124, 104)}`)) },
  { t: 'Tap <b>Install</b>. ClinicMate appears with your apps', svg: phone(screenClip(`
      <rect x="10" y="10" width="130" height="230" fill="${BG}"/>${pageBody(10, 22, 130)}<rect x="10" y="10" width="130" height="230" fill="rgba(15,23,42,.35)"/>
      <rect x="22" y="78" width="106" height="84" rx="10" fill="#fff"/><text x="32" y="96" font-size="8.5" font-weight="700" fill="${INK}">Install app</text>
      ${appIcon(32, 104, 22, false)}<text x="60" y="114" font-size="7.5" fill="${INK}">ClinicMate</text><text x="60" y="123" font-size="6.5" fill="${MUTE}">medcortico.com</text>
      <text x="76" y="150" font-size="7.5" fill="${B}" text-anchor="middle">Cancel</text>
      <rect x="92" y="140" width="30" height="15" rx="7.5" fill="${B}"/><text x="107" y="150" font-size="7.5" fill="#fff" text-anchor="middle" font-weight="700">Install</text>
      ${ring(107, 147, 12)}${finger(111, 163)}
      <rect x="10" y="196" width="130" height="44" fill="rgba(255,255,255,.92)"/>${appIcon(30, 202, 20, false)}${[1, 2, 3].map(i => `<circle cx="${40 + i * 28}" cy="212" r="10" fill="${SOFT}"/>`).join('')}`)) }
];

/* ---------- Computer (Chrome / Edge) ---------- */
const win = inner => `<svg viewBox="0 0 260 170" role="img" aria-hidden="true"><rect x="3" y="3" width="254" height="164" rx="10" fill="#fff" stroke="#cbd5e1" stroke-width="1.5"/>
  <rect x="3" y="3" width="254" height="20" rx="10" fill="#f1f5f9"/><rect x="3" y="15" width="254" height="8" fill="#f1f5f9"/>
  ${['#f87171', '#fbbf24', '#4ade80'].map((c, i) => `<circle cx="${14 + i * 9}" cy="13" r="3" fill="${c}"/>`).join('')}
  <rect x="44" y="7" width="64" height="14" rx="4" fill="#fff"/><text x="52" y="17" font-size="7" fill="${INK}">ClinicMate</text>
  <rect x="3" y="23" width="254" height="20" fill="#fff"/><line x1="3" y1="43" x2="257" y2="43" stroke="${SOFT}"/>
  <rect x="30" y="27" width="196" height="13" rx="6.5" fill="#f1f5f9"/><text x="40" y="36" font-size="7" fill="${INK}">clinicmate.medcortico.com</text>
  ${inner}</svg>`;
const installIcon = (x, y) => `<rect x="${x}" y="${y}" width="12" height="9" rx="1.5" fill="none" stroke="${INK}" stroke-width="1.2"/><path d="M${x + 6} ${y + 1.5} v5 M${x + 3.8} ${y + 4.5} l2.2 2.2 l2.2 -2.2" stroke="${B}" stroke-width="1.3" fill="none"/>`;
const deskPage = `<rect x="4" y="44" width="252" height="16" fill="${B}"/><image href="logo.svg" x="10" y="47" width="17" height="10"/><text x="31" y="55" font-size="7.5" font-weight="700" fill="#fff">ClinicMate</text>${lines(14, 70, 150, 8)}${lines(180, 70, 64, 8)}`;
const desktop = [
  { t: 'Click the <b>install</b> icon <span class="gi">⊕</span> at the right end of the address bar', svg: win(`${deskPage}${installIcon(207, 29)}${ring(213, 33, 10)}${finger(217, 50)}`) },
  { t: 'Click <b>Install</b>', svg: win(`${deskPage}${installIcon(207, 29)}
      <rect x="126" y="46" width="124" height="66" rx="8" fill="#fff" stroke="#cbd5e1"/><text x="136" y="62" font-size="8.5" font-weight="700" fill="${INK}">Install app?</text>
      ${appIcon(136, 70, 18, false)}<text x="160" y="80" font-size="7.5" fill="${INK}">ClinicMate</text><text x="160" y="89" font-size="6.5" fill="${MUTE}">medcortico.com</text>
      <rect x="196" y="94" width="44" height="13" rx="6.5" fill="${B}"/><text x="218" y="103" font-size="7.5" fill="#fff" text-anchor="middle" font-weight="700">Install</text>
      <text x="178" y="103" font-size="7.5" fill="${B}" text-anchor="middle">Cancel</text>${ring(218, 100, 12)}${finger(223, 116)}`) },
  { t: 'ClinicMate opens in its own window. Find it in your Start menu or Dock', svg: `<svg viewBox="0 0 260 170" role="img" aria-hidden="true">
      <rect x="20" y="8" width="220" height="124" rx="9" fill="#fff" stroke="#cbd5e1" stroke-width="1.5"/><rect x="20" y="8" width="220" height="18" rx="9" fill="${B}"/><rect x="20" y="18" width="220" height="8" fill="${B}"/>
      <image href="logo.svg" x="28" y="11" width="18" height="11"/><text x="50" y="20" font-size="7.5" font-weight="700" fill="#fff">ClinicMate</text>${lines(32, 36, 120, 9)}${lines(164, 36, 64, 9)}
      <rect x="54" y="140" width="152" height="26" rx="9" fill="#e2e8f0"/>${[0, 1, 3, 4].map(i => `<rect x="${64 + i * 28}" y="145" width="17" height="17" rx="4" fill="#fff" opacity=".8"/>`).join('')}
      ${appIcon(120, 145, 17, false)}${ring(128.5, 153.5, 13)}</svg>` }
];

const NOTES = {
  'ios:chrome': 'In Chrome, tap <b>Share</b> ⬆︎ in the address bar at the top, then <b>Add to Home Screen</b>.',
  'ios:firefox': 'In Firefox, tap the menu ☰, then <b>Share</b> → <b>Add to Home Screen</b>.',
  'ios:edge': 'In Edge, tap <b>Share</b> ⬆︎, then <b>Add to Home Screen</b>.',
  'android:samsung': 'Samsung Internet: tap the menu ☰ at the bottom, then <b>Add page to</b> → <b>Home screen</b>.',
  'android:firefox': 'Firefox: tap the menu ⋮, then <b>Add to Home screen</b>.',
  'desktop:safari': 'Safari on Mac: choose <b>File → Add to Dock</b> (or Share → Add to Dock).',
  'desktop:firefox': 'Firefox cannot install apps. Open this page in <b>Chrome</b> or <b>Edge</b> to install it.',
  'desktop:edge': 'In Edge the install icon may be under the menu ⋯ → <b>Apps</b> → <b>Install ClinicMate</b>.'
};
const STEPS = { ios, android, desktop };
window.INSTALLGUIDE = {
  detect,
  steps: p => STEPS[p] || STEPS.desktop,
  note: (p, b) => NOTES[`${p}:${b}`] || '',
  where: p => p === 'desktop' ? 'computer' : 'home screen'
};
})();
