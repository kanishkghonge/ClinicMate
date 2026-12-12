/* Made-up sample patients, one or two per speciality. Used by Settings → "Load sample data" and by
   tools/fhir-check.mjs. Every record is tagged mock, so it can be told apart and removed. */
(function (root) {
'use strict';
function samples(seed) {
  const s = seed || Math.random().toString(36).slice(2, 7);
  const day = n => { const d = new Date(Date.now() - n * 864e5); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); }; // local date, not UTC
  const ms = n => Date.now() - n * 864e5;
  const med = (name, freq, timing, dur, unit = 'days', instr = '', comp = '') => ({ name, comp, freq, timing, dur: String(dur), unit, instr });
  const P = [
    ['Sunita Sharma', '9800000101', '32', 'F', ['No known drug allergy'], 'obg'],
    ['Rahul Mehta', '9800000102', '45', 'M', ['Sulfa drugs'], 'surgery'],
    ['Kamla Devi', '9800000103', '61', 'F', [], 'medicine'],
    ['Arjun Singh', '9800000104', '38', 'M', [], 'ortho'],
    ['Neha Kapoor', '9800000105', '27', 'F', ['Penicillin'], 'ent'],
    ['Ramesh Iyer', '9800000106', '66', 'M', [], 'ophtha'],
    ['Priya Verma', '9800000107', '29', 'F', [], 'psych'],
    ['Aman Gupta', '9800000108', '22', 'M', [], 'derm'],
    ['Farah Khan', '9800000109', '54', 'F', ['NSAIDs'], 'resp'],
    ['Vikram Rao', '9800000110', '35', 'M', [], 'dental'],
    ['Meera Joshi', '9800000111', '8', 'F', [], 'general']
  ];
  const patients = P.map(([name, phone, age, sex, allergies], i) => ({ id: `mk${s}p${i}`, name, phone, age, sex, allergies, created: day(40), mock: true }));
  const base = (i, spec, d, extra) => ({
    id: `mk${s}r${i}${spec}${d}`, patientId: patients[i].id, status: 'final', spec, created: ms(d), updated: ms(d), finalized: ms(d), mock: true,
    patient: { name: patients[i].name, age: patients[i].age, sex: patients[i].sex, phone: patients[i].phone, date: day(d), visit: 'New' },
    cc: [], hopi: '', past: '', family: '', personal: '', prevmeds: '', allergies: patients[i].allergies,
    vitals: {}, exam: {}, dx: [], codes: {}, meds: [], proc: [], ix: [], adv: [], fu: { date: '', note: '' }, ...extra
  });
  const rx = [
    base(0, 'obg', 2, { cc: [{ t: 'Routine antenatal check-up', d: '' }, { t: 'Nausea and vomiting in pregnancy', d: '2 weeks' }],
      hopi: 'Spontaneous conception. Folic acid taken since conception. No bleeding or leaking per vaginum.',
      vitals: { bp: '110/70', pulse: '84', wt: '58', ht: '158' },
      exam: { 'menstrual.lmp': day(72), 'menstrual.preg': 'Pregnant', 'menstrual.cycle': 'Regular', 'obstetric.g': '2', 'obstetric.p': '1', 'obstetric.a': '0', 'obstetric.l': '1',
        'obstetric.prev': ['LSCS'], 'anc.fhr': '152', 'anc.pres': 'Not palpable', 'anc.oed': 'Nil' },
      dx: ['Z34.8 Supervision of other normal pregnancy', 'O34.2 Previous caesarean section', 'O21.0 Mild hyperemesis gravidarum'],
      meds: [med('Tab. Folic acid 5 mg', '1-0-0', 'After food', 1, 'months'), med('Tab. Doxylamine + Pyridoxine 10/10 mg', '0-0-1', 'At bedtime', 10, 'days')],
      ix: ['CBC', 'Blood group & Rh type', 'TSH', 'HIV I & II', 'HBsAg', 'NT scan + double marker'], adv: ['Frequent small meals', 'Plenty of fluids – 2.5 to 3 litres a day'],
      fu: { date: day(-28), note: 'With NT scan' } }),
    base(1, 'surgery', 5, { cc: [{ t: 'Swelling in groin', d: '6 months' }], hopi: 'Swelling increasing in size. Reducible on lying down.',
      vitals: { bp: '130/84', pulse: '76', temp: '98.4', spo2: '98', wt: '78' },
      exam: { 'local.site': 'Right inguinal region', 'local.size': '4 × 3 cm', 'local.palp': ['Non-tender', 'Soft', 'Cough impulse +', 'Reducible'] },
      dx: ['K40.9 Inguinal hernia'], proc: [{ t: 'Hernioplasty (mesh repair)', done: false }],
      ix: ['CBC', 'Blood sugar – random', 'ECG', 'USG inguinoscrotal'], adv: ['Avoid heavy weight lifting for 6 weeks', 'Pre-anaesthetic check-up (PAC)'] }),
    base(2, 'medicine', 10, { cc: [{ t: 'Routine diabetes review', d: '' }, { t: 'Numbness in hands and feet', d: '3 months' }],
      vitals: { bp: '148/92', pulse: '82', temp: '98.2', spo2: '97', rr: '16', wt: '71', ht: '152', rbs: '232' },
      exam: { 'gen.f': ['Conscious, oriented', 'No pallor', 'No pedal oedema'], 'sys.cvs': 'S1 S2 heard, no murmur', 'sys.rs': 'Bilateral air entry equal, NVBS' },
      dx: ['E11.9 Type 2 diabetes mellitus', 'I10 Essential hypertension', 'G62.9 Peripheral neuropathy'],
      meds: [med('Tab. Metformin 500 mg SR', '1-0-1', 'After food', 1, 'months'), med('Tab. Telmisartan 40 mg', '1-0-0', 'Morning', 1, 'months'),
        med('Cap. Pregabalin + Methylcobalamin 75 mg/750 mcg', '0-0-1', 'At bedtime', 1, 'months')],
      ix: ['HbA1c', 'Lipid profile', 'KFT', 'Urine albumin-creatinine ratio'], adv: ['Diabetic diet', 'Low salt diet (< 5 g/day)', 'Foot care for diabetes'], fu: { date: day(-20), note: '' } }),
    base(3, 'ortho', 7, { cc: [{ t: 'Low back pain radiating to leg', d: '3 weeks' }],
      exam: { 'msk.side': 'Left', 'msk.region': ['Lumbar spine'], 'msk.f': ['Tenderness', 'Spasm', 'Restricted movements'], 'msk.tests': ['SLR positive'], 'msk.rom': 'SLR left 40°',
        'immob.imm': ['LS belt'] },
      dx: ['M51.1 Lumbar disc prolapse with radiculopathy'], meds: [med('Tab. Aceclofenac + Thiocolchicoside 100/4 mg', '1-0-1', 'After food', 5, 'days'), med('Tab. Pantoprazole 40 mg', '1-0-0', 'Before food', 5, 'days')],
      ix: ['MRI lumbosacral spine'], adv: ['Avoid forward bending and lifting weights', 'Back extension exercises'] }),
    base(4, 'ent', 3, { cc: [{ t: 'Ear pain', d: '3 days' }, { t: 'Ear discharge', d: '2 days' }], vitals: { temp: '99.6' },
      exam: { 'entexam.ear': { r: ['Discharge', 'Canal oedema'], l: ['Normal'] }, 'entexam.rinne': { r: 'Negative', l: 'Positive' }, 'entexam.weber': 'Lateralised to right', 'entexam.throat': ['Normal'] },
      dx: ['H60.9 Otitis externa'], meds: [med('Ear drops Ciprofloxacin + Dexamethasone', '3 drops 1-1-1', '', 7, 'days', 'Right ear')],
      adv: ['Keep ear dry – no water entry'], proc: [{ t: 'Aural toilet', done: true }] }),
    base(5, 'ophtha', 12, { cc: [{ t: 'Diminished vision – distance', d: '1 year' }, { t: 'Diminished vision – near', d: '6 months' }],
      exam: { 'vision.va': { r: '6/18', l: '6/12' }, 'vision.vag': { r: '6/9', l: '6/6' }, 'vision.nv': { r: 'N8', l: 'N6' }, 'vision.iop': { r: '16', l: '17' },
        'eyeexam.lens': { r: ['NS grade 2'], l: ['NS grade 1'] }, 'eyeexam.fundus': { r: ['CDR 0.3'], l: ['CDR 0.3'] },
        'glasses.rx': { r: { sph: '-1.25', cyl: '-0.50', axis: '90', add: '+2.25', va: '6/9' }, l: { sph: '-0.75', cyl: '', axis: '', add: '+2.25', va: '6/6' }, pd: '62', type: 'Progressive' } },
      dx: ['H25.9 Senile cataract', 'H52.1 Myopia', 'H52.4 Presbyopia'], meds: [med('Eye drops Carboxymethylcellulose 0.5%', '1-1-1-1', '', 1, 'months', 'Both eyes')],
      adv: ['Wear glasses regularly'], fu: { date: day(-170), note: '' } }),
    base(6, 'psych', 20, { cc: [{ t: 'Low mood', d: '3 months' }, { t: 'Decreased sleep', d: '1 month' }], hopi: 'Insidious onset. Gradually worsening. Precipitated by stress at work.',
      exam: { 'mse.mood': ['"I am feeling low"'], 'mse.affect': ['Sad'], 'mse.risk': ['No risk to self'], 'mse.notes': 'Cooperative, good rapport.' },
      dx: ['F32.1 Moderate depressive episode'], meds: [med('Tab. Escitalopram 10 mg', '1-0-0', 'After food', 30), med('Tab. Clonazepam 0.25 mg', '0-0-½', 'At bedtime', 14, 'days', 'Only if unable to sleep')],
      ix: ['Thyroid profile (T3, T4, TSH)'], adv: ['Cognitive Behavioural Therapy (CBT)', 'Maintain regular sleep schedule'] }),
    base(7, 'derm', 6, { cc: [{ t: 'Ring-like lesions', d: '1 month' }, { t: 'Itching', d: '1 month' }], hopi: 'Itching worse at night. Used steroid creams.',
      exam: { 'skin.site': ['Groin', 'Buttocks'], 'skin.pattern': ['Annular', 'Symmetrical'], 'skin.morph': ['Plaque', 'Scaling', 'Active border with central clearing'] },
      dx: ['B35.6 Tinea cruris'], meds: [med('Cap. Itraconazole 200 mg', '1-0-0', 'After food', 3, 'weeks'), med('Cream Luliconazole 1%', '1-0-1', '', 4, 'weeks', 'Apply 2 cm beyond the lesion')],
      ix: ['KOH mount'], adv: ['Keep skin folds dry', 'Do not share towels and clothes'] }),
    base(8, 'resp', 4, { cc: [{ t: 'Breathlessness', d: '2 years' }, { t: 'Cough with sputum', d: '1 week' }],
      vitals: { bp: '128/80', pulse: '96', spo2: '93', rr: '22', pefr: '210', temp: '98.6' },
      exam: { 'chest.insp': ['Barrel chest', 'Pursed lip breathing'], 'chest.ausc': ['Wheeze – bilateral', 'Prolonged expiration'], 'chest.mmrc': 'Grade 2', 'chest.packyr': '20', 'chest.inh': 'Needs correction' },
      dx: ['J44.1 Acute exacerbation of COPD'], meds: [med('Rotacap Tiotropium 18 mcg', '1-0-0', '', 3, 'months'), med('Tab. Prednisolone 40 mg', '1-0-0', 'After food', 5, 'days')],
      ix: ['Spirometry / PFT with bronchodilator reversibility', 'Chest X-ray PA view'], adv: ['Inhaler technique demonstrated', 'Quit smoking – counselling given'], proc: [{ t: 'Nebulisation', done: true }] }),
    base(9, 'dental', 1, { cc: [{ t: 'Toothache', d: '5 days' }],
      exam: { 'teeth.chart': { 36: { f: ['Deep caries', 'Tender on percussion'], p: ['RCT'] }, 46: { f: ['Caries'], p: ['Filling'] } }, 'oral.f': ['Oral hygiene – fair', 'Calculus +'] },
      dx: ['K04.0 Pulpitis', 'K02.1 Dental caries (dentine)'], proc: [{ t: 'RCT – tooth 36', done: false }, { t: 'Composite restoration – tooth 46', done: false }, { t: 'Scaling & polishing', done: true }],
      meds: [med('Tab. Ibuprofen + Paracetamol 400/325 mg', 'SOS', '', 3, 'days', 'Only if pain')], adv: ['Brush twice daily with soft brush – modified Bass technique'] }),
    base(10, 'general', 0, { cc: [{ t: 'Fever', d: '2 days' }, { t: 'Sore throat', d: '2 days' }], vitals: { temp: '101.2', pulse: '108', spo2: '98', wt: '24' },
      exam: { 'gen.f': ['Febrile', 'No pallor'] }, dx: ['J03.9 Acute tonsillitis'],
      meds: [med('Syp. Paracetamol 250 mg/5 ml', '6 ml SOS', '', 3, 'days', 'If fever > 100°F, at least 6 hours apart'), med('Syp. Amoxicillin + Clavulanic acid 228.5 mg/5 ml', '5 ml 1-0-1', 'After food', 5, 'days')],
      adv: ['Plenty of oral fluids', 'Warm saline gargles'], status: 'draft' })
  ];
  const settings = { name: 'Dr. Sample Doctor', qual: 'MBBS, MD', spec: 'Consultant', reg: 'SAMPLE-0001', council: 'Sample Medical Council', clinic: 'Sample Clinic',
    address: '1 Sample Road, Sample City', phone: '0000000000', email: 'sample@example.com' };
  return { settings, patients, rx };
}
if (typeof module !== 'undefined' && module.exports) module.exports = samples; else root.RXSAMPLES = samples;
})(typeof self !== 'undefined' ? self : this);
