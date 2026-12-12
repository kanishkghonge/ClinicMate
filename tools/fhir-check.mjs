// Checks the pad's FHIR R4 output against a real HAPI FHIR server, using made-up sample records only.
//
//   node tools/fhir-check.mjs [server] [--post] [--bundle file.json] [--quiet]
//
// server    default https://hapi.fhir.org/baseR4 (public HAPI test server)
// --post    also send the transaction and read it back. Sample records only: every resource is
//           tagged "mock", and ids are namespaced with a random test id so nothing collides.
// --bundle  check a bundle exported from the app instead of the built-in samples
//           (never --post real patient data to a public server).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const here = dirname(fileURLToPath(import.meta.url));
const ctx = {}; ctx.window = ctx; ctx.self = ctx;
vm.createContext(ctx);
for (const f of ['psych-data.js', 'specs.js', 'fhir.js', 'samples.js']) vm.runInContext(readFileSync(join(here, '..', f), 'utf8'), ctx, { filename: f });
const F = ctx.FHIRMAP, SP = ctx.SPECS;
const samples = ctx.RXSAMPLES;

const args = process.argv.slice(2);
const post = args.includes('--post'), quiet = args.includes('--quiet');
const bi = args.indexOf('--bundle');
const file = bi >= 0 ? args[bi + 1] : null;
const server = (args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--bundle') || 'https://hapi.fhir.org/baseR4').replace(/\/$/, '');

let bundle;
if (file) bundle = JSON.parse(readFileSync(file, 'utf8'));
else {
  const inst = 'test' + Math.random().toString(36).slice(2, 8);
  const S = samples(inst);
  const res = [
    ...F.settingsResources({ ...S.settings, mock: true }, { inst }),
    ...S.patients.flatMap(p => F.patientResources(p, { inst })),
    ...S.rx.flatMap(r => F.rxResources(r, { inst, specs: SP, tempUnit: 'F' }))
  ];
  bundle = F.transactionBundle(res, server);
}
const resources = bundle.entry.map(e => e.resource);
if (post && F.isPublicTest(server) && !resources.every(r => F.isMock(r))) { console.error('Refusing: only sample (mock-tagged) data may be sent to a public test server.'); process.exit(2); }
const byType = Object.entries(resources.reduce((a, r) => (a[r.resourceType] = (a[r.resourceType] || 0) + 1, a), {})).map(([k, v]) => `${v} ${k}`).join(', ');
console.log(`Server: ${server}\nBundle: ${bundle.entry.length} entries (${byType})\n`);

const H = { 'Content-Type': 'application/fhir+json', Accept: 'application/fhir+json' };
let errors = 0, warnings = 0, alone = true;
const warnKinds = new Map();
function report(label, oo) {
  const iss = (oo.issue || []).filter(i => i.severity !== 'information')
    .filter(i => !(alone && /Unable to resolve resource with reference|Unable to find a match for profile/.test(i.diagnostics)));
  const e = iss.filter(i => i.severity === 'error' || i.severity === 'fatal'), w = iss.filter(i => i.severity === 'warning');
  errors += e.length; warnings += w.length;
  if (e.length) console.log(`✗ ${label}: ${e.length} errors`);
  for (const i of e) console.log(`    [${i.severity}] ${(i.expression || i.location || []).join(', ')} – ${i.diagnostics}`);
  w.forEach(i => { const k = String(i.diagnostics).replace(/'[^']*'/g, '…').replace(/"[^"]*"/g, '…').replace(/#[\w.-]+/g, '#…').slice(0, 220); warnKinds.set(k, (warnKinds.get(k) || 0) + 1); });
}
async function validate(r) {
  for (let t = 0; t < 3; t++) {
    try { const res = await fetch(`${server}/${r.resourceType}/$validate`, { method: 'POST', headers: H, body: JSON.stringify(r) }); return await res.json(); }
    catch (e) { if (t === 2) return { issue: [{ severity: 'error', diagnostics: 'network: ' + e.message }] }; }
  }
}

// 1. each resource on its own (8 at a time)
const queue = [...resources];
await Promise.all(Array.from({ length: 8 }, async () => { while (queue.length) { const r = queue.shift(); report(`${r.resourceType}/${r.id}`, await validate(r)); } }));
// 2. the whole transaction bundle
alone = false;
report('Bundle (transaction)', await (await fetch(`${server}/Bundle/$validate`, { method: 'POST', headers: H, body: JSON.stringify(bundle) })).json());
console.log(`\n$validate: ${errors} errors, ${warnings} warnings across ${resources.length + 1} checks`);
if (warnKinds.size && !quiet) { console.log('Warnings by kind:'); [...warnKinds].sort((a, b) => b[1] - a[1]).forEach(([k, n]) => console.log(`  ${String(n).padStart(4)} × ${k}`)); }

// 3. really send it, then read every patient back
if (post) {
  const res = await fetch(server, { method: 'POST', headers: H, body: JSON.stringify(bundle) });
  const body = await res.json();
  console.log(`\nTransaction POST: HTTP ${res.status}`);
  if (body.resourceType === 'Bundle') {
    const bad = body.entry.filter(e => !/^20[01]/.test(e.response?.status || ''));
    console.log(`${body.entry.length - bad.length}/${body.entry.length} entries stored`); bad.forEach(e => { console.log('   ', JSON.stringify(e.response)); errors++; });
    for (const pt of resources.filter(r => r.resourceType === 'Patient')) {
      const back = await (await fetch(`${server}/Patient/${pt.id}/$everything?_count=200`, { headers: H })).json();
      const types = Object.entries((back.entry || []).reduce((a, e) => (a[e.resource.resourceType] = (a[e.resource.resourceType] || 0) + 1, a), {})).map(([k, v]) => `${v} ${k}`).join(', ');
      console.log(`  ${pt.id} (${pt.name[0].text}): ${back.entry?.length ?? 0} resources back – ${types}`);
    }
    // re-sending must update, not duplicate
    const again = await (await fetch(server, { method: 'POST', headers: H, body: JSON.stringify(bundle) })).json();
    const st = (again.entry || []).reduce((a, e) => (a[e.response.status] = (a[e.response.status] || 0) + 1, a), {});
    console.log('Re-send statuses:', JSON.stringify(st));
  } else { console.log(JSON.stringify(body, null, 1).slice(0, 3000)); errors++; }
}
process.exit(errors ? 1 : 0);
