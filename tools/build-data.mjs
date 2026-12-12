// Regenerates data/* from a local clone of MedCortico-pvt-ltd/MC-database.
// Usage: node tools/build-data.mjs <path-to-MC-database>
//
//   complaints.json      cc + cc2
//   advice.json          advice
//   investigations.json  Ix-lp (Indian lab test names)
//   meds/<c>.json        rx.db + predata/Rx/*.xlsx (brands with composition), sharded by first letter
//   psych-brands.json    brands whose composition has a psychiatric molecule (psych mode)
//   dx/<c>.json          dx.db: SNOMED CT diagnosis/finding terms [term, conceptId], sharded
//   px/<c>.json          px.db: SNOMED CT procedures (lab measurements removed), sharded
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, writeFileSync, rmSync, readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import vm from 'node:vm';
import { readSheet } from './xlsx.mjs';
import { fileURLToPath } from 'node:url';

const src = process.argv[2];
if (!src) { console.error('usage: node build-data.mjs <MC-database dir>'); process.exit(1); }
const dbDir = join(src, 'EMR SQLite files');
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'data');
mkdirSync(out, { recursive: true });

const clean = s => String(s ?? '').replace(/�/g, "'").replace(/\s+/g, ' ').trim();
const rows = (file, sql) => { const db = new DatabaseSync(join(dbDir, file), { readOnly: true }); const r = db.prepare(sql).all(); db.close(); return r; };
function terms(file, sql) {
  const seen = new Set(), res = [];
  for (const r of rows(file, sql)) { const t = clean(Object.values(r)[0]); const k = t.toLowerCase(); if (t && !seen.has(k)) { seen.add(k); res.push(t); } }
  return res.sort((a, b) => a.localeCompare(b));
}
const write = (name, data) => {
  const s = JSON.stringify(data);
  writeFileSync(join(out, name), s);
  console.log(name, data.length ?? Object.keys(data).length, (s.length / 1024).toFixed(0) + 'KB');
};
const shardKey = t => { const c = t[0].toLowerCase(); return /[a-z]/.test(c) ? c : '0'; };
function writeShards(dir, entries) { // entries: [term, ...]
  rmSync(join(out, dir), { recursive: true, force: true }); mkdirSync(join(out, dir));
  const shards = {};
  for (const e of entries) (shards[shardKey(e[0])] ||= []).push(e);
  let total = 0;
  for (const [k, list] of Object.entries(shards)) { const s = JSON.stringify(list); total += s.length; writeFileSync(join(out, dir, k + '.json'), s); }
  console.log(dir, entries.length, 'terms in', Object.keys(shards).length, 'shards,', (total / 1024 / 1024).toFixed(1) + 'MB');
}

write('complaints.json', [...new Set([...terms('cc.db', 'select terms from data'), ...terms('cc2.db', 'select Terms from cc2')])]);
write('advice.json', terms('advice.db', 'select term from advice'));
write('investigations.json', terms('Ix-lp.db', 'select Terms from Sheet1'));

// ---- Medicines: Indian brands with composition + rx.db terms ----
const rxDir = join(src, 'EMR Excel files', 'predata', 'Rx');
const brands = new Map();
for (const f of readdirSync(rxDir).filter(f => f.endsWith('.xlsx'))) {
  for (const [name, , , , gen] of readSheet(join(rxDir, f)).slice(1)) {
    const n = clean(name), g = clean(gen);
    if (n && !brands.has(n.toLowerCase())) brands.set(n.toLowerCase(), [n, g]);
  }
}
const junk = /(containing product|only product|\bproduct in\b|measurement|poisoning|allergy|adverse reaction)/i;
const all = new Map(brands);
for (const t of terms('rx.db', 'select term from data')) {
  if (junk.test(t) || t.length > 120) continue;
  const k = t.toLowerCase(); if (!all.has(k)) all.set(k, [t, '']);
}
const entries = [...all.values()].sort((a, b) => a[0].localeCompare(b[0]));

const ctx = { window: {} }; vm.runInNewContext(readFileSync(join(out, '..', 'psych-data.js'), 'utf8'), ctx);
const skip = /^(thiamine|vitamin|methylcobalamin|omega|pantoprazole)/i;
const generic = w => !/^(sodium|carbonate|decanoate|palmitate|acids?|fatty|gum|naloxone)$/i.test(w);
const stems = new Set(['valpro']);
for (const [g] of ctx.window.PSYCH.meds) if (!skip.test(g)) g.toLowerCase().split(/[^a-z]+/).filter(w => w.length >= 5 && generic(w)).forEach(w => stems.add(w));
const stemRe = new RegExp('\\b(' + [...stems].join('|') + ')', 'i');
write('psych-brands.json', entries.filter(([, g]) => g && stemRe.test(g)));

{ // meds shards: {g:[compositions], m:[[name, gIndex]]}
  rmSync(join(out, 'meds'), { recursive: true, force: true }); mkdirSync(join(out, 'meds'));
  const shards = {};
  for (const e of entries) (shards[shardKey(e[0])] ||= []).push(e);
  let total = 0;
  for (const [k, list] of Object.entries(shards)) {
    const g = [], gi = new Map();
    const m = list.map(([n, c]) => { if (!c) return [n]; if (!gi.has(c)) { gi.set(c, g.length); g.push(c); } return [n, gi.get(c)]; });
    const s = JSON.stringify({ g, m }); total += s.length;
    writeFileSync(join(out, 'meds', k + '.json'), s);
  }
  console.log('meds', entries.length, 'terms (' + brands.size + ' with composition),', (total / 1024 / 1024).toFixed(1) + 'MB');
}

// ---- Diagnoses (SNOMED CT) ----
const dxJunk = /(poisoning|adverse reaction|^#|\bmeasurement\b|adverse reaction to|overdose of|accidental|caused by .* (bite|sting)|^\d|\bNOS\b|\[.*\])/i;
const dxSeen = new Map();
for (const { conceptid, term } of rows('dx.db', 'select cast(conceptid as text) conceptid, term from data')) {
  const t = clean(term); if (!t || t.length > 90 || dxJunk.test(t) || !conceptid) continue;
  const k = t.toLowerCase(); if (!dxSeen.has(k)) dxSeen.set(k, [t, String(conceptid)]);
}
writeShards('dx', [...dxSeen.values()].sort((a, b) => a[0].localeCompare(b[0])));

// ---- Procedures (SNOMED CT), lab measurements and tests removed ----
const pxJunk = /(measurement|assay|\blevel\b|screening|estimation|detection|\bstudy\b|\banalysis\b|\btest\b|titre|titer|culture|count|^\d|^\+|^\(|\bNOS\b|\[.*\])/i;
const pxSeen = new Map();
for (const { snomed_id, procedure } of rows('px.db', 'select cast(snomed_id as text) snomed_id, procedure from data')) {
  const t = clean(procedure); if (!t || t.length > 90 || pxJunk.test(t) || !snomed_id) continue;
  const k = t.toLowerCase(); if (!pxSeen.has(k)) pxSeen.set(k, [t, String(snomed_id)]);
}
writeShards('px', [...pxSeen.values()].sort((a, b) => a[0].localeCompare(b[0])));
