/* FHIR R4 mapping for the MedCortico prescription pad.

   Every save of a patient, a prescription or the settings is turned into FHIR R4 resources by these
   pure functions and stored in the same IndexedDB transaction (store "fhir", key "Type/id").
   The app's own records stay the working copy for the UI; the FHIR copy can always be rebuilt
   from them (bump MAP_V when the mapping changes).

   Resources: Patient, AllergyIntolerance, Practitioner, Organization, Encounter, Condition
   (complaints + diagnoses, ICD-10 or SNOMED CT when known), Observation (age, vitals with the
   R4 vital-sign profiles, LOINC-coded exam values, one Observation per exam panel),
   MedicationRequest, ServiceRequest (tests, advised procedures), Procedure (done today),
   VisionPrescription (glasses), CarePlan (advice + follow-up) and a Composition per visit.

   Ids are namespaced by a per-install id (ctx.inst), so several devices or doctors can send to
   one shared server without overwriting each other. Export / sync is a transaction Bundle of PUTs,
   so sending twice updates instead of duplicating.

   Works in the browser (window.FHIRMAP) and in Node (module.exports) for tests. */
(function (root) {
'use strict';
const MAP_V = 7;
const BASE = 'https://clinicmate.medcortico.com/fhir';
const SYS = {
  ptId: BASE + '/patient-id', inst: BASE + '/install-id', rxId: BASE + '/prescription-id', rxNo: BASE + '/prescription-number', reg: BASE + '/medical-registration', tag: BASE + '/tags',
  loinc: 'http://loinc.org', icd10: 'http://hl7.org/fhir/sid/icd-10', sct: 'http://snomed.info/sct', ucum: 'http://unitsofmeasure.org',
  obsCat: 'http://terminology.hl7.org/CodeSystem/observation-category',
  condCat: 'http://terminology.hl7.org/CodeSystem/condition-category',
  condClin: 'http://terminology.hl7.org/CodeSystem/condition-clinical',
  condVer: 'http://terminology.hl7.org/CodeSystem/condition-ver-status',
  algClin: 'http://terminology.hl7.org/CodeSystem/allergyintolerance-clinical',
  algVer: 'http://terminology.hl7.org/CodeSystem/allergyintolerance-verification',
  actCode: 'http://terminology.hl7.org/CodeSystem/v3-ActCode',
  visionProduct: 'http://terminology.hl7.org/CodeSystem/ex-visionprescriptionproduct'
};

/* ---------- helpers ---------- */
const str = v => String(v ?? '').trim();
const fid = s => str(s).replace(/[^A-Za-z0-9\-.]/g, '-').slice(0, 64);
const isNum = v => /^\d+(\.\d+)?$/.test(str(v));
const num = v => { const s = str(v).replace(/½/g, '.5').replace(/^\./, '0.'); return /^[+-]?\d*\.?\d+$/.test(s) ? parseFloat(s) : null; };
const date = v => /^\d{4}-\d{2}-\d{2}$/.test(str(v)) ? str(v) : undefined;
const dt = ms => (typeof ms === 'number' && ms > 0) ? new Date(ms).toISOString() : undefined;
const xesc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const xhtml = inner => `<div xmlns="http://www.w3.org/1999/xhtml">${inner}</div>`;
const narrP = text => xhtml(`<p>${xesc(text).replace(/\r?\n/g, '<br/>')}</p>`);
const narrUl = items => xhtml(`<ul>${items.map(i => `<li>${xesc(i)}</li>`).join('')}</ul>`);
const loinc = (code, display) => ({ coding: [{ system: SYS.loinc, code, display }], text: display });
const ref = (type, id) => ({ reference: `${type}/${id}` });
const prune = o => {
  if (Array.isArray(o)) { const a = o.map(prune).filter(v => v !== undefined); return a.length ? a : undefined; }
  if (o && typeof o === 'object') {
    const r = {}; for (const [k, v] of Object.entries(o)) { const p = prune(v); if (p !== undefined) r[k] = p; }
    return Object.keys(r).length ? r : undefined;
  }
  return o === '' || o === null || o === undefined ? undefined : o;
};
const meta = rec => rec && rec.mock ? { tag: [{ system: SYS.tag, code: 'mock', display: 'Sample data' }] } : undefined;
const GENDER = { m: 'male', male: 'male', f: 'female', female: 'female', other: 'other', o: 'other' };
const ICD = /^([A-Z]\d{2}(?:\.\d{1,3})?)\s+(.+)$/;
// codes: { 'lower-case term': 'sct|12345' } remembered when a term was picked from the SNOMED lists
function concept(text, codes) {
  const t = str(text), m = t.match(ICD);
  if (m) return { coding: [{ system: SYS.icd10, code: m[1], display: m[2] }], text: t };
  const c = codes && codes[t.toLowerCase()];
  if (c && /^sct\|\d{6,18}$/.test(c)) return { coding: [{ system: SYS.sct, code: c.slice(4) }], text: t };
  return { text: t };
}
const UCUM_T = { days: ['d', 'days'], weeks: ['wk', 'weeks'], months: ['mo', 'months'] };
const duration = (n, unit) => { const v = num(n), u = UCUM_T[unit] || UCUM_T.days; return v ? { value: v, unit: u[1], system: SYS.ucum, code: u[0] } : undefined; };
const SLOTS = { 2: ['MORN', 'NIGHT'], 3: ['MORN', 'AFT', 'NIGHT'], 4: ['MORN', 'AFT', 'EVE', 'NIGHT'] };
const ids = inst => { const i = fid(inst || 'local'); return { dr: 'dr-' + i, org: 'org-' + i, loc: 'loc-' + i }; };
// Stable id part from an item's text (FNV-1a), so removing or reordering one item never renames the others.
const hash = s => { let h = 0x811c9dc5; for (const c of String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim()) { h ^= c.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(36); };
// Same text twice in one list (e.g. one medicine written twice) gets -2, -3 …
const itemIds = (prefix, list, textOf) => { const seen = new Map(); return list.map(x => { const k = hash(textOf(x)), n = (seen.get(k) || 0) + 1; seen.set(k, n); return `${prefix}-${k}${n > 1 ? '-' + n : ''}`; }); };
// Printed prescription number, as on the paper (RX-2026-0042).
const rxNumber = r => r.no ? `RX-${str(r.patient?.date).slice(0, 4) || new Date(r.created || Date.now()).getFullYear()}-${String(r.no).padStart(4, '0')}` : '';
const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/* Obstetric dates from LMP (Naegele): EDD = LMP + 280 days; GA in completed weeks + days. */
function obDates(lmp, on) {
  if (!date(lmp)) return null;
  const days = Math.round((Date.parse((date(on) || lmp) + 'T00:00:00Z') - Date.parse(lmp + 'T00:00:00Z')) / 864e5);
  if (days < 0 || days > 320) return { edd: addDays(lmp, 280) };
  return { edd: addDays(lmp, 280), gaDays: days, ga: `${Math.floor(days / 7)}w ${days % 7}d` };
}

/* Short human-readable summary (Resource.text) on every resource (dom-6). */
const qtyText = q => q ? `${q.value}${q.unit ? ' ' + q.unit : ''}` : '';
function summary(r) {
  switch (r.resourceType) {
    case 'Patient': return [r.name?.[0]?.text, r.gender, r.telecom?.[0]?.value].filter(Boolean).join(', ');
    case 'AllergyIntolerance': return 'Allergy: ' + r.code.text;
    case 'Practitioner': return [r.name?.[0]?.text, ...(r.qualification || []).map(q => q.code.text)].filter(Boolean).join(', ');
    case 'Organization': return r.name;
    case 'Location': return [r.name, r.availabilityExceptions].filter(Boolean).join(' — ');
    case 'Encounter': return [r.serviceType?.text, r.type?.[0]?.text || 'Visit', r.period?.start, r.status].filter(Boolean).join(', ');
    case 'Observation': return `${r.code.text}: ${qtyText(r.valueQuantity) || r.valueString || r.valueDateTime || r.valueCodeableConcept?.text || (r.component || []).map(c => `${c.code.text} ${qtyText(c.valueQuantity) || c.valueString}`).join('; ')}`;
    case 'Condition': return `${r.category?.[0]?.text || r.category?.[0]?.coding?.[0]?.display || 'Condition'}: ${r.code.text}${r.onsetString ? ' — ' + r.onsetString : ''}`;
    case 'MedicationRequest': return `${r.medicationReference.display}${r.dosageInstruction?.[0]?.text ? ' — ' + r.dosageInstruction[0].text : ''}${r.dosageInstruction?.[0]?.patientInstruction ? '. ' + r.dosageInstruction[0].patientInstruction : ''}`;
    case 'ServiceRequest': return (r.category?.[0]?.text || 'Request') + ': ' + r.code.text;
    case 'Procedure': return 'Procedure done: ' + r.code.text;
    case 'VisionPrescription': return 'Spectacle prescription: ' + r.lensSpecification.map(l => `${l.eye} ${[l.sphere != null && 'SPH ' + l.sphere, l.cylinder != null && 'CYL ' + l.cylinder, l.axis != null && 'AX ' + l.axis, l.add != null && 'ADD ' + l.add].filter(Boolean).join(' ')}`).join('; ');
    case 'CarePlan': return (r.activity || []).map(a => a.detail.description).join('; ');
    case 'Composition': return `${r.title}, ${r.date}`;
    case 'Flag': return 'High risk: ' + r.code.text;
    default: return r.resourceType;
  }
}
const withText = r => { r.text = { status: 'generated', div: narrP(summary(r) || r.resourceType) }; return r; };

/* ---------- settings → Practitioner + Organization ---------- */
function settingsResources(s, ctx = {}) {
  s = s || {};
  const I = ids(ctx.inst);
  const telecom = [s.phone && { system: 'phone', value: str(s.phone), use: 'work' }, s.email && { system: 'email', value: str(s.email), use: 'work' }, s.website && { system: 'url', value: str(s.website) }].filter(Boolean);
  const practitioner = prune({
    resourceType: 'Practitioner', id: I.dr, meta: meta(s), active: true,
    identifier: [s.reg && { system: SYS.reg, value: str(s.reg), assigner: s.council ? { display: str(s.council) } : undefined }, { system: SYS.inst, value: fid(ctx.inst || 'local') }].filter(Boolean),
    name: [{ text: str(s.name) || 'Doctor' }],
    telecom,
    qualification: [s.qual && { code: { text: str(s.qual) } }, s.spec && { code: { text: str(s.spec) } }].filter(Boolean)
  });
  const organization = prune({
    resourceType: 'Organization', id: I.org, meta: meta(s), active: true,
    identifier: [{ system: SYS.inst, value: fid(ctx.inst || 'local') }],
    name: str(s.clinic) || str(s.name) || 'Clinic',
    telecom,
    address: s.address ? [{ text: str(s.address) }] : undefined
  });
  // The clinic as a place: opening hours (free text) and address.
  const location = prune({
    resourceType: 'Location', id: I.loc, meta: meta(s), status: 'active', mode: 'instance',
    identifier: [{ system: SYS.inst, value: fid(ctx.inst || 'local') }],
    name: str(s.clinic) || str(s.name) || 'Clinic',
    telecom, address: s.address ? { text: str(s.address) } : undefined,
    availabilityExceptions: str(s.timings) || undefined,
    managingOrganization: { reference: 'Organization/' + I.org }
  });
  return [practitioner, organization, location].map(withText);
}

/* ---------- patient → Patient (+ age Observation, AllergyIntolerance) ---------- */
const patientId = id => 'pt-' + fid(id);
const NKA = /^(no known (drug )?allerg|nkda|nka)/i;
function patientResources(p, ctx = {}) {
  const I = ids(ctx.inst), id = patientId(p.id);
  const out = [prune({
    resourceType: 'Patient', id, meta: meta(p),
    identifier: [{ system: SYS.ptId, value: str(p.id) }, p.uhid && { system: SYS.ptId + '/clinic-uhid', value: str(p.uhid) }].filter(Boolean),
    active: true,
    name: [{ text: str(p.name) }],
    telecom: p.phone ? [{ system: 'phone', value: str(p.phone), use: 'mobile' }] : undefined,
    gender: GENDER[str(p.sex).toLowerCase()] || (p.sex ? 'unknown' : undefined),
    // An estimated birth date (from a typed age) is sent as the year only.
    birthDate: date(p.dob) ? (p.dobEst ? p.dob.slice(0, 4) : p.dob) : undefined,
    managingOrganization: { reference: 'Organization/' + I.org }
  })];
  if (isNum(p.age)) out.push(ageObs(id + '-age', id, p.age, date(p.created), undefined, p, I));
  const algs = (p.allergies || []).filter(a => str(a)), algIds = itemIds(id + '-alg', algs, a => a);
  algs.forEach((a, i) => {
    const nka = NKA.test(str(a));
    out.push(prune({
      resourceType: 'AllergyIntolerance', id: algIds[i], meta: meta(p),
      clinicalStatus: { coding: [{ system: SYS.algClin, code: 'active' }] },
      verificationStatus: { coding: [{ system: SYS.algVer, code: nka ? 'confirmed' : 'unconfirmed' }] },
      code: nka ? { coding: [{ system: SYS.sct, code: /drug/i.test(a) ? '409137002' : '716186003' }], text: str(a) } : { text: str(a) },
      patient: ref('Patient', id), recordedDate: date(p.created)
    }));
  });
  // High-risk tags
  const risks = (p.risk || []).filter(t => str(t)), riskIds = itemIds(id + '-risk', risks, t => t);
  risks.forEach((t, i) => out.push(riskFlag(riskIds[i], t, ref('Patient', id), undefined, p)));
  // Current obstetric / menstrual history and pregnancy status (patient.hx), and previous pregnancies
  const hx = p.hx || {}, HXL = { 'obstetric.g': 'Gravida', 'obstetric.p': 'Para', 'obstetric.a': 'Abortions', 'obstetric.l': 'Living children', 'obstetric.prev': 'Previous',
    'obstetric.notes': 'Details', 'menstrual.preg': 'Pregnancy status', 'menstrual.lmp': 'LMP', 'menstrual.menarche': 'Menarche (age)', 'menstrual.cycle': 'Cycles', 'menstrual.len': 'Cycle', 'anc.edd_usg': 'EDD by USG' };
  const comps = Object.entries(hx).filter(([, v]) => Array.isArray(v) ? v.length : str(v)).map(([k, v]) => ({ code: { text: HXL[k] || k }, valueString: Array.isArray(v) ? v.join(', ') : str(v) }));
  if (comps.length) out.push(prune({ resourceType: 'Observation', id: id + '-obhx', meta: meta(p), status: 'final', code: { text: 'Obstetric and menstrual history' },
    subject: ref('Patient', id), effectiveDateTime: date(p.lastVisit) || date(p.created), component: comps }));
  if (hx['menstrual.preg'] === 'Pregnant') out.push(prune({ resourceType: 'Observation', id: id + '-pregstatus', meta: meta(p), status: 'final', code: loinc('82810-3', 'Pregnancy status'),
    subject: ref('Patient', id), effectiveDateTime: date(p.lastVisit) || date(p.created), valueCodeableConcept: { coding: [{ system: SYS.sct, code: '77386006', display: 'Pregnant' }], text: 'Pregnant' } }));
  const pregs = (p.pregs || []).filter(r => str(r.y) || str(r.out) || str(r.note)), pregIds = itemIds(id + '-preg', pregs, r => [r.y, r.out, r.sex, r.wt, r.note].join('|'));
  pregs.forEach((r, i) => out.push(prune({ resourceType: 'Observation', id: pregIds[i], meta: meta(p), status: 'final', code: { text: 'Previous pregnancy' }, subject: ref('Patient', id),
    effectiveDateTime: /^\d{4}$/.test(str(r.y)) ? str(r.y) : undefined,
    component: [['Year', r.y], ['Outcome', r.out], ['Baby', r.sex], ['Birth weight (kg)', r.wt], ['Notes', r.note]].filter(([, v]) => str(v)).map(([t, v]) => ({ code: { text: t }, valueString: str(v) })) })));
  // Lab results
  for (const l of (p.labs || []).filter(l => str(l.test) && str(l.value))) {
    const v = num(l.value);
    out.push(prune({ resourceType: 'Observation', id: id + '-lab-' + hash(l.id), meta: meta(p), status: 'final',
      category: [{ coding: [{ system: SYS.obsCat, code: 'laboratory', display: 'Laboratory' }] }], code: { text: str(l.test) }, subject: ref('Patient', id),
      effectiveDateTime: date(l.date), ...(v != null && /^[\d.]+$/.test(str(l.value)) ? { valueQuantity: { value: v, unit: str(l.unit) || undefined } } : { valueString: str(l.value) + (str(l.unit) ? ' ' + str(l.unit) : '') }),
      referenceRange: str(l.range) ? [{ text: str(l.range) }] : undefined, note: str(l.note) ? [{ text: str(l.note) }] : undefined }));
  }
  return out.map(withText);
}
function riskFlag(id, text, subject, encounter, rec) {
  return prune({ resourceType: 'Flag', id, meta: meta(rec), status: 'active', category: [{ text: 'High risk' }], code: { text: str(text) }, subject, encounter });
}
function ageObs(id, pid, age, when, encId, rec, I) {
  return prune({
    resourceType: 'Observation', id, meta: meta(rec), status: 'final',
    code: loinc('30525-0', 'Age'), subject: ref('Patient', pid), performer: [{ reference: 'Practitioner/' + I.dr }], encounter: encId ? ref('Encounter', encId) : undefined,
    effectiveDateTime: when, valueQuantity: { value: num(age), unit: 'years', system: SYS.ucum, code: 'a' }
  });
}

/* ---------- prescription → Encounter, Conditions, Observations, MedicationRequests, … , Composition ---------- */
function rxResources(r, ctx = {}) {
  const I = ids(ctx.inst), SP = ctx.specs || {};
  const PRACT = 'Practitioner/' + I.dr, ORG = 'Organization/' + I.org;
  const final = r.status !== 'draft';
  const pid = patientId(r.patientId), rid = fid(r.id), enc = 'enc-' + rid;
  const P = r.patient || {}, V = r.vitals || {}, when = date(P.date) || (dt(r.created) || '').slice(0, 10) || undefined;
  const authored = dt(r.finalized) || dt(r.created);
  const subject = ref('Patient', pid), encounter = ref('Encounter', enc), m = meta(r), codes = r.codes || {};
  const out = [], sections = [];
  const add = res => { const p = withText(prune(res)); out.push(p); return { reference: `${p.resourceType}/${p.id}` }; };
  const section = (title, code, text, entry) => { if (text || (entry && entry.length)) sections.push({ title, code, text: text ? { status: 'additional', div: text } : undefined, entry }); };
  const spec = SP.SPECS && SP.SPECS[r.spec];

  add({
    resourceType: 'Encounter', id: enc, meta: m,
    identifier: [{ system: SYS.rxId, value: str(r.id) }, rxNumber(r) && { system: SYS.rxNo, value: rxNumber(r) }].filter(Boolean),
    status: final ? 'finished' : 'in-progress',
    class: { system: SYS.actCode, code: 'AMB', display: 'ambulatory' },
    type: P.visit ? [{ text: str(P.visit) + ' visit' }] : undefined,
    serviceType: spec ? { text: spec.label } : undefined,
    subject, participant: [{ individual: { reference: PRACT } }],
    period: { start: when }, serviceProvider: { reference: ORG }, location: [{ location: { reference: 'Location/' + I.loc } }]
  });

  if (isNum(P.age)) add(ageObs(enc + '-age', pid, P.age, when, enc, r, I));
  const rRisk = (r.risk || []).filter(t => str(t)), rRiskIds = itemIds(enc + '-risk', rRisk, t => t);
  rRisk.forEach((t, i) => add(riskFlag(rRiskIds[i], t, subject, encounter, r)));

  // Chief complaints
  const cc = (r.cc || []).filter(c => str(c.t));
  const ccIds = itemIds(enc + '-cc', cc, c => c.t);
  const ccRefs = cc.map((c, i) => add({
    resourceType: 'Condition', id: ccIds[i], meta: m,
    clinicalStatus: { coding: [{ system: SYS.condClin, code: 'active' }] },
    category: [loinc('10154-3', 'Chief complaint')],
    code: concept(c.t, codes), subject, encounter,
    onsetString: str(c.d) || undefined, recordedDate: when
  }));
  section('Chief complaints', loinc('10154-3', 'Chief complaint'), cc.length ? narrUl(cc.map(c => c.t + (str(c.d) ? ' — ' + str(c.d) : ''))) : '', ccRefs);

  section('History of present illness', loinc('10164-2', 'History of Present illness'), str(r.hopi) && narrP(r.hopi));
  section('Past history', loinc('11348-0', 'History of Past illness'), str(r.past) && narrP(r.past));
  section('Family history', loinc('10157-6', 'History of family member diseases'), str(r.family) && narrP(r.family));
  section('Personal history', loinc('29762-2', 'Social history'), str(r.personal) && narrP(r.personal));
  section('Current / previous medication', loinc('10160-0', 'History of Medication use'), str(r.prevmeds) && narrP(r.prevmeds));
  const alg = (r.allergies || []).filter(a => str(a));
  section('Allergies', loinc('48765-2', 'Allergies and adverse reactions Document'), alg.length ? narrUl(alg) : '');

  // Vitals: numbers become profiled vital-sign Observations; anything else is kept as text
  const vit = [], vitText = [];
  const vsCat = [{ coding: [{ system: SYS.obsCat, code: 'vital-signs', display: 'Vital Signs' }] }];
  const vs = { category: vsCat, subject, encounter, effectiveDateTime: when, performer: [{ reference: PRACT }], status: final ? 'final' : 'preliminary', meta: m };
  const qty = (v, unit, code) => ({ value: num(v), unit, system: SYS.ucum, code });
  const prof = p => ({ ...(m || {}), profile: ['http://hl7.org/fhir/StructureDefinition/' + p] });
  const bp = str(V.bp).match(/^(\d{2,3})\s*\/\s*(\d{2,3})$/);
  if (bp) vit.push(add({ resourceType: 'Observation', id: enc + '-bp', ...vs, meta: prof('bp'), code: loinc('85354-9', 'Blood pressure panel with all children optional'),
    component: [{ code: loinc('8480-6', 'Systolic blood pressure'), valueQuantity: qty(bp[1], 'mmHg', 'mm[Hg]') }, { code: loinc('8462-4', 'Diastolic blood pressure'), valueQuantity: qty(bp[2], 'mmHg', 'mm[Hg]') }] }));
  else if (str(V.bp)) vit.push(add({ resourceType: 'Observation', id: enc + '-bp', ...vs, code: loinc('85354-9', 'Blood pressure panel with all children optional'), valueString: str(V.bp) }));
  const tempF = !/c/i.test(str(ctx.tempUnit || 'F'));
  const VS = {
    pulse: [['8867-4', 'Heart rate'], '/min', '/min', 'heartrate'],
    rr: [['9279-1', 'Respiratory rate'], '/min', '/min', 'resprate'],
    temp: [['8310-5', 'Body temperature'], tempF ? '°F' : '°C', tempF ? '[degF]' : 'Cel', 'bodytemp'],
    spo2: [['2708-6', 'Oxygen saturation in Arterial blood'], '%', '%', 'oxygensat', ['59408-5', 'Oxygen saturation in Arterial blood by Pulse oximetry']],
    wt: [['29463-7', 'Body weight'], 'kg', 'kg', 'bodyweight'],
    ht: [['8302-2', 'Body height'], 'cm', 'cm', 'bodyheight']
  };
  for (const [k, [code, unit, ucum, profile, extra]] of Object.entries(VS)) {
    const v = str(V[k]); if (!v) continue;
    const ok = num(v) != null, c = loinc(code[0], code[1]);
    if (extra) c.coding.push({ system: SYS.loinc, code: extra[0], display: extra[1] });
    vit.push(add({ resourceType: 'Observation', id: `${enc}-${k}`, ...vs, meta: ok ? prof(profile) : m, code: c,
      valueQuantity: ok ? qty(v, unit, ucum) : undefined, valueString: ok ? undefined : v }));
  }
  const w = num(V.wt), h = num(V.ht) / 100;
  if (w && h) vit.push(add({ resourceType: 'Observation', id: enc + '-bmi', ...vs, meta: prof('bmi'), code: loinc('39156-5', 'Body mass index (BMI) [Ratio]'),
    valueQuantity: { value: Math.round(w / (h * h) * 10) / 10, unit: 'kg/m2', system: SYS.ucum, code: 'kg/m2' } }));
  if (str(V.rbs)) vit.push(add({ resourceType: 'Observation', id: enc + '-rbs', meta: m, status: vs.status, subject, encounter, effectiveDateTime: when, performer: vs.performer,
    category: [{ coding: [{ system: SYS.obsCat, code: 'laboratory', display: 'Laboratory' }] }], code: loinc('2339-0', 'Glucose [Mass/volume] in Blood'),
    valueQuantity: num(V.rbs) != null ? qty(V.rbs, 'mg/dL', 'mg/dL') : undefined, valueString: num(V.rbs) != null ? undefined : str(V.rbs) }));
  if (str(V.pefr)) vit.push(add({ resourceType: 'Observation', id: enc + '-pefr', meta: m, status: vs.status, subject, encounter, effectiveDateTime: when, performer: vs.performer,
    category: [{ coding: [{ system: SYS.obsCat, code: 'exam', display: 'Exam' }] }], code: { text: 'Peak expiratory flow rate' },
    valueQuantity: num(V.pefr) != null ? qty(V.pefr, 'L/min', 'L/min') : undefined, valueString: num(V.pefr) != null ? undefined : str(V.pefr) }));
  const VL = { bp: ['BP', 'mmHg'], pulse: ['Pulse', '/min'], temp: ['Temp', tempF ? '°F' : '°C'], spo2: ['SpO2', '%'], rr: ['Resp. rate', '/min'], wt: ['Weight', 'kg'], ht: ['Height', 'cm'], rbs: ['RBS', 'mg/dL'], pefr: ['PEFR', 'L/min'] };
  for (const [k, [l, u]] of Object.entries(VL)) if (str(V[k])) vitText.push(`${l} ${str(V[k])} ${u}`);
  section('Vitals', loinc('8716-3', 'Vital signs'), vitText.length ? narrUl(vitText) : '', vit);

  // Examination panels
  const exRefs = [], exText = [];
  const ex = r.exam || {};
  const PANELS = SP.PANELS || {};
  const examCat = [{ coding: [{ system: SYS.obsCat, code: 'exam', display: 'Exam' }] }];
  for (const [pid2, panel] of Object.entries(PANELS)) {
    const comps = [], lines = [];
    for (const f of panel.fields) {
      const v = ex[`${pid2}.${f.id}`];
      if (v == null || v === '' || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && !Object.values(v).some(x => str(Array.isArray(x) ? x.join('') : x)))) continue;
      const base = { meta: m, status: final ? 'final' : 'preliminary', subject, encounter, effectiveDateTime: when, performer: [{ reference: PRACT }],
        category: panel.kind === 'history' ? undefined : examCat };
      if (f.type === 'teeth') {
        for (const [tooth, t] of Object.entries(v)) {
          const txt = [...(t.f || []), ...(t.p || []).map(x => 'Plan: ' + x)].join(', ');
          if (!txt) continue;
          exRefs.push(add({ resourceType: 'Observation', id: `${enc}-tooth${fid(tooth)}`, ...base, code: { text: 'Dental finding' },
            bodySite: { text: `Tooth ${tooth} (FDI)` }, valueString: txt }));
          lines.push(`Tooth ${tooth}: ${txt}`);
        }
        continue;
      }
      if (f.type === 'refraction') {
        const lens = ['r', 'l'].map(side => {
          const e = v[side] || {}, eye = side === 'r' ? 'right' : 'left';
          const sph = num(e.sph), cyl = num(e.cyl), axis = num(e.axis), add_ = num(e.add);
          if (sph == null && cyl == null && add_ == null && !str(e.va)) return null; // an eye with only VA is kept too
          const notes = [str(e.va) && 'VA ' + str(e.va), str(v.pd) && `PD ${str(v.pd)} mm`, str(v.type) && 'Lens: ' + str(v.type)].filter(Boolean).map(text => ({ text }));
          return { product: { coding: [{ system: SYS.visionProduct, code: 'lens' }] }, eye, sphere: sph ?? (cyl != null || add_ != null ? 0 : undefined), cylinder: cyl ?? undefined,
            axis: cyl != null && axis != null ? Math.round(axis) : undefined, add: add_ ?? undefined, note: notes.length ? notes : undefined };
        }).filter(Boolean);
        if (lens.length) {
          exRefs.push(add({ resourceType: 'VisionPrescription', id: enc + '-glasses', meta: m, status: final ? 'active' : 'draft',
            created: authored || when, patient: subject, encounter, dateWritten: authored || when, prescriber: { reference: PRACT }, lensSpecification: lens }));
          lines.push('Glasses: ' + lens.map(l => `${l.eye === 'right' ? 'R' : 'L'} ${l.sphere ?? ''}${l.cylinder != null ? ' / ' + l.cylinder + ' × ' + (l.axis ?? '') : ''}${l.add != null ? ' add ' + l.add : ''}`).join('; ') + (str(v.pd) ? `; PD ${str(v.pd)} mm` : '') + (str(v.type) ? `; ${str(v.type)}` : ''));
        }
        continue;
      }
      if (f.loinc && (f.type === 'num' || f.type === 'date')) {
        const val = f.type === 'num' ? (num(v) != null ? { valueQuantity: { value: num(v), unit: f.unit || undefined, system: SYS.ucum, code: f.ucum || f.unit || '1' } } : { valueString: str(v) })
          : { valueDateTime: date(v) || undefined, valueString: date(v) ? undefined : str(v) };
        exRefs.push(add({ resourceType: 'Observation', id: `${enc}-${fid(pid2)}-${fid(f.id)}`, ...base, code: loinc(f.loinc[0], f.loinc[1]), ...val }));
        lines.push(`${f.label}: ${str(v)}${f.unit && f.type === 'num' ? ' ' + f.unit : ''}`);
        if (f.calc === 'lmp' && ex[`${pid2}.preg`] === 'Pregnant') {
          const ob = obDates(v, when);
          if (ob) {
            exRefs.push(add({ resourceType: 'Observation', id: `${enc}-edd`, ...base, code: loinc('11778-8', 'Delivery date Estimated'), valueDateTime: ob.edd }));
            lines.push('EDD (LMP): ' + ob.edd);
            if (ob.ga) {
              exRefs.push(add({ resourceType: 'Observation', id: `${enc}-ga`, ...base, code: loinc('11884-4', 'Gestational age Estimated'),
                valueQuantity: { value: Math.round(ob.gaDays / 7 * 10) / 10, unit: 'wk', system: SYS.ucum, code: 'wk' } }));
              lines.push('GA (LMP): ' + ob.ga);
            }
          }
        }
        continue;
      }
      const label = f.label;
      if (f.type === 'lr') {
        for (const [side, name] of [['r', 'right'], ['l', 'left']]) {
          const sv = Array.isArray(v[side]) ? v[side].join(', ') : str(v[side]);
          if (sv) comps.push({ code: { text: `${label} – ${name}` }, ...(f.num && num(sv) != null ? { valueQuantity: { value: num(sv), unit: 'mmHg', system: SYS.ucum, code: 'mm[Hg]' } } : { valueString: sv }) });
        }
        lines.push(`${label}: ${['r', 'l'].map(s => { const sv = Array.isArray(v[s]) ? v[s].join(', ') : str(v[s]); return sv ? `${s.toUpperCase()} ${sv}` : ''; }).filter(Boolean).join(' · ')}`);
        continue;
      }
      const sv = Array.isArray(v) ? v.join(', ') : str(v) + (f.type === 'num' && f.unit ? ' ' + f.unit : '');
      comps.push({ code: { text: label }, valueString: sv });
      lines.push(`${label}: ${sv}`);
    }
    if (comps.length) {
      exRefs.push(add({ resourceType: 'Observation', id: `${enc}-${fid(pid2)}`, meta: m, status: final ? 'final' : 'preliminary',
        category: panel.kind === 'history' ? undefined : examCat,
        code: panel.loinc ? loinc(panel.loinc[0], panel.loinc[1]) : { text: panel.title }, subject, encounter, effectiveDateTime: when, performer: [{ reference: PRACT }],
        component: comps }));
    }
    if (lines.length) exText.push(`${panel.title} — ${lines.join('; ')}`);
  }
  section('Examination', loinc('29545-1', 'Physical findings Narrative'), exText.length ? narrUl(exText) : '', exRefs);

  // Diagnoses
  const dx = (r.dx || []).filter(d => str(d));
  const dxIds = itemIds(enc + '-dx', dx, d => d);
  const dxRefs = dx.map((d, i) => add({
    resourceType: 'Condition', id: dxIds[i], meta: m,
    clinicalStatus: { coding: [{ system: SYS.condClin, code: 'active' }] },
    verificationStatus: { coding: [{ system: SYS.condVer, code: final ? 'confirmed' : 'provisional' }] },
    category: [{ coding: [{ system: SYS.condCat, code: 'encounter-diagnosis', display: 'Encounter Diagnosis' }] }],
    code: concept(d, codes), subject, encounter, recordedDate: when, recorder: { reference: PRACT }
  }));
  section('Diagnosis', loinc('29548-5', 'Diagnosis Narrative'), dx.length ? narrUl(dx) : '', dxRefs);

  // Medicines
  const meds = (r.meds || []).filter(x => str(x.name));
  const medIds = itemIds(enc + '-med', meds, x => x.name);
  const medRefs = meds.map((x, i) => add(medRequest(x, medIds[i], { final, subject, encounter, authored, m, PRACT })));
  section('Medicines prescribed', loinc('57828-6', 'Prescription list'),
    meds.length ? narrUl(meds.map(x => [x.name, x.comp && `(${x.comp})`, x.freq, x.timing, x.dur && `${x.dur} ${x.unit || 'days'}`, x.instr].filter(Boolean).join(' · '))) : '', medRefs);

  // Procedures: done today → Procedure, advised → ServiceRequest
  const px = (r.proc || []).filter(p => str(p.t));
  const pxIds = itemIds(enc + '-px', px, p => p.t);
  const pxRefs = px.map((p, i) => p.done
    ? add({ resourceType: 'Procedure', id: pxIds[i], meta: m, status: final ? 'completed' : 'in-progress', code: concept(p.t, codes), subject, encounter,
        performedDateTime: when, performer: [{ actor: { reference: PRACT } }], location: undefined })
    : add({ resourceType: 'ServiceRequest', id: pxIds[i], meta: m, status: final ? 'active' : 'draft', intent: 'plan',
        category: [{ coding: [{ system: SYS.sct, code: '387713003', display: 'Surgical procedure' }], text: 'Procedure' }],
        code: concept(p.t, codes), subject, encounter, authoredOn: authored, requester: { reference: PRACT } }));
  section('Procedures', loinc('47519-4', 'History of Procedures Document'), px.length ? narrUl(px.map(p => `${p.t} — ${p.done ? 'done' : 'advised'}`)) : '', pxRefs);

  // Investigations
  const ix = (r.ix || []).filter(t => str(t));
  const ixIds = itemIds(enc + '-ix', ix, t => t);
  const ixRefs = ix.map((t, i) => add({
    resourceType: 'ServiceRequest', id: ixIds[i], meta: m, status: final ? 'active' : 'draft', intent: 'order',
    category: [{ coding: [{ system: SYS.sct, code: '108252007', display: 'Laboratory procedure' }], text: 'Investigation' }],
    code: concept(t, codes), subject, encounter, authoredOn: authored, requester: { reference: PRACT }
  }));
  section('Investigations', loinc('30954-2', 'Relevant diagnostic tests/laboratory data Narrative'), ix.length ? narrUl(ix) : '', ixRefs);

  // Advice + follow-up → CarePlan
  const adv = (r.adv || []).filter(t => str(t)), fu = r.fu || {};
  const hasFu = date(fu.date) || str(fu.note);
  if (adv.length || hasFu) {
    const cp = add({
      resourceType: 'CarePlan', id: enc + '-plan', meta: m, status: final ? 'active' : 'draft', intent: 'plan',
      title: 'Advice and follow-up', subject, encounter, created: authored, author: { reference: PRACT },
      activity: [
        ...adv.map(t => ({ detail: { status: 'not-started', description: str(t) } })),
        ...(hasFu ? [{ detail: { kind: 'Appointment', code: { text: 'Follow-up visit' }, status: 'not-started',
          scheduledPeriod: date(fu.date) ? { start: date(fu.date) } : undefined, description: str(fu.note) || 'Follow-up visit' } }] : [])
      ]
    });
    section('Advice and follow-up', loinc('18776-5', 'Plan of care note'),
      narrUl([...adv, ...(hasFu ? [`Follow-up: ${str(fu.date)}${str(fu.note) ? ' — ' + str(fu.note) : ''}`] : [])]), [cp]);
  }

  // The note printed at the foot of the prescription (Settings → Footer note).
  if (str(ctx.footer)) section('Note', { text: 'Prescription footer note' }, narrP(ctx.footer));

  add({
    resourceType: 'Composition', id: enc + '-doc', meta: m,
    identifier: rxNumber(r) ? { system: SYS.rxNo, value: rxNumber(r) } : { system: SYS.rxId, value: str(r.id) },
    status: final ? 'final' : 'preliminary',
    type: loinc('11488-4', 'Consult note'),
    subject, encounter, date: authored || when, author: [{ reference: PRACT }],
    title: 'Prescription' + (spec ? ` – ${spec.label}` : '') + (P.visit ? ` (${str(P.visit)} visit)` : ''),
    custodian: { reference: ORG },
    section: sections
  });
  return out;
}

function medRequest(x, id, { final, subject, encounter, authored, m, PRACT }) {
  const freq = str(x.freq), bounds = duration(x.dur, x.unit);
  const parts = freq.split('-');
  const slots = SLOTS[parts.length];
  const base = {
    text: [freq, x.timing, x.dur && `${x.dur} ${x.unit || 'days'}`].filter(Boolean).join(' · ') || undefined,
    additionalInstruction: str(x.timing) ? [{ text: str(x.timing) }] : undefined,
    patientInstruction: str(x.instr) || undefined
  };
  let dosage;
  if (slots && parts.every(p => num(p) != null)) {
    dosage = parts.map((p, i) => ({ v: num(p), when: slots[i] })).filter(s => s.v > 0).map(s => ({
      sequence: 1, ...base, timing: { repeat: { boundsDuration: bounds, frequency: 1, period: 1, periodUnit: 'd', when: [s.when] } },
      doseAndRate: [{ doseQuantity: { value: s.v } }]
    }));
  } else {
    const sos = /^sos$|as needed|when required|prn/i.test(freq);
    const weekly = /weekly|once a week/i.test(freq);
    dosage = [{ sequence: 1, ...base, asNeededBoolean: sos || undefined,
      timing: (bounds || weekly) ? { repeat: { boundsDuration: bounds, ...(weekly ? { frequency: 1, period: 1, periodUnit: 'wk' } : {}) } } : undefined }];
  }
  const q = qtyOf(x);
  return {
    resourceType: 'MedicationRequest', id, meta: m,
    status: final ? 'active' : 'draft', intent: 'order',
    contained: [{ resourceType: 'Medication', id: 'med', code: { text: str(x.name) }, ingredient: str(x.comp) ? [{ itemCodeableConcept: { text: str(x.comp) } }] : undefined }],
    medicationReference: { reference: '#med', display: str(x.name) },
    subject, encounter, authoredOn: authored, requester: { reference: PRACT },
    dosageInstruction: dosage,
    dispenseRequest: (q || bounds) ? { quantity: q ? { value: q } : undefined, expectedSupplyDuration: bounds } : undefined
  };
}
function qtyOf(x) {
  const parts = str(x.freq).replace(/½/g, '.5').split('-');
  if (parts.length < 2 || parts.some(p => num(p) == null)) return null;
  const pd = parts.reduce((s, p) => s + num(p), 0), d = parseInt(x.dur, 10);
  return pd && d ? Math.ceil(pd * d * ({ days: 1, weeks: 7, months: 30 }[x.unit] || 1)) : null;
}

/* ---------- export ---------- */
const keyOf = res => `${res.resourceType}/${res.id}`;
const ORDER = ['Organization', 'Practitioner', 'Patient'];
const rank = r => { const i = ORDER.indexOf(r.resourceType); return i < 0 ? (r.resourceType === 'Encounter' ? 3 : 4) : i; };
function transactionBundle(resources, base = BASE) {
  const list = [...resources].sort((a, b) => rank(a) - rank(b));
  return {
    resourceType: 'Bundle', type: 'transaction', timestamp: new Date().toISOString(),
    entry: list.map(res => ({ fullUrl: `${base.replace(/\/$/, '')}/${keyOf(res)}`, resource: res, request: { method: 'PUT', url: keyOf(res) } }))
  };
}
// Things removed in the app ("Type/id" keys) → DELETE entries. Referrers (Composition, Encounter) go first.
function deleteBundle(keys, type = 'transaction') {
  const order = k => ['Composition', 'CarePlan', 'MedicationRequest', 'ServiceRequest', 'Procedure', 'Condition', 'VisionPrescription', 'Observation', 'AllergyIntolerance', 'Encounter', 'Patient'].indexOf(k.split('/')[0]);
  const list = [...keys].sort((a, b) => (order(a) < 0 ? 99 : order(a)) - (order(b) < 0 ? 99 : order(b)));
  return { resourceType: 'Bundle', type, timestamp: new Date().toISOString(), entry: list.map(url => ({ request: { method: 'DELETE', url } })) };
}
// Public test servers are open to anyone: only sample (mock) records may go there.
const PUBLIC_TEST = /(^|\.)(hapi\.fhir\.org|server\.fire\.ly|r4\.smarthealthit\.org|launch\.smarthealthit\.org|test\.fhir\.org|fhir\.simplifier\.net|r4\.test\.pyrohealth\.net)$/i;
const isPublicTest = url => { try { return PUBLIC_TEST.test(new URL(url).hostname); } catch { return false; } };
const isMock = res => (res.meta?.tag || []).some(t => t.code === 'mock');

const api = { MAP_V, BASE, settingsResources, patientResources, rxResources, transactionBundle, deleteBundle, keyOf, obDates, isPublicTest, isMock, ids };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.FHIRMAP = api;
})(typeof self !== 'undefined' ? self : this);
