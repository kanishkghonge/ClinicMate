/* Speciality modes for the prescription pad.

   "general" is the base every mode uses. Each speciality adds its own curated suggestions
   (complaints, ICD-10 diagnoses, medicines, tests, advice, procedures) and its own examination
   panels. Panels are declarative: rx.js draws them, fhir.js turns them into FHIR Observations.

   Field types
     chips   multi-select chips + "write your own"        one   single-select chips
     text    short text, optional quick picks (opts)       num   number with unit (loinc → own Observation)
     date    date (loinc → own Observation)                lr    right / left values (eyes, ears, sides)
     teeth   FDI dental chart                              refraction  spectacle prescription (→ VisionPrescription)

   Diagnoses written "CODE Description" carry their ICD-10 code into FHIR.
   Works in the browser (window.SPECS) and in Node (tests) when window.PSYCH is loaded first. */
(function (root) {
'use strict';
const P = root.PSYCH || {};
const merge = (...lists) => [...new Set(lists.flat())];

/* ---------------- shared building blocks ---------------- */
const VITALS = {
  bp: { label: 'BP', ph: '120/80', unit: 'mmHg', im: 'numeric' },
  pulse: { label: 'Pulse', ph: '/min', unit: '/min', im: 'numeric' },
  temp: { label: 'Temp', ph: '°F', unit: '°F', im: 'decimal' },
  spo2: { label: 'SpO₂', ph: '%', unit: '%', im: 'numeric' },
  rr: { label: 'Resp. rate', ph: '/min', unit: '/min', im: 'numeric' },
  wt: { label: 'Wt (kg)', ph: 'kg', unit: 'kg', im: 'decimal' },
  ht: { label: 'Ht (cm)', ph: 'cm', unit: 'cm', im: 'decimal' },
  rbs: { label: 'RBS', ph: 'mg/dL', unit: 'mg/dL', im: 'numeric' },
  pefr: { label: 'PEFR', ph: 'L/min', unit: 'L/min', im: 'numeric' }
};

const BASE = {
  durations: P.durations || ['1 day', '2 days', '3 days', '5 days', '1 week', '2 weeks', '1 month', '3 months', '6 months', '1 year'],
  frequencies: ['1-0-0', '0-0-1', '1-0-1', '1-1-1', '0-1-0', '1-1-1-1', '½-0-½', '0-0-½', 'SOS', 'Once a week', 'Stat'],
  timings: ['After food', 'Before food', 'At bedtime', 'Empty stomach', 'Morning', 'With milk'],
  instructions: ['Complete the full course', 'Do not stop suddenly', 'Only if needed', 'Only if fever > 100°F', 'Apply thin layer',
    'Shake well before use', 'Rinse mouth after use', 'May cause drowsiness – avoid driving', 'Taper and stop as advised', 'Continue till next visit'],
  hopi: ['Patient was apparently well', 'Sudden onset', 'Gradual onset', 'Insidious onset', 'Progressive', 'Intermittent', 'Continuous',
    'Gradually worsening', 'Gradually improving', 'Aggravated by activity', 'Relieved by rest', 'Relieved by medication',
    'Associated with fever', 'No fever', 'No vomiting', 'No similar complaints in the past', 'Similar complaints in the past',
    'Took treatment elsewhere with partial relief', 'No relief with medication', 'Appetite normal', 'Sleep normal',
    'Bowel and bladder habits normal', 'Better since last visit', 'Symptoms persist', 'No side effects reported', 'Doing well'],
  pastHistory: ['No significant past history', 'Diabetes mellitus', 'Hypertension', 'Hypothyroidism', 'Asthma', 'COPD', 'Coronary artery disease',
    'Tuberculosis – treated', 'Epilepsy', 'Chronic kidney disease', 'Previous surgery', 'Blood transfusion', 'Covid-19 infection'],
  familyHistory: ['No significant family history', 'Diabetes in family', 'Hypertension in family', 'Heart disease in family', 'Cancer in family',
    'Asthma / allergy in family', 'Thyroid disease in family'],
  personalHistory: ['Vegetarian', 'Mixed diet', 'Non-smoker', 'Smoker', 'Tobacco chewing', 'No alcohol', 'Occasional alcohol', 'Regular alcohol',
    'Sedentary lifestyle', 'Regular exercise', 'Married', 'Unmarried', 'Sleep normal', 'Bowel and bladder normal'],
  allergies: ['No known drug allergy', 'Penicillin', 'Sulfa drugs', 'NSAIDs', 'Aspirin', 'Cephalosporins', 'Iodine contrast', 'Latex', 'Dust', 'Pollen', 'Peanuts', 'Eggs'],
  // High-risk tags on the patient (red badges in the header and on the prescription)
  risks: ['Diabetes', 'Hypertension', 'Heart disease', 'Asthma', 'Thyroid disorder', 'Epilepsy', 'Kidney disease', 'On blood thinners', 'Pregnant']
};

/* Panels shared by several modes */
const PANELS = {
  gen: { title: 'General examination', fields: [
    { id: 'f', label: 'Findings', type: 'chips', opts: ['Conscious, oriented', 'Afebrile', 'Febrile', 'No pallor', 'Pallor', 'No icterus', 'Icterus',
      'No cyanosis', 'No clubbing', 'Clubbing', 'No lymphadenopathy', 'Lymphadenopathy', 'No pedal oedema', 'Pedal oedema', 'Dehydrated', 'Well hydrated'] }
  ] },
  sys: { title: 'Systemic examination', fields: [
    { id: 'cvs', label: 'CVS', type: 'text', opts: ['S1 S2 heard, no murmur', 'Murmur present', 'Tachycardia', 'Irregular rhythm'] },
    { id: 'rs', label: 'RS', type: 'text', opts: ['Bilateral air entry equal, NVBS', 'Wheeze', 'Crepitations', 'Decreased air entry'] },
    { id: 'pa', label: 'P/A', type: 'text', opts: ['Soft, non-tender', 'No organomegaly', 'Tenderness', 'Guarding', 'Distended', 'Bowel sounds present'] },
    { id: 'cns', label: 'CNS', type: 'text', opts: ['No focal neurological deficit', 'Higher functions normal', 'Neck stiffness', 'Weakness'] }
  ] }
};

/* ---------------- specialities ---------------- */
const SPECS = {
general: {
  label: 'General', desc: 'Works for every OPD',
  vitals: ['bp', 'pulse', 'temp', 'spo2', 'wt', 'ht'],
  panels: ['gen', 'sys'],
  complaints: ['Fever', 'Cough', 'Cold / runny nose', 'Sore throat', 'Headache', 'Body ache', 'Weakness', 'Fatigue', 'Giddiness',
    'Abdominal pain', 'Acidity / heartburn', 'Vomiting', 'Nausea', 'Loose motions', 'Constipation', 'Loss of appetite', 'Burning urination',
    'Back pain', 'Joint pain', 'Neck pain', 'Chest pain', 'Breathlessness', 'Palpitations', 'Skin rash', 'Itching', 'Swelling of feet',
    'Weight loss', 'Weight gain', 'Sleep disturbance', 'Anxiety', 'Ear pain', 'Eye redness', 'Toothache', 'Follow-up review', 'Routine check-up'],
  dx: ['J00 Acute nasopharyngitis (common cold)', 'J02.9 Acute pharyngitis', 'J03.9 Acute tonsillitis', 'J06.9 Upper respiratory tract infection',
    'J20.9 Acute bronchitis', 'J18.9 Pneumonia', 'A09 Infectious gastroenteritis', 'A01.0 Typhoid fever', 'A90 Dengue fever', 'B54 Malaria',
    'R50.9 Fever, unspecified', 'K21.9 Gastro-oesophageal reflux disease', 'K29.7 Gastritis', 'K59.0 Constipation', 'N39.0 Urinary tract infection',
    'I10 Essential hypertension', 'E11.9 Type 2 diabetes mellitus', 'E03.9 Hypothyroidism', 'E78.5 Dyslipidaemia', 'E66.9 Obesity',
    'D50.9 Iron deficiency anaemia', 'E55.9 Vitamin D deficiency', 'E53.8 Vitamin B12 deficiency', 'M54.5 Low back pain', 'M54.2 Cervicalgia',
    'M79.1 Myalgia', 'R51 Headache', 'G43.9 Migraine', 'R42 Dizziness', 'L50.9 Urticaria', 'B35.4 Tinea corporis', 'H10.9 Conjunctivitis',
    'J45.9 Asthma', 'F41.1 Generalised anxiety disorder', 'G47.0 Insomnia', 'Z00.0 General medical examination'],
  meds: [['Paracetamol', ['500 mg', '650 mg'], 'Tab'], ['Ibuprofen', ['400 mg'], 'Tab'], ['Aceclofenac + Paracetamol', ['100/325 mg'], 'Tab'],
    ['Diclofenac', ['50 mg'], 'Tab'], ['Cetirizine', ['10 mg'], 'Tab'], ['Levocetirizine', ['5 mg'], 'Tab'], ['Montelukast + Levocetirizine', ['10/5 mg'], 'Tab'],
    ['Fexofenadine', ['120 mg', '180 mg'], 'Tab'], ['Amoxicillin + Clavulanic acid', ['625 mg'], 'Tab'], ['Amoxicillin', ['500 mg'], 'Cap'],
    ['Azithromycin', ['250 mg', '500 mg'], 'Tab'], ['Cefixime', ['200 mg'], 'Tab'], ['Cefuroxime', ['500 mg'], 'Tab'], ['Doxycycline', ['100 mg'], 'Cap'],
    ['Ciprofloxacin', ['500 mg'], 'Tab'], ['Levofloxacin', ['500 mg'], 'Tab'], ['Nitrofurantoin', ['100 mg'], 'Cap'], ['Metronidazole', ['400 mg'], 'Tab'],
    ['Ofloxacin + Ornidazole', ['200/500 mg'], 'Tab'], ['Pantoprazole', ['40 mg'], 'Tab'], ['Rabeprazole + Domperidone', ['20/30 mg'], 'Cap'],
    ['Omeprazole', ['20 mg'], 'Cap'], ['Ondansetron', ['4 mg'], 'Tab'], ['Domperidone', ['10 mg'], 'Tab'], ['Dicyclomine', ['20 mg'], 'Tab'],
    ['Drotaverine', ['80 mg'], 'Tab'], ['ORS', [''], 'Sachet'], ['Racecadotril', ['100 mg'], 'Cap'], ['Lactulose', ['10 g/15 ml'], 'Syp'],
    ['Isabgol husk', [''], 'Powder'], ['Antacid gel', [''], 'Syp'], ['Ambroxol + Guaifenesin', [''], 'Syp'], ['Dextromethorphan', [''], 'Syp'],
    ['Amlodipine', ['5 mg', '10 mg'], 'Tab'], ['Telmisartan', ['40 mg', '80 mg'], 'Tab'], ['Metformin', ['500 mg', '1000 mg'], 'Tab'],
    ['Glimepiride', ['1 mg', '2 mg'], 'Tab'], ['Atorvastatin', ['10 mg', '20 mg', '40 mg'], 'Tab'], ['Levothyroxine', ['25 mcg', '50 mcg', '75 mcg', '100 mcg'], 'Tab'],
    ['Ferrous ascorbate + Folic acid', [''], 'Tab'], ['Calcium + Vitamin D3', ['500 mg'], 'Tab'], ['Cholecalciferol', ['60000 IU'], 'Cap'],
    ['Methylcobalamin', ['1500 mcg'], 'Tab'], ['Vitamin B complex', [''], 'Cap'], ['Multivitamin', [''], 'Tab'], ['Zinc', ['20 mg'], 'Tab']],
  ix: ['CBC', 'ESR', 'CRP', 'Blood sugar – fasting', 'Blood sugar – PP', 'HbA1c', 'Lipid profile', 'LFT', 'KFT', 'Thyroid profile (T3, T4, TSH)', 'TSH',
    'Urine routine & microscopy', 'Urine culture & sensitivity', 'Vitamin D (25-OH)', 'Vitamin B12', 'Serum iron studies', 'Serum electrolytes',
    'Dengue NS1 antigen', 'Malaria antigen', 'Widal test', 'Typhidot IgM', 'Chest X-ray PA view', 'ECG', 'USG whole abdomen', 'Stool routine'],
  adviceGroups: {
    'General': ['Plenty of oral fluids', 'Adequate rest', 'Light, easily digestible diet', 'Steam inhalation 2–3 times a day', 'Warm saline gargles',
      'Avoid oily and spicy food', 'Avoid cold drinks', 'Hand hygiene', 'Take medicines regularly as prescribed', 'Complete the antibiotic course'],
    'Lifestyle': ['Daily walk for 30 minutes', 'Low salt diet', 'Diabetic diet', 'Weight reduction', 'Quit smoking', 'Avoid alcohol', 'Regular sleep schedule'],
    'Safety': ['Monitor temperature', 'Monitor BP at home', 'Monitor blood sugar at home', 'Come back if symptoms worsen', 'Go to emergency if breathless or chest pain']
  },
  procedures: ['Dressing', 'Injection given', 'Nebulisation', 'IV fluids', 'Wound suturing', 'Suture removal', 'ECG done', 'Ear wax removal'],
  fu: [3, 5, 7, 14, 30, 90]
},

obg: {
  label: 'Obstetrics & Gynaecology', short: 'Obs & Gynae', desc: 'Menstrual, obstetric, ANC, P/S, P/V',
  vitals: ['bp', 'pulse', 'wt', 'ht', 'temp', 'spo2'],
  panels: ['menstrual', 'obstetric', 'anc', 'gynexam'],
  risks: ['Hypertension', 'Pre-eclampsia', 'GDM', 'Diabetes', 'Previous LSCS', 'Rh negative', 'Hypothyroidism', 'Anaemia', 'Twins', 'Placenta previa',
    'Bad obstetric history', 'Elderly gravida', 'Teenage pregnancy', 'IVF pregnancy', 'Heart disease', 'Epilepsy', 'Asthma'],
  complaints: ['Irregular periods', 'Heavy menstrual bleeding', 'Painful periods', 'Scanty periods', 'Delayed periods', 'Missed period', 'Amenorrhoea',
    'Bleeding between periods', 'Post-menopausal bleeding', 'White discharge per vaginum', 'Foul-smelling discharge', 'Itching in genital area',
    'Lower abdominal pain', 'Pelvic pain', 'Pain during intercourse', 'Burning urination', 'Frequent urination', 'Urine leakage on coughing',
    'Something coming out per vaginum', 'Breast pain', 'Breast lump', 'Nipple discharge', 'Hot flushes', 'Unable to conceive', 'Excess facial hair',
    'Acne', 'Weight gain', 'Hair fall', 'Pregnancy confirmation', 'Nausea and vomiting in pregnancy', 'Bleeding per vaginum in pregnancy',
    'Reduced fetal movements', 'Leaking per vaginum', 'Labour pains', 'Swelling of feet', 'Routine antenatal check-up', 'Postnatal check-up',
    'Contraception advice', 'Follow-up review'],
  hopi: ['Cycles regular', 'Cycles irregular', 'Flow normal', 'Flow heavy with clots', 'Spontaneous conception', 'Conceived after treatment',
    'Fetal movements well perceived', 'No bleeding or leaking per vaginum', 'No pain abdomen', 'No headache, blurring of vision or epigastric pain',
    'Booked case', 'Unbooked case', 'Folic acid taken since conception', 'Iron and calcium started', 'Married since', 'Trying to conceive since',
    'No dysmenorrhoea', 'Dysmenorrhoea present'],
  dx: ['O80 Normal pregnancy, single spontaneous delivery', 'Z34.0 Supervision of normal first pregnancy', 'Z34.8 Supervision of other normal pregnancy',
    'Z32.1 Pregnancy confirmed', 'O21.0 Mild hyperemesis gravidarum', 'O20.0 Threatened abortion', 'O02.1 Missed abortion', 'O03.9 Spontaneous abortion',
    'O00.9 Ectopic pregnancy', 'O24.4 Gestational diabetes mellitus', 'O13 Gestational hypertension', 'O14.9 Pre-eclampsia',
    'O99.0 Anaemia complicating pregnancy', 'O99.2 Hypothyroidism in pregnancy', 'O36.5 Fetal growth restriction (IUGR)', 'O41.0 Oligohydramnios',
    'O40 Polyhydramnios', 'O44.1 Placenta praevia', 'O32.1 Breech presentation', 'O30.0 Twin pregnancy', 'O26.6 Cholestasis of pregnancy',
    'O34.2 Previous caesarean section', 'O26.2 Recurrent pregnancy loss', 'Z39.2 Routine postpartum follow-up',
    'E28.2 Polycystic ovarian syndrome (PCOS)', 'N80.9 Endometriosis', 'N80.0 Adenomyosis', 'D25.9 Uterine fibroid (leiomyoma)', 'N83.2 Ovarian cyst',
    'N84.0 Endometrial polyp', 'N84.1 Cervical polyp', 'N92.0 Heavy menstrual bleeding', 'N93.9 Abnormal uterine bleeding', 'N94.6 Dysmenorrhoea',
    'N91.2 Amenorrhoea', 'N91.4 Oligomenorrhoea', 'N95.1 Menopausal symptoms', 'N95.0 Post-menopausal bleeding', 'N76.0 Vaginitis',
    'B37.3 Vulvovaginal candidiasis', 'N76.0 Bacterial vaginosis', 'N73.9 Pelvic inflammatory disease', 'N72 Cervicitis', 'N86 Cervical erosion',
    'N75.0 Bartholin cyst', 'N81.2 Uterovaginal prolapse', 'N39.3 Stress urinary incontinence', 'N97.0 Female infertility (anovulation)',
    'N97.9 Primary infertility', 'N70.1 Hydrosalpinx', 'N64.4 Mastalgia', 'D24 Fibroadenoma of breast', 'Z30.0 Contraceptive counselling'],
  meds: [['Folic acid', ['5 mg'], 'Tab'], ['Ferrous ascorbate + Folic acid', [''], 'Tab'], ['Calcium carbonate + Vitamin D3', ['500 mg'], 'Tab'],
    ['Doxylamine + Pyridoxine', ['10/10 mg'], 'Tab'], ['Ondansetron', ['4 mg'], 'Tab'], ['Progesterone (natural micronised)', ['200 mg', '300 mg', '400 mg'], 'Cap'],
    ['Dydrogesterone', ['10 mg'], 'Tab'], ['Aspirin', ['75 mg', '150 mg'], 'Tab'], ['Labetalol', ['100 mg'], 'Tab'], ['Nifedipine', ['10 mg', '20 mg SR'], 'Tab'],
    ['Methyldopa', ['250 mg'], 'Tab'], ['Metformin', ['500 mg', '500 mg SR'], 'Tab'], ['Inositol + Folic acid', [''], 'Sachet'],
    ['Letrozole', ['2.5 mg', '5 mg'], 'Tab'], ['Clomiphene citrate', ['50 mg', '100 mg'], 'Tab'], ['Tranexamic acid', ['500 mg'], 'Tab'],
    ['Tranexamic acid + Mefenamic acid', ['500/250 mg'], 'Tab'], ['Mefenamic acid + Drotaverine', ['250/80 mg'], 'Tab'], ['Norethisterone', ['5 mg'], 'Tab'],
    ['Medroxyprogesterone', ['10 mg'], 'Tab'], ['Ethinyl estradiol + Drospirenone', ['0.03/3 mg'], 'Tab'], ['Ethinyl estradiol + Levonorgestrel', ['0.03/0.15 mg'], 'Tab'],
    ['Dienogest', ['2 mg'], 'Tab'], ['Cabergoline', ['0.5 mg'], 'Tab'], ['Fluconazole', ['150 mg'], 'Tab'], ['Clotrimazole', ['100 mg', '500 mg'], 'Vaginal tab'],
    ['Metronidazole', ['400 mg'], 'Tab'], ['Clindamycin + Clotrimazole', [''], 'Vaginal cream'], ['Secnidazole', ['1 g'], 'Sachet'],
    ['Doxycycline', ['100 mg'], 'Cap'], ['Nitrofurantoin', ['100 mg'], 'Cap'], ['Cefixime', ['200 mg'], 'Tab'], ['Levonorgestrel (emergency)', ['1.5 mg'], 'Tab'],
    ['Inj. Tetanus diphtheria (Td)', ['0.5 ml'], 'Inj'], ['Inj. Anti-D immunoglobulin', ['300 mcg'], 'Inj'], ['Inj. Iron sucrose', ['100 mg', '200 mg'], 'Inj'],
    ['Inj. Ferric carboxymaltose', ['500 mg', '1000 mg'], 'Inj'], ['Inj. HCG', ['5000 IU', '10000 IU'], 'Inj'], ['Lactulose', [''], 'Syp'], ['Pantoprazole', ['40 mg'], 'Tab']],
  ix: ['CBC', 'Blood group & Rh type', 'Urine routine & microscopy', 'Urine culture & sensitivity', 'Urine pregnancy test', 'Serum beta-hCG',
    'Fasting blood sugar', '75 g OGTT', 'HbA1c', 'TSH', 'HIV I & II', 'HBsAg', 'Anti-HCV', 'VDRL', 'Hb electrophoresis (HPLC)', 'Rubella IgG',
    'ICT (indirect Coombs test)', 'Serum ferritin', 'Vitamin D (25-OH)', 'Serum prolactin', 'AMH', 'FSH, LH, Estradiol (day 2)', 'Total testosterone',
    'DHEAS', 'Fasting insulin', 'CA-125', 'Pap smear', 'LBC + HPV DNA', 'High vaginal swab culture', 'Husband semen analysis',
    'USG early pregnancy (viability)', 'NT scan + double marker', 'Level II anomaly scan (TIFFA)', 'Growth scan + Doppler', 'Fetal echocardiography',
    'NIPT', 'Quadruple marker', 'NST', 'USG pelvis (TVS)', 'Follicular monitoring', 'HSG', 'Sonosalpingography', 'USG breast', 'Mammography', 'MRI pelvis'],
  adviceGroups: {
    'Antenatal': ['Daily fetal movement count – at least 10 in 12 hours', 'Report immediately if bleeding, leaking, pain or reduced fetal movements',
      'Rest in left lateral position', 'High protein diet', 'Iron-rich foods: green leafy vegetables, dates, jaggery, pomegranate', 'Frequent small meals',
      'Plenty of fluids – 2.5 to 3 litres a day', 'Avoid heavy weight lifting and long travel', 'Monitor BP at home – report if above 140/90',
      'Blood sugar monitoring as advised', 'Diabetic diet and walk after meals', 'Antenatal exercises and breathing', 'Breastfeeding counselling'],
    'Gynae': ['Maintain a menstrual calendar', 'Weight reduction – 5–10% improves PCOS', 'Lifestyle modification: diet, exercise, sleep, stress',
      'Perineal hygiene', 'Avoid douching', 'Partner treatment advised', 'Sitz bath twice a day', 'Kegel (pelvic floor) exercises',
      'Review after menses', 'Try for natural conception for 3–6 months', 'Fertile period explained', 'Contraception discussed'],
    'Procedure prep': ['Nil by mouth from midnight', 'Pre-anaesthetic check-up (PAC)', 'Admit on the scheduled date', 'Avoid pregnancy for 3 months']
  },
  procedures: ['Pap smear taken', 'IUCD (Cu-T) insertion', 'IUCD removal', 'Mirena (LNG-IUS) insertion', 'Implant insertion', 'Endometrial biopsy',
    'Colposcopy', 'Cervical polypectomy', 'Hysteroscopy', 'D&C', 'Suction evacuation', 'Medical termination of pregnancy', 'Laparoscopy',
    'Laparoscopic ovarian cystectomy', 'Myomectomy', 'Hysterectomy', 'Cervical cerclage', 'Caesarean section', 'Normal vaginal delivery',
    'Tubal ligation', 'Bartholin cyst marsupialisation', 'Follicular study'],
  fu: [7, 14, 28, 30, 45, 90]
},

surgery: {
  label: 'General Surgery', short: 'Surgery', desc: 'Local exam, wound, procedures',
  vitals: ['bp', 'pulse', 'temp', 'spo2', 'wt'],
  panels: ['gen', 'local', 'wound'],
  complaints: ['Swelling', 'Lump', 'Swelling in groin', 'Swelling at umbilicus', 'Pain abdomen', 'Pain in right lower abdomen', 'Pain in right upper abdomen',
    'Bleeding per rectum', 'Pain during passing stools', 'Something coming out of anus', 'Discharge near anus', 'Non-healing wound', 'Ulcer',
    'Abscess / boil', 'Ingrown toenail', 'Burns', 'Injury', 'Cut wound', 'Breast lump', 'Neck swelling', 'Scrotal swelling', 'Difficulty swallowing',
    'Vomiting', 'Jaundice', 'Blood in urine', 'Pain in flank', 'Varicose veins', 'Post-operative follow-up', 'Dressing', 'Suture removal'],
  hopi: ['Swelling increasing in size', 'Swelling static in size', 'Painless swelling', 'Painful swelling', 'Reducible on lying down', 'Increases on coughing / straining',
    'History of trauma', 'No history of trauma', 'Pus discharge present', 'No fever', 'Bowel habits normal', 'Constipation present',
    'Post-operative day', 'Wound healing well', 'Tolerating oral diet'],
  dx: ['K40.9 Inguinal hernia', 'K42.9 Umbilical hernia', 'K43.9 Ventral / incisional hernia', 'K35.8 Acute appendicitis', 'K80.2 Cholelithiasis (gallstones)',
    'K81.0 Acute cholecystitis', 'K64.9 Haemorrhoids', 'K60.2 Anal fissure', 'K60.3 Anal fistula', 'K61.0 Perianal abscess', 'L05.0 Pilonidal sinus',
    'L02.9 Abscess', 'L03.9 Cellulitis', 'L72.1 Sebaceous cyst', 'D17.9 Lipoma', 'L60.0 Ingrown toenail', 'N43.3 Hydrocele', 'I86.1 Varicocele',
    'I83.9 Varicose veins of lower limb', 'N20.0 Renal calculus', 'N20.1 Ureteric calculus', 'E04.9 Goitre', 'D24 Fibroadenoma breast',
    'N61 Breast abscess', 'E11.5 Diabetic foot', 'T14.1 Open wound', 'T30.0 Burns', 'K56.6 Intestinal obstruction', 'Z48.0 Dressing / suture care'],
  meds: [['Amoxicillin + Clavulanic acid', ['625 mg', '1 g'], 'Tab'], ['Cefuroxime', ['500 mg'], 'Tab'], ['Cefpodoxime', ['200 mg'], 'Tab'],
    ['Linezolid', ['600 mg'], 'Tab'], ['Metronidazole', ['400 mg'], 'Tab'], ['Aceclofenac + Paracetamol', ['100/325 mg'], 'Tab'],
    ['Tramadol + Paracetamol', ['37.5/325 mg'], 'Tab'], ['Diclofenac', ['50 mg'], 'Tab'], ['Serratiopeptidase', ['10 mg'], 'Tab'],
    ['Pantoprazole', ['40 mg'], 'Tab'], ['Lactulose', [''], 'Syp'], ['Isabgol husk', [''], 'Powder'], ['Lidocaine + Nifedipine', [''], 'Ointment'],
    ['Diosmin + Hesperidin', ['500 mg'], 'Tab'], ['Calcium dobesilate', ['500 mg'], 'Cap'], ['Mupirocin', ['2%'], 'Ointment'],
    ['Silver sulfadiazine', ['1%'], 'Cream'], ['Povidone-iodine', ['5%'], 'Ointment'], ['Ursodeoxycholic acid', ['300 mg'], 'Tab'],
    ['Tamsulosin', ['0.4 mg'], 'Cap'], ['Inj. Tetanus toxoid', ['0.5 ml'], 'Inj']],
  ix: ['CBC', 'Blood sugar – random', 'HbA1c', 'KFT', 'LFT', 'PT/INR', 'BT/CT', 'HIV I & II', 'HBsAg', 'Anti-HCV', 'Blood group & Rh type',
    'Urine routine', 'ECG', 'Chest X-ray PA view', 'USG whole abdomen', 'USG local part', 'USG inguinoscrotal', 'Doppler lower limb (venous)',
    'CECT abdomen', 'MRCP', 'X-ray KUB', 'FNAC', 'Pus culture & sensitivity', 'Biopsy / histopathology', 'Thyroid profile (T3, T4, TSH)'],
  adviceGroups: {
    'Wound care': ['Keep the wound clean and dry', 'Change dressing on alternate days', 'Do not wet the dressing', 'Come for suture removal on day 10',
      'Elevate the limb', 'Sitz bath with warm water 2–3 times a day'],
    'Diet & activity': ['High fibre diet', 'Plenty of fluids', 'Avoid constipation and straining', 'Avoid heavy weight lifting for 6 weeks',
      'Low fat diet', 'Walk as tolerated', 'Strict blood sugar control'],
    'Surgery': ['Surgery advised – explained with risks and benefits', 'Pre-anaesthetic check-up (PAC)', 'Nil by mouth from midnight',
      'Stop aspirin / blood thinners 5 days before surgery', 'Admit on the scheduled date', 'Come to emergency if fever, bleeding or severe pain']
  },
  procedures: ['Dressing', 'Incision & drainage', 'Suturing', 'Suture removal', 'Excision biopsy', 'Lipoma excision', 'Sebaceous cyst excision',
    'Wound debridement', 'Ingrown nail removal', 'Circumcision', 'Laparoscopic cholecystectomy', 'Laparoscopic appendicectomy', 'Hernioplasty (mesh repair)',
    'Haemorrhoidectomy', 'Stapler haemorrhoidopexy', 'Lateral internal sphincterotomy', 'Fistulectomy', 'Hydrocele surgery', 'Thyroidectomy', 'Varicose vein surgery'],
  fu: [3, 5, 7, 10, 14, 30]
},

medicine: {
  label: 'Internal Medicine', short: 'Medicine', desc: 'Full vitals, systemic exam, chronic care',
  vitals: ['bp', 'pulse', 'temp', 'spo2', 'rr', 'wt', 'ht', 'rbs'],
  panels: ['gen', 'sys'],
  complaints: ['Fever', 'Fever with chills', 'Cough', 'Breathlessness', 'Chest pain', 'Palpitations', 'Giddiness', 'Headache', 'Weakness', 'Fatigue',
    'Body ache', 'Joint pain', 'Abdominal pain', 'Vomiting', 'Loose motions', 'Acidity', 'Loss of appetite', 'Weight loss', 'Swelling of feet',
    'Excessive thirst', 'Frequent urination', 'Numbness in hands and feet', 'High BP', 'High blood sugar', 'Burning urination', 'Yellowish eyes',
    'Fainting', 'Routine diabetes review', 'Routine BP review', 'Follow-up review'],
  hopi: BASE.hopi,
  dx: ['I10 Essential hypertension', 'E11.9 Type 2 diabetes mellitus', 'E11.6 Type 2 diabetes with complications', 'E10.9 Type 1 diabetes mellitus',
    'E78.5 Dyslipidaemia', 'E03.9 Hypothyroidism', 'E05.9 Hyperthyroidism', 'I25.1 Coronary artery disease', 'I50.9 Heart failure', 'I48 Atrial fibrillation',
    'I63.9 Stroke (ischaemic)', 'N18.9 Chronic kidney disease', 'K76.0 Fatty liver', 'K74.6 Cirrhosis of liver', 'B18.1 Chronic hepatitis B',
    'D50.9 Iron deficiency anaemia', 'D51.9 Vitamin B12 deficiency anaemia', 'E55.9 Vitamin D deficiency', 'E66.9 Obesity', 'M10.9 Gout',
    'M06.9 Rheumatoid arthritis', 'A01.0 Typhoid fever', 'A90 Dengue fever', 'B54 Malaria', 'A15.0 Pulmonary tuberculosis', 'J18.9 Pneumonia',
    'A09 Acute gastroenteritis', 'N39.0 Urinary tract infection', 'K21.9 GERD', 'K58.9 Irritable bowel syndrome', 'G40.9 Epilepsy',
    'G62.9 Peripheral neuropathy', 'R50.9 Pyrexia of unknown origin', 'B34.9 Viral fever'],
  meds: [['Amlodipine', ['2.5 mg', '5 mg', '10 mg'], 'Tab'], ['Telmisartan', ['20 mg', '40 mg', '80 mg'], 'Tab'], ['Telmisartan + Amlodipine', ['40/5 mg'], 'Tab'],
    ['Telmisartan + Hydrochlorothiazide', ['40/12.5 mg'], 'Tab'], ['Losartan', ['25 mg', '50 mg'], 'Tab'], ['Metoprolol succinate', ['25 mg', '50 mg'], 'Tab'],
    ['Bisoprolol', ['2.5 mg', '5 mg'], 'Tab'], ['Cilnidipine', ['10 mg'], 'Tab'], ['Furosemide', ['40 mg'], 'Tab'], ['Spironolactone', ['25 mg'], 'Tab'],
    ['Metformin', ['500 mg', '850 mg', '1000 mg', '500 mg SR'], 'Tab'], ['Glimepiride', ['1 mg', '2 mg'], 'Tab'], ['Glimepiride + Metformin', ['1/500 mg', '2/500 mg'], 'Tab'],
    ['Sitagliptin', ['50 mg', '100 mg'], 'Tab'], ['Vildagliptin + Metformin', ['50/500 mg'], 'Tab'], ['Teneligliptin', ['20 mg'], 'Tab'],
    ['Dapagliflozin', ['10 mg'], 'Tab'], ['Empagliflozin', ['10 mg', '25 mg'], 'Tab'], ['Inj. Insulin glargine', ['100 IU/ml'], 'Inj'],
    ['Inj. Insulin (premix 30/70)', ['100 IU/ml'], 'Inj'], ['Atorvastatin', ['10 mg', '20 mg', '40 mg', '80 mg'], 'Tab'], ['Rosuvastatin', ['10 mg', '20 mg'], 'Tab'],
    ['Aspirin', ['75 mg'], 'Tab'], ['Clopidogrel', ['75 mg'], 'Tab'], ['Levothyroxine', ['25 mcg', '50 mcg', '75 mcg', '100 mcg'], 'Tab'],
    ['Carbimazole', ['5 mg', '10 mg'], 'Tab'], ['Pantoprazole', ['40 mg'], 'Tab'], ['Paracetamol', ['650 mg'], 'Tab'], ['Doxycycline', ['100 mg'], 'Cap'],
    ['Azithromycin', ['500 mg'], 'Tab'], ['Cefixime', ['200 mg'], 'Tab'], ['Febuxostat', ['40 mg'], 'Tab'], ['Pregabalin + Methylcobalamin', ['75 mg/750 mcg'], 'Cap'],
    ['Ferrous ascorbate + Folic acid', [''], 'Tab'], ['Cholecalciferol', ['60000 IU'], 'Cap'], ['Methylcobalamin', ['1500 mcg'], 'Tab']],
  ix: ['CBC', 'ESR', 'CRP', 'FBS', 'PPBS', 'HbA1c', 'Lipid profile', 'LFT', 'KFT', 'Serum electrolytes', 'Serum uric acid', 'Thyroid profile (T3, T4, TSH)',
    'Urine routine', 'Urine albumin-creatinine ratio', 'Vitamin D (25-OH)', 'Vitamin B12', 'Iron studies', 'ECG', '2D Echo', 'TMT',
    'Chest X-ray PA view', 'USG whole abdomen', 'Dengue NS1 + IgM', 'Malaria antigen', 'Widal', 'Blood culture', 'Fundus examination', 'Peripheral smear'],
  adviceGroups: {
    'Chronic care': ['Low salt diet (< 5 g/day)', 'Diabetic diet', 'Low fat diet', 'Daily brisk walk for 30–45 minutes', 'Weight reduction',
      'Monitor BP at home and keep a record', 'Check sugar at home (fasting and 2 hours after food)', 'Foot care for diabetes', 'Annual eye check-up',
      'Do not stop BP / sugar medicines on your own', 'Quit smoking', 'Avoid alcohol'],
    'Acute illness': ['Plenty of oral fluids', 'Adequate rest', 'Tepid sponging if fever', 'Light diet', 'Monitor urine output',
      'Come back if fever persists beyond 3 days', 'Go to emergency if breathless, drowsy or bleeding'],
    'Hypoglycaemia': ['Carry glucose / sugar always', 'If sweating, shaking or confusion – take 3 tsp sugar and check sugar']
  },
  procedures: ['Nebulisation', 'IV fluids', 'Injection given', 'ECG done', 'Capillary blood glucose'],
  fu: [3, 7, 14, 30, 90, 180]
},

ortho: {
  label: 'Orthopaedics', short: 'Ortho', desc: 'Joint exam, ROM, special tests, plaster',
  vitals: ['bp', 'pulse', 'wt', 'ht'],
  panels: ['msk', 'immob'],
  complaints: ['Knee pain', 'Back pain', 'Low back pain radiating to leg', 'Neck pain', 'Shoulder pain', 'Elbow pain', 'Wrist pain', 'Hip pain', 'Ankle pain',
    'Heel pain', 'Foot pain', 'Joint swelling', 'Joint stiffness', 'Morning stiffness', 'Difficulty walking', 'Difficulty climbing stairs',
    'Numbness / tingling in hands', 'Tingling in legs', 'Injury / fall', 'Twisting injury', 'Road traffic accident', 'Deformity', 'Clicking in joint',
    'Locking of knee', 'Plaster review', 'Post-operative follow-up', 'Follow-up review'],
  hopi: ['History of trauma', 'No history of trauma', 'Pain on walking', 'Pain at rest', 'Night pain', 'Pain radiating to leg', 'Pain radiating to arm',
    'Aggravated by bending forward', 'Morning stiffness < 30 minutes', 'Morning stiffness > 1 hour', 'Relieved by rest', 'Relieved by painkillers',
    'No bladder or bowel complaints', 'Unable to bear weight', 'Able to bear weight'],
  dx: ['M17.9 Osteoarthritis of knee', 'M16.9 Osteoarthritis of hip', 'M54.5 Low back pain', 'M51.1 Lumbar disc prolapse with radiculopathy',
    'M54.4 Lumbago with sciatica', 'M47.8 Spondylosis', 'M47.2 Cervical spondylosis', 'M54.2 Cervicalgia', 'M75.0 Frozen shoulder (adhesive capsulitis)',
    'M75.1 Rotator cuff syndrome', 'M77.1 Tennis elbow (lateral epicondylitis)', 'M65.4 De Quervain tenosynovitis', 'G56.0 Carpal tunnel syndrome',
    'M65.3 Trigger finger', 'M72.2 Plantar fasciitis', 'M76.6 Achilles tendinitis', 'M23.2 Meniscus tear', 'S83.5 ACL sprain / tear', 'S93.4 Ankle sprain',
    'M81.0 Osteoporosis', 'M06.9 Rheumatoid arthritis', 'M10.9 Gout', 'M79.7 Fibromyalgia', 'S52.5 Fracture distal radius', 'S82.2 Fracture shaft of tibia',
    'S72.0 Fracture neck of femur', 'S42.0 Fracture clavicle', 'S62.6 Fracture of finger', 'S92.3 Fracture metatarsal', 'T14.3 Sprain', 'M87.0 Avascular necrosis'],
  meds: [['Aceclofenac + Paracetamol', ['100/325 mg'], 'Tab'], ['Aceclofenac + Thiocolchicoside', ['100/4 mg'], 'Tab'], ['Etoricoxib', ['60 mg', '90 mg'], 'Tab'],
    ['Etoricoxib + Thiocolchicoside', ['60/4 mg'], 'Tab'], ['Diclofenac', ['50 mg', '75 mg SR'], 'Tab'], ['Naproxen', ['250 mg', '500 mg'], 'Tab'],
    ['Tramadol + Paracetamol', ['37.5/325 mg'], 'Tab'], ['Paracetamol', ['650 mg'], 'Tab'], ['Chlorzoxazone + Paracetamol', ['250/500 mg'], 'Tab'],
    ['Pregabalin', ['75 mg'], 'Cap'], ['Pregabalin + Methylcobalamin', ['75 mg/750 mcg'], 'Cap'], ['Gabapentin', ['300 mg'], 'Tab'],
    ['Calcium citrate + Vitamin D3', [''], 'Tab'], ['Cholecalciferol', ['60000 IU'], 'Cap'], ['Glucosamine + Chondroitin', [''], 'Tab'],
    ['Collagen peptide', ['10 g'], 'Sachet'], ['Alendronate', ['70 mg'], 'Tab'], ['Inj. Teriparatide', ['20 mcg'], 'Inj'], ['Pantoprazole', ['40 mg'], 'Tab'],
    ['Diclofenac gel', ['1%'], 'Gel'], ['Methyl salicylate + Menthol', [''], 'Ointment'], ['Inj. Methylprednisolone acetate', ['40 mg'], 'Inj']],
  ix: ['X-ray knee AP & lateral (standing)', 'X-ray lumbosacral spine AP & lateral', 'X-ray cervical spine AP & lateral', 'X-ray shoulder AP',
    'X-ray pelvis with both hips AP', 'X-ray wrist AP & lateral', 'X-ray ankle AP & lateral', 'X-ray foot', 'MRI knee', 'MRI lumbosacral spine',
    'MRI cervical spine', 'MRI shoulder', 'CT scan', 'Bone mineral density (DEXA)', 'CBC', 'ESR', 'CRP', 'RA factor', 'Anti-CCP', 'Serum uric acid',
    'Vitamin D (25-OH)', 'Vitamin B12', 'Serum calcium', 'HLA-B27', 'NCV study', 'USG local part'],
  adviceGroups: {
    'Activity': ['Rest the affected part', 'Avoid squatting and sitting cross-legged', 'Avoid Indian-style toilet', 'Avoid forward bending and lifting weights',
      'Use a firm mattress', 'Correct posture while sitting', 'Walk with support', 'Non-weight bearing', 'Partial weight bearing', 'Full weight bearing as tolerated'],
    'Exercise & physio': ['Quadriceps strengthening exercises', 'Back extension exercises', 'Neck isometric exercises', 'Pendulum exercises for shoulder',
      'Stretching exercises', 'Physiotherapy sessions advised', 'Hot fomentation', 'Cold compress (ice) 15 minutes, 3 times a day', 'Weight reduction'],
    'Plaster care': ['Keep the plaster dry', 'Keep the limb elevated', 'Move fingers / toes frequently',
      'Come immediately if swelling, numbness, blue fingers or severe pain', 'Do not put anything inside the plaster']
  },
  procedures: ['Closed reduction', 'Above-knee POP slab', 'Below-knee POP cast', 'Above-elbow POP slab', 'Below-elbow POP cast', 'Plaster removal',
    'Intra-articular steroid injection', 'Intra-articular hyaluronic acid injection', 'PRP injection', 'Local steroid injection', 'Joint aspiration',
    'Dressing', 'K-wire removal', 'ORIF', 'Total knee replacement', 'Arthroscopy'],
  fu: [7, 14, 21, 30, 42, 90]
},

ent: {
  label: 'ENT', short: 'ENT', desc: 'Ear, nose, throat exam, tuning fork',
  vitals: ['bp', 'pulse', 'temp', 'spo2'],
  panels: ['entexam'],
  complaints: ['Ear pain', 'Ear discharge', 'Decreased hearing', 'Ringing in ear (tinnitus)', 'Blocked ear', 'Itching in ear', 'Giddiness / vertigo',
    'Nasal blockage', 'Running nose', 'Sneezing', 'Nose bleed', 'Loss of smell', 'Facial pain / heaviness', 'Headache', 'Post-nasal drip', 'Snoring',
    'Sore throat', 'Pain on swallowing', 'Difficulty swallowing', 'Hoarseness of voice', 'Foreign body sensation in throat', 'Neck swelling',
    'Mouth ulcers', 'Foreign body in ear / nose', 'Follow-up review'],
  hopi: ['Unilateral', 'Bilateral', 'Right side', 'Left side', 'Discharge mucoid', 'Discharge mucopurulent', 'Discharge foul smelling', 'History of URI',
    'History of water entry in ear', 'Worse in the morning', 'Seasonal variation', 'Dust allergy', 'No vertigo', 'Vertigo on head movement'],
  dx: ['H60.9 Otitis externa', 'B36.9 Otomycosis', 'H61.2 Impacted ear wax', 'H66.9 Acute otitis media', 'H66.3 Chronic suppurative otitis media',
    'H65.9 Otitis media with effusion', 'H72.9 Tympanic membrane perforation', 'H90.5 Sensorineural hearing loss', 'H90.2 Conductive hearing loss',
    'H81.1 Benign paroxysmal positional vertigo (BPPV)', 'H93.1 Tinnitus', 'J30.4 Allergic rhinitis', 'J32.9 Chronic sinusitis', 'J01.9 Acute sinusitis',
    'J34.2 Deviated nasal septum', 'J34.3 Inferior turbinate hypertrophy', 'J33.9 Nasal polyps', 'R04.0 Epistaxis', 'J02.9 Acute pharyngitis',
    'J31.2 Chronic pharyngitis', 'J03.9 Acute tonsillitis', 'J35.0 Chronic tonsillitis', 'J35.2 Adenoid hypertrophy', 'J04.0 Acute laryngitis',
    'J38.2 Vocal nodules', 'K21.9 Laryngopharyngeal reflux', 'K12.0 Aphthous ulcers', 'G47.3 Obstructive sleep apnoea', 'T16 Foreign body in ear'],
  meds: [['Amoxicillin + Clavulanic acid', ['625 mg'], 'Tab'], ['Cefuroxime', ['500 mg'], 'Tab'], ['Azithromycin', ['500 mg'], 'Tab'],
    ['Levocetirizine + Montelukast', ['5/10 mg'], 'Tab'], ['Fexofenadine', ['120 mg', '180 mg'], 'Tab'], ['Bilastine', ['20 mg'], 'Tab'],
    ['Fluticasone furoate', ['27.5 mcg'], 'Nasal spray'], ['Mometasone', ['50 mcg'], 'Nasal spray'], ['Azelastine + Fluticasone', [''], 'Nasal spray'],
    ['Oxymetazoline', ['0.05%'], 'Nasal drops'], ['Saline', ['0.65%'], 'Nasal spray'], ['Ciprofloxacin + Dexamethasone', [''], 'Ear drops'],
    ['Ofloxacin', ['0.3%'], 'Ear drops'], ['Clotrimazole + Beclomethasone + Lidocaine', [''], 'Ear drops'], ['Paradichlorobenzene + Benzocaine', [''], 'Ear drops (wax)'],
    ['Soda bicarb glycerine', [''], 'Ear drops'], ['Betahistine', ['8 mg', '16 mg'], 'Tab'], ['Cinnarizine + Dimenhydrinate', ['20/40 mg'], 'Tab'],
    ['Prochlorperazine', ['5 mg'], 'Tab'], ['Prednisolone', ['10 mg', '20 mg'], 'Tab'], ['Pantoprazole + Domperidone', ['40/30 mg'], 'Cap'],
    ['Povidone-iodine gargle', ['2%'], 'Gargle'], ['Chlorhexidine mouthwash', ['0.2%'], 'Mouthwash'], ['Benzydamine', [''], 'Gargle'],
    ['Paracetamol', ['650 mg'], 'Tab'], ['Ginkgo biloba', ['40 mg'], 'Tab']],
  ix: ['Pure tone audiometry (PTA)', 'Impedance audiometry (tympanometry)', 'BERA', 'OAE', 'Diagnostic nasal endoscopy (DNE)', 'Video laryngoscopy',
    'CT PNS (paranasal sinuses)', 'X-ray PNS (Waters view)', 'X-ray soft tissue neck lateral', 'HRCT temporal bone', 'MRI brain with IAM',
    'Ear swab culture & sensitivity', 'Throat swab culture', 'Absolute eosinophil count', 'Serum IgE', 'CBC', 'Thyroid profile', 'Polysomnography'],
  adviceGroups: {
    'Ear': ['Keep ear dry – no water entry', 'Use cotton plug with Vaseline while bathing', 'Do not put oil or ear buds in the ear',
      'Avoid loud noise / headphones', 'Instil ear drops lying on the side for 5 minutes'],
    'Nose & sinus': ['Steam inhalation twice a day', 'Saline nasal wash', 'Avoid dust and cold exposure', 'Use nasal spray with correct technique – point away from septum',
      'Do not blow nose forcefully', 'Pinch nose and lean forward if bleeding'],
    'Throat & voice': ['Warm saline gargles 3–4 times a day', 'Voice rest', 'Avoid shouting and whispering', 'Avoid spicy food, tea and coffee late night',
      'Dinner 2–3 hours before sleep', 'Plenty of warm fluids'],
    'Vertigo': ['Vestibular rehabilitation (Cawthorne–Cooksey) exercises', 'Epley manoeuvre done / taught', 'Avoid sudden head movements']
  },
  procedures: ['Ear wax removal (suction)', 'Ear syringing', 'Aural toilet', 'Foreign body removal', 'Nasal packing', 'Cautery for epistaxis', 'Epley manoeuvre',
    'Diagnostic nasal endoscopy', 'Septoplasty', 'FESS', 'Tonsillectomy', 'Adenoidectomy', 'Myringoplasty', 'Tympanoplasty', 'Grommet insertion'],
  fu: [5, 7, 14, 30, 90]
},

ophtha: {
  label: 'Ophthalmology', short: 'Eye', desc: 'Vision, IOP, slit lamp, glasses Rx',
  vitals: ['bp', 'rbs'],
  panels: ['vision', 'eyeexam', 'glasses'],
  complaints: ['Diminished vision – distance', 'Diminished vision – near', 'Blurring of vision', 'Redness of eye', 'Watering of eye', 'Itching in eyes',
    'Eye pain', 'Burning sensation', 'Foreign body sensation', 'Discharge from eye', 'Swelling of eyelid', 'Headache with eye strain', 'Glare',
    'Floaters', 'Flashes of light', 'Double vision', 'Injury to eye', 'Spectacle check-up', 'Diabetic eye check-up', 'Post-operative follow-up'],
  hopi: ['Right eye', 'Left eye', 'Both eyes', 'Gradual, painless diminution of vision', 'Sudden diminution of vision', 'Using glasses since',
    'No history of trauma', 'Known diabetic', 'Known hypertensive', 'Screen time > 6 hours a day', 'No discharge'],
  dx: ['H52.1 Myopia', 'H52.0 Hypermetropia', 'H52.2 Astigmatism', 'H52.4 Presbyopia', 'H25.9 Senile cataract', 'H26.9 Cataract', 'Z96.1 Pseudophakia',
    'H40.1 Primary open-angle glaucoma', 'H40.2 Primary angle-closure glaucoma', 'H40.0 Glaucoma suspect', 'H10.9 Conjunctivitis', 'H10.1 Allergic conjunctivitis',
    'H04.1 Dry eye', 'H11.0 Pterygium', 'H11.3 Subconjunctival haemorrhage', 'H00.0 Stye (hordeolum)', 'H00.1 Chalazion', 'H01.0 Blepharitis',
    'H16.0 Corneal ulcer', 'T15.0 Corneal foreign body', 'H20.9 Iridocyclitis (anterior uveitis)', 'E11.3 Diabetic retinopathy', 'H35.0 Hypertensive retinopathy',
    'H35.3 Age-related macular degeneration', 'H33.0 Retinal detachment', 'H43.3 Vitreous floaters', 'H50.9 Squint (strabismus)', 'H53.0 Amblyopia',
    'H04.5 Nasolacrimal duct obstruction', 'H51.1 Convergence insufficiency', 'H53.1 Computer vision syndrome (asthenopia)'],
  meds: [['Carboxymethylcellulose', ['0.5%', '1%'], 'Eye drops'], ['Sodium hyaluronate', ['0.1%'], 'Eye drops'], ['Moxifloxacin', ['0.5%'], 'Eye drops'],
    ['Gatifloxacin', ['0.3%'], 'Eye drops'], ['Tobramycin', ['0.3%'], 'Eye drops'], ['Tobramycin + Dexamethasone', [''], 'Eye drops'],
    ['Moxifloxacin + Dexamethasone', [''], 'Eye drops'], ['Prednisolone acetate', ['1%'], 'Eye drops'], ['Loteprednol', ['0.5%'], 'Eye drops'],
    ['Fluorometholone', ['0.1%'], 'Eye drops'], ['Olopatadine', ['0.1%', '0.2%'], 'Eye drops'], ['Ketorolac', ['0.4%', '0.5%'], 'Eye drops'],
    ['Nepafenac', ['0.1%'], 'Eye drops'], ['Timolol', ['0.5%'], 'Eye drops'], ['Latanoprost', ['0.005%'], 'Eye drops'], ['Brimonidine', ['0.15%', '0.2%'], 'Eye drops'],
    ['Dorzolamide + Timolol', [''], 'Eye drops'], ['Bimatoprost', ['0.01%'], 'Eye drops'], ['Cyclopentolate', ['1%'], 'Eye drops'],
    ['Atropine', ['0.01%', '1%'], 'Eye drops'], ['Tropicamide + Phenylephrine', [''], 'Eye drops'], ['Natamycin', ['5%'], 'Eye drops'],
    ['Acyclovir', ['3%'], 'Eye ointment'], ['Chloramphenicol', ['1%'], 'Eye ointment'], ['Acetazolamide', ['250 mg'], 'Tab'],
    ['Omega-3 fatty acids', ['1000 mg'], 'Cap'], ['Antioxidant + Lutein', [''], 'Tab']],
  ix: ['Refraction under cycloplegia', 'Autorefraction', 'Keratometry', 'A-scan biometry / IOL power', 'Gonioscopy', 'Perimetry (visual field)',
    'OCT macula', 'OCT RNFL', 'Fundus photography', 'FFA', 'B-scan USG', 'Pachymetry', 'Schirmer test', 'Corneal topography', 'Syringing',
    'Orthoptic evaluation', 'Blood sugar – fasting & PP', 'HbA1c', 'Corneal scraping (KOH, Gram stain)'],
  adviceGroups: {
    'Eye care': ['Wear glasses regularly', 'Follow 20-20-20 rule for screens', 'Blink frequently while using screens', 'Avoid rubbing eyes',
      'Wash hands before putting drops', 'Keep 5 minutes gap between two eye drops', 'Warm compresses twice a day', 'Lid hygiene – clean lid margins with baby shampoo',
      'Use sunglasses outdoors', 'Do not share towels / kerchiefs'],
    'Post-operative': ['Use eye shield at night for 1 week', 'Avoid water in the eye for 2 weeks', 'No bending forward or lifting weights',
      'Instil drops as per schedule', 'Come immediately if pain, redness or drop in vision'],
    'Systemic': ['Strict blood sugar control', 'BP control', 'Annual dilated eye examination']
  },
  procedures: ['Foreign body removal', 'Epilation', 'Syringing', 'Chalazion incision & curettage', 'YAG capsulotomy', 'YAG peripheral iridotomy',
    'Retinal laser photocoagulation', 'Intravitreal injection', 'Phaco with IOL implantation', 'SICS with IOL', 'Pterygium excision with conjunctival autograft',
    'Dacryocystorhinostomy (DCR)', 'Punctal plugs'],
  fu: [3, 7, 14, 30, 90, 180, 365],
  labels: { proc: 'Procedures' }
},

psych: {
  label: 'Psychiatry', short: 'Psychiatry', desc: 'MSE, psych meds and therapies',
  vitals: ['bp', 'pulse', 'wt', 'ht'],
  panels: ['mse'],
  complaints: P.complaints || [],
  hopi: P.hopi || [],
  pastHistory: P.pastHistory, familyHistory: P.familyHistory, personalHistory: P.personalHistory,
  dx: P.diagnoses || [],
  meds: P.meds || [],
  ix: P.investigations || [],
  adviceGroups: P.adviceGroups || {},
  instructions: P.instructions,
  frequencies: P.frequencies,
  procedures: [],
  fu: [7, 14, 21, 30, 60, 90],
  brands: 'data/psych-brands.json',
  footer: 'In case of emergency, contact the nearest hospital or Tele-MANAS helpline 14416.'
},

derm: {
  label: 'Dermatology', short: 'Derm', desc: 'Lesion site, morphology, skin procedures',
  vitals: ['wt'],
  panels: ['skin'],
  complaints: ['Itching', 'Rash', 'Red patches', 'Scaly patches', 'Ring-like lesions', 'White patches', 'Dark patches', 'Pimples / acne', 'Acne scars',
    'Hair fall', 'Dandruff', 'Patchy hair loss', 'Excess facial hair', 'Nail changes', 'Warts', 'Skin tags', 'Blisters', 'Hives', 'Dry skin',
    'Pigmentation on face', 'Dark circles', 'Burning sensation in skin', 'Genital lesions', 'Mouth ulcers', 'Sun burn', 'Moles', 'Follow-up review'],
  hopi: ['Itching worse at night', 'Family members also affected', 'Spreading', 'Recurrent', 'Seasonal', 'Used steroid creams', 'Applied home remedies',
    'Aggravated by sun exposure', 'Aggravated by sweating', 'No systemic complaints', 'Premenstrual flare', 'Uses cosmetics'],
  dx: ['B35.4 Tinea corporis', 'B35.6 Tinea cruris', 'B35.0 Tinea capitis', 'B35.1 Onychomycosis', 'B36.0 Pityriasis versicolor', 'B86 Scabies',
    'L70.0 Acne vulgaris', 'L71.9 Rosacea', 'L20.9 Atopic dermatitis', 'L30.9 Eczema / dermatitis', 'L23.9 Allergic contact dermatitis', 'L21.9 Seborrhoeic dermatitis',
    'L40.0 Psoriasis vulgaris', 'L43.9 Lichen planus', 'L50.9 Urticaria', 'L80 Vitiligo', 'L81.1 Melasma', 'L81.0 Post-inflammatory hyperpigmentation',
    'L63.9 Alopecia areata', 'L64.9 Androgenetic alopecia', 'L65.0 Telogen effluvium', 'B07 Viral warts', 'B08.1 Molluscum contagiosum', 'B02.9 Herpes zoster',
    'B00.1 Herpes labialis', 'L01.0 Impetigo', 'L02.9 Furuncle', 'L73.2 Hidradenitis suppurativa', 'L91.8 Skin tags (acrochordon)', 'L68.0 Hirsutism',
    'L42 Pityriasis rosea', 'L85.3 Xerosis', 'L57.0 Actinic keratosis', 'A30.9 Leprosy (Hansen disease)', 'L10.9 Pemphigus', 'L12.0 Bullous pemphigoid'],
  meds: [['Itraconazole', ['100 mg', '200 mg'], 'Cap'], ['Terbinafine', ['250 mg'], 'Tab'], ['Fluconazole', ['150 mg'], 'Tab'], ['Griseofulvin', ['500 mg'], 'Tab'],
    ['Luliconazole', ['1%'], 'Cream'], ['Sertaconazole', ['2%'], 'Cream'], ['Amorolfine', ['0.25%'], 'Cream'], ['Ketoconazole', ['2%'], 'Shampoo'],
    ['Permethrin', ['5%'], 'Cream'], ['Ivermectin', ['12 mg'], 'Tab'], ['Levocetirizine', ['5 mg'], 'Tab'], ['Bilastine', ['20 mg'], 'Tab'],
    ['Fexofenadine', ['180 mg'], 'Tab'], ['Hydroxyzine', ['10 mg', '25 mg'], 'Tab'], ['Doxycycline', ['100 mg'], 'Cap'], ['Azithromycin', ['500 mg'], 'Tab'],
    ['Isotretinoin', ['10 mg', '20 mg'], 'Cap'], ['Adapalene', ['0.1%'], 'Gel'], ['Adapalene + Benzoyl peroxide', ['0.1%/2.5%'], 'Gel'],
    ['Clindamycin', ['1%'], 'Gel'], ['Azelaic acid', ['20%'], 'Cream'], ['Tretinoin', ['0.025%', '0.05%'], 'Cream'], ['Mometasone', ['0.1%'], 'Cream'],
    ['Clobetasol propionate', ['0.05%'], 'Cream'], ['Fluticasone', ['0.05%'], 'Cream'], ['Hydrocortisone', ['1%'], 'Cream'], ['Tacrolimus', ['0.03%', '0.1%'], 'Ointment'],
    ['Calcipotriol', ['0.005%'], 'Ointment'], ['Fusidic acid', ['2%'], 'Cream'], ['Mupirocin', ['2%'], 'Ointment'], ['Minoxidil', ['2%', '5%'], 'Solution'],
    ['Biotin', ['10 mg'], 'Tab'], ['Hydroquinone + Tretinoin + Mometasone', [''], 'Cream'], ['Sunscreen SPF 50', [''], 'Gel'],
    ['Moisturiser (ceramide)', [''], 'Lotion'], ['Calamine', [''], 'Lotion'], ['Acyclovir', ['400 mg', '800 mg'], 'Tab'], ['Valacyclovir', ['500 mg', '1 g'], 'Tab'],
    ['Methotrexate', ['7.5 mg', '10 mg'], 'Tab'], ['Folic acid', ['5 mg'], 'Tab'], ['Prednisolone', ['10 mg', '20 mg'], 'Tab']],
  ix: ['KOH mount', "Wood's lamp examination", 'Dermoscopy', 'Skin biopsy', 'Patch test', 'Gram stain', 'Tzanck smear', 'Slit skin smear', 'Fungal culture',
    'CBC', 'LFT', 'Lipid profile', 'Fasting blood sugar', 'Thyroid profile', 'Serum ferritin', 'Vitamin D (25-OH)', 'Vitamin B12', 'Serum IgE',
    'ANA', 'Hormonal profile (testosterone, DHEAS, LH/FSH)', 'VDRL', 'HIV I & II', 'Urine pregnancy test (before isotretinoin)'],
  adviceGroups: {
    'Skin care': ['Apply moisturiser twice a day', 'Apply sunscreen every 3 hours when outdoors', 'Use a mild, soap-free cleanser', 'Avoid hot water baths',
      'Do not apply steroid creams without advice', 'Do not squeeze or pick pimples', 'Apply medicine only on lesions, thin layer'],
    'Fungal infection': ['Keep skin folds dry', 'Wear loose cotton clothes', 'Wash and iron clothes and towels daily', 'Do not share towels and clothes',
      'Continue treatment 2 weeks after lesions clear', 'Treat all family members if affected'],
    'Scabies': ['Apply cream from neck down at night, wash after 8–12 hours', 'Treat all family members at the same time', 'Wash bedding and clothes in hot water'],
    'Hair': ['Mild shampoo on alternate days', 'Protein-rich diet', 'Avoid hair dryers and chemical treatments']
  },
  procedures: ['Chemical peel', 'Cryotherapy', 'Radiofrequency cautery', 'Electrocautery', 'Intralesional steroid injection', 'Comedone extraction',
    'Microneedling', 'PRP for hair', 'Laser hair reduction', 'Q-switched laser', 'Skin biopsy', 'Mole / skin tag removal', 'Wart removal'],
  fu: [7, 14, 21, 30, 60]
},

resp: {
  label: 'Respiratory Medicine', short: 'Chest', desc: 'SpO₂, PEFR, chest exam, inhalers',
  vitals: ['bp', 'pulse', 'temp', 'spo2', 'rr', 'pefr', 'wt'],
  panels: ['chest'],
  complaints: ['Cough', 'Dry cough', 'Cough with sputum', 'Blood in sputum', 'Breathlessness', 'Breathlessness on exertion', 'Wheezing', 'Chest tightness',
    'Chest pain', 'Fever', 'Night sweats', 'Weight loss', 'Snoring', 'Daytime sleepiness', 'Sneezing', 'Running nose', 'Recurrent chest infections',
    'Post-covid breathlessness', 'Inhaler review', 'Follow-up review'],
  hopi: ['Worse at night', 'Worse in early morning', 'Seasonal variation', 'Triggered by dust / smoke', 'Triggered by cold air', 'Sputum mucoid',
    'Sputum purulent', 'Exposure to biomass fuel', 'Smoker', 'Ex-smoker', 'History of TB – treated', 'Contact with TB patient',
    'Using inhaler regularly', 'Inhaler use irregular', 'Night awakenings due to symptoms'],
  dx: ['J45.9 Bronchial asthma', 'J45.0 Allergic asthma', 'J44.9 COPD', 'J44.1 Acute exacerbation of COPD', 'J20.9 Acute bronchitis', 'J18.9 Community-acquired pneumonia',
    'A15.0 Pulmonary tuberculosis', 'B90.9 Post-tubercular sequelae', 'J47 Bronchiectasis', 'J84.1 Interstitial lung disease', 'J90 Pleural effusion',
    'J93.9 Pneumothorax', 'G47.3 Obstructive sleep apnoea', 'J30.4 Allergic rhinitis', 'R05 Chronic cough', 'J98.4 Lung nodule', 'C34.9 Lung cancer',
    'J96.1 Chronic respiratory failure', 'U09.9 Post-COVID-19 condition', 'D86.0 Pulmonary sarcoidosis', 'J67.9 Hypersensitivity pneumonitis', 'I27.0 Pulmonary hypertension'],
  meds: [['Budesonide + Formoterol', ['200/6 mcg', '400/6 mcg'], 'Rotacap'], ['Budesonide + Formoterol', ['200/6 mcg'], 'MDI'],
    ['Fluticasone + Salmeterol', ['250/50 mcg'], 'Rotacap'], ['Tiotropium', ['9 mcg', '18 mcg'], 'Rotacap'], ['Glycopyrronium + Formoterol', [''], 'MDI'],
    ['Fluticasone + Vilanterol', [''], 'Inhaler'], ['Salbutamol', ['100 mcg'], 'MDI'], ['Levosalbutamol + Ipratropium', [''], 'Respule'],
    ['Budesonide', ['0.5 mg'], 'Respule'], ['Formoterol', ['20 mcg'], 'Respule'], ['Montelukast', ['10 mg'], 'Tab'], ['Montelukast + Levocetirizine', ['10/5 mg'], 'Tab'],
    ['Doxofylline', ['400 mg'], 'Tab'], ['Theophylline', ['300 mg SR'], 'Tab'], ['Acebrophylline', ['100 mg'], 'Cap'], ['Roflumilast', ['500 mcg'], 'Tab'],
    ['N-acetylcysteine', ['600 mg'], 'Tab'], ['Prednisolone', ['10 mg', '20 mg', '40 mg'], 'Tab'], ['Amoxicillin + Clavulanic acid', ['625 mg'], 'Tab'],
    ['Azithromycin', ['500 mg'], 'Tab'], ['Levofloxacin', ['750 mg'], 'Tab'], ['Pirfenidone', ['200 mg'], 'Tab'], ['Nintedanib', ['150 mg'], 'Cap'],
    ['Isoniazid + Rifampicin + Pyrazinamide + Ethambutol (FDC)', [''], 'Tab'], ['Isoniazid + Rifampicin (FDC)', [''], 'Tab'], ['Pyridoxine', ['10 mg'], 'Tab'],
    ['Spacer device', [''], 'Device'], ['Nicotine gum', ['2 mg', '4 mg'], 'Gum']],
  ix: ['Spirometry / PFT with bronchodilator reversibility', 'DLCO', 'Chest X-ray PA view', 'HRCT chest', 'CECT chest', 'Sputum AFB (2 samples)',
    'CBNAAT / GeneXpert', 'Sputum culture & sensitivity', 'Sputum for fungal stain', 'ABG', '6-minute walk test', 'Polysomnography (sleep study)',
    'Bronchoscopy', 'Pleural fluid analysis', 'CBC', 'Absolute eosinophil count', 'Serum IgE', 'ESR', 'CRP', 'D-dimer', '2D Echo', 'Alpha-1 antitrypsin', 'ANA'],
  adviceGroups: {
    'Inhaler use': ['Inhaler technique demonstrated', 'Use spacer with MDI', 'Rinse mouth after steroid inhaler', 'Carry reliever inhaler always',
      'Do not stop controller inhaler when well', 'Keep an asthma action plan'],
    'Lungs': ['Quit smoking – counselling given', 'Avoid dust, smoke and biomass fuel', 'Breathing exercises / pulmonary rehabilitation', 'Incentive spirometry',
      'Steam inhalation', 'Annual influenza vaccine', 'Pneumococcal vaccine', 'Sleep on the side, weight reduction for OSA'],
    'TB': ['Take ATT daily without missing doses', 'Cover mouth while coughing', 'Screen household contacts', 'Report yellow eyes, vomiting or rash immediately', 'Ni-kshay registration done']
  },
  procedures: ['Nebulisation', 'Spirometry', 'Pleural tap (thoracentesis)', 'ICD insertion', 'Bronchoscopy', 'CPAP titration'],
  fu: [7, 14, 30, 60, 90]
},

dental: {
  label: 'Dentistry', short: 'Dental', desc: 'Tooth chart, oral exam, treatment plan',
  vitals: ['bp', 'pulse', 'rbs'],
  panels: ['teeth', 'oral'],
  complaints: ['Toothache', 'Sensitivity to cold / hot', 'Bleeding gums', 'Swollen gums', 'Bad breath', 'Food lodgement', 'Decayed tooth', 'Broken tooth',
    'Loose tooth', 'Missing teeth', 'Swelling on face', 'Mouth ulcers', 'Pain in wisdom tooth', 'Difficulty opening mouth', 'Jaw pain / clicking',
    'Irregular teeth', 'Stains on teeth', 'Denture problem', 'Routine dental check-up', 'Scaling', 'Follow-up review'],
  hopi: ['Pain on chewing', 'Pain at night', 'Spontaneous pain', 'Pain relieved by painkillers', 'Sensitivity to cold', 'Sensitivity to sweets',
    'Swelling present', 'History of trauma', 'Brushes once daily', 'Brushes twice daily', 'Uses tobacco / gutkha', 'Previous RCT done'],
  dx: ['K02.1 Dental caries (dentine)', 'K02.0 Dental caries (enamel)', 'K04.0 Pulpitis', 'K04.1 Necrosis of pulp', 'K04.7 Periapical abscess',
    'K04.5 Chronic apical periodontitis', 'K05.1 Chronic gingivitis', 'K05.0 Acute gingivitis', 'K05.3 Chronic periodontitis', 'K03.6 Deposits (calculus) on teeth',
    'K03.1 Abrasion of teeth', 'K03.0 Attrition of teeth', 'K03.2 Erosion of teeth', 'K01.1 Impacted tooth', 'K05.2 Pericoronitis', 'S02.5 Fractured tooth',
    'K08.1 Loss of teeth', 'K07.3 Malocclusion / malaligned teeth', 'K12.0 Recurrent aphthous ulcers', 'K13.2 Leukoplakia', 'K13.5 Oral submucous fibrosis',
    'K07.6 Temporomandibular joint disorder', 'K10.3 Dry socket (alveolar osteitis)', 'K06.0 Gingival recession', 'K00.6 Retained deciduous tooth'],
  meds: [['Amoxicillin', ['500 mg'], 'Cap'], ['Amoxicillin + Clavulanic acid', ['625 mg'], 'Tab'], ['Metronidazole', ['400 mg'], 'Tab'],
    ['Clindamycin', ['300 mg'], 'Cap'], ['Azithromycin', ['500 mg'], 'Tab'], ['Ibuprofen', ['400 mg'], 'Tab'], ['Ibuprofen + Paracetamol', ['400/325 mg'], 'Tab'],
    ['Ketorolac', ['10 mg'], 'Tab'], ['Aceclofenac + Paracetamol', ['100/325 mg'], 'Tab'], ['Aceclofenac + Paracetamol + Serratiopeptidase', [''], 'Tab'],
    ['Paracetamol', ['650 mg'], 'Tab'], ['Pantoprazole', ['40 mg'], 'Tab'], ['Chlorhexidine', ['0.2%'], 'Mouthwash'], ['Povidone-iodine', ['2%'], 'Gargle'],
    ['Potassium nitrate + Sodium fluoride', [''], 'Toothpaste'], ['Choline salicylate + Lignocaine', [''], 'Gel'], ['Triamcinolone acetonide', ['0.1%'], 'Oral paste'],
    ['Benzocaine', ['20%'], 'Gel'], ['Multivitamin + Antioxidant', [''], 'Cap']],
  ix: ['IOPA X-ray', 'OPG (orthopantomogram)', 'Bitewing X-ray', 'CBCT', 'Lateral cephalogram', 'Pulp vitality test', 'CBC', 'BT/CT', 'Blood sugar – random', 'HbA1c', 'Biopsy'],
  adviceGroups: {
    'Oral hygiene': ['Brush twice daily with soft brush – modified Bass technique', 'Use fluoride toothpaste', 'Floss daily', 'Rinse after every meal',
      'Use desensitising toothpaste', 'Quit tobacco / gutkha', 'Dental check-up every 6 months'],
    'After extraction': ['Bite on the gauze pack for 45 minutes', 'Do not spit or rinse for 24 hours', 'Cold and soft diet for 24 hours', 'Ice pack on the cheek for the first day',
      'No smoking or straw use for 48 hours', 'Warm saline rinses from the next day'],
    'After RCT / filling': ['Avoid chewing on the treated side till crown is placed', 'Do not eat for 1 hour after filling', 'Crown advised after RCT']
  },
  procedures: ['Scaling & polishing', 'Composite restoration', 'GIC restoration', 'Root canal treatment (RCT)', 'Pulpotomy', 'Extraction', 'Surgical extraction',
    'Impaction surgery', 'Crown (PFM)', 'Crown (zirconia)', 'Bridge', 'Complete denture', 'Removable partial denture', 'Implant', 'Fluoride application',
    'Pit & fissure sealant', 'Curettage', 'Flap surgery', 'Incision & drainage', 'Teeth whitening', 'Orthodontic treatment (braces / aligners)'],
  fu: [3, 7, 14, 30, 180],
  labels: { proc: 'Treatment plan' }
}
};

/* ---------------- examination panels ---------------- */
const VA = ['6/6', '6/9', '6/12', '6/18', '6/24', '6/36', '6/60', '5/60', '3/60', '1/60', 'CF', 'HM', 'PL+', 'NPL'];
const NV = ['N6', 'N8', 'N10', 'N12', 'N18', 'N24', 'N36'];
Object.assign(PANELS, {
  menstrual: { title: 'Menstrual history', kind: 'history', fields: [
    { id: 'lmp', label: 'LMP', type: 'date', loinc: ['8665-2', 'Last menstrual period start date'], calc: 'lmp' },
    { id: 'preg', label: 'Status', type: 'one', opts: ['Pregnant', 'Not pregnant', 'Post-menopausal'] },
    { id: 'cycle', label: 'Cycles', type: 'one', opts: ['Regular', 'Irregular'] },
    { id: 'len', label: 'Cycle', type: 'text', ph: 'e.g. 3–5 / 28–30 days', opts: ['3–5 / 28–30 days', '5–7 / 30–35 days', '2–3 / 45–60 days'] },
    { id: 'flow', label: 'Flow', type: 'one', opts: ['Normal', 'Scanty', 'Heavy', 'Heavy with clots'] },
    { id: 'dysm', label: 'Dysmenorrhoea', type: 'one', opts: ['None', 'Mild', 'Moderate', 'Severe'] },
    { id: 'menarche', label: 'Menarche (age)', type: 'num', unit: 'yrs' }
  ] },
  obstetric: { title: 'Obstetric history', kind: 'history', fields: [
    { id: 'g', label: 'G', type: 'num', loinc: ['11996-6', '[#] Pregnancies'], ucum: '1', unit: '', small: true },
    { id: 'p', label: 'P', type: 'num', loinc: ['11977-6', '[#] Parity'], ucum: '1', unit: '', small: true },
    { id: 'a', label: 'A', type: 'num', loinc: ['11612-9', '[#] Abortions'], ucum: '1', unit: '', small: true },
    { id: 'l', label: 'L', type: 'num', loinc: ['11638-4', '[#] Births.still living'], ucum: '1', unit: '', small: true },
    { id: 'prev', label: 'Previous', type: 'chips', opts: ['NVD', 'LSCS', 'Assisted delivery', 'Delivery', 'Abortion', 'Abortion – spontaneous', 'MTP', 'Ectopic', 'Stillbirth', 'Preterm birth'] },
    { id: 'notes', label: 'Details', type: 'text', ph: 'e.g. G2P1L1 – LSCS 2022 for fetal distress' }
  ] },
  anc: { title: 'Antenatal examination', fields: [
    { id: 'edd_usg', label: 'EDD by USG', type: 'date' },
    { id: 'fh', label: 'Fundal height', type: 'num', unit: 'cm', loinc: ['11881-0', 'Uterus Fundal height Tape measure'], ucum: 'cm' },
    { id: 'fhr', label: 'FHR', type: 'num', unit: '/min', loinc: ['55283-6', 'Fetal Heart rate'], ucum: '/min' },
    { id: 'pa', label: 'P/A', type: 'text', opts: ['Uterus corresponds to gestational age', 'Relaxed', 'Contractions present', 'Scar tenderness absent'] },
    { id: 'pres', label: 'Presentation', type: 'one', opts: ['Cephalic', 'Breech', 'Transverse', 'Not palpable'] },
    { id: 'fm', label: 'Fetal movements', type: 'one', opts: ['Present', 'Reduced', 'Absent'] },
    { id: 'oed', label: 'Oedema', type: 'one', opts: ['Nil', 'Pedal +', 'Pedal ++', 'Generalised'] },
    { id: 'urine', label: 'Urine alb / sugar', type: 'text', opts: ['Nil / Nil', 'Trace / Nil', '+ / Nil'] }
  ] },
  gynexam: { title: 'Gynae examination', fields: [
    { id: 'breast', label: 'Breast', type: 'text', opts: ['Normal', 'Lump', 'Tenderness', 'Nipple discharge'] },
    { id: 'pa', label: 'P/A', type: 'text', opts: ['Soft, non-tender', 'Mass palpable', 'Tenderness in lower abdomen', 'Scar healthy'] },
    { id: 'ps', label: 'P/S', type: 'chips', opts: ['Cervix healthy', 'Cervical erosion', 'Cervical polyp', 'White discharge', 'Curdy discharge', 'Frothy discharge',
      'Bleeding through os', 'Vagina healthy', 'Prolapse'] },
    { id: 'pv', label: 'P/V', type: 'chips', opts: ['Uterus AV, normal size', 'Uterus RV, normal size', 'Uterus bulky', 'Uterus enlarged', 'Fornices free',
      'Forniceal tenderness', 'Cervical motion tenderness', 'Adnexal mass', 'Not done'] }
  ] },
  local: { title: 'Local examination', fields: [
    { id: 'site', label: 'Site', type: 'text', ph: 'e.g. Right inguinal region' },
    { id: 'size', label: 'Size', type: 'text', ph: 'e.g. 3 × 2 cm' },
    { id: 'insp', label: 'Inspection', type: 'chips', opts: ['Swelling', 'Ulcer', 'Redness', 'Discharge', 'Scar', 'Sinus', 'Visible peristalsis', 'Skin normal'] },
    { id: 'palp', label: 'Palpation', type: 'chips', opts: ['Tender', 'Non-tender', 'Soft', 'Firm', 'Hard', 'Cystic', 'Fluctuant', 'Warm', 'Mobile', 'Fixed',
      'Cough impulse +', 'Cough impulse −', 'Reducible', 'Irreducible', 'Transillumination +'] },
    { id: 'pr', label: 'P/R', type: 'text', opts: ['Not done', 'Normal', 'Haemorrhoids at 3, 7, 11 o\'clock', 'Fissure at 6 o\'clock', 'External opening of fistula'] },
    { id: 'lymph', label: 'Lymph nodes', type: 'text', opts: ['Not palpable', 'Palpable, tender', 'Palpable, non-tender'] }
  ] },
  wound: { title: 'Wound', fields: [
    { id: 'st', label: 'Status', type: 'chips', opts: ['Clean', 'Healthy', 'Healthy granulation', 'Slough', 'Pus discharge', 'Serous discharge', 'Gaping',
      'Sutures intact', 'Sutures removed', 'Healed'] },
    { id: 'pod', label: 'Post-op day', type: 'num', unit: 'day' }
  ] },
  msk: { title: 'Musculoskeletal examination', fields: [
    { id: 'side', label: 'Side', type: 'one', opts: ['Right', 'Left', 'Bilateral'] },
    { id: 'region', label: 'Region', type: 'chips', opts: ['Knee', 'Hip', 'Shoulder', 'Elbow', 'Wrist', 'Hand', 'Ankle', 'Foot', 'Cervical spine', 'Lumbar spine', 'Thoracic spine'] },
    { id: 'f', label: 'Findings', type: 'chips', opts: ['Swelling', 'Tenderness', 'Joint line tenderness', 'Warmth', 'Effusion', 'Crepitus', 'Deformity', 'Muscle wasting',
      'Spasm', 'Restricted movements', 'Full range of movement', 'Painful movements', 'Instability', 'Distal neurovascular intact'] },
    { id: 'rom', label: 'ROM', type: 'text', ph: 'e.g. Knee flexion 0–110°' },
    { id: 'tests', label: 'Special tests', type: 'chips', opts: ['SLR positive', 'SLR negative', 'McMurray +', 'Lachman +', 'Anterior drawer +', 'Patellar tap +',
      'Phalen +', 'Tinel +', 'Finkelstein +', 'Neer impingement +', 'Empty can +', 'FABER +', 'Spurling +'] },
    { id: 'neuro', label: 'Neuro', type: 'text', opts: ['Power 5/5, sensations intact, reflexes normal', 'EHL weakness', 'Sensory loss in L5 dermatome', 'Ankle jerk absent'] },
    { id: 'xray', label: 'Imaging', type: 'text', ph: 'X-ray / MRI findings' }
  ] },
  immob: { title: 'Immobilisation & support', fields: [
    { id: 'imm', label: 'Applied / advised', type: 'chips', opts: ['Crepe bandage', 'Arm sling', 'Cervical collar', 'LS belt', 'Knee brace', 'Knee cap', 'Wrist splint',
      'Thumb spica', 'Ankle binder', 'Walker', 'Crutches', 'Walking stick', 'POP slab', 'POP cast', 'Silicone heel cushion'] }
  ] },
  entexam: { title: 'ENT examination', fields: [
    { id: 'ear', label: 'Ear', type: 'lr', multi: true, opts: ['Normal', 'TM intact', 'TM dull', 'TM retracted', 'TM bulging', 'Central perforation', 'Marginal perforation',
      'Wax', 'Discharge', 'Fungal debris', 'Canal oedema'] },
    { id: 'rinne', label: 'Rinne', type: 'lr', opts: ['Positive', 'Negative'] },
    { id: 'weber', label: 'Weber', type: 'one', opts: ['Central', 'Lateralised to right', 'Lateralised to left'] },
    { id: 'nose', label: 'Nose', type: 'chips', opts: ['Normal', 'DNS to right', 'DNS to left', 'Inferior turbinate hypertrophy', 'Pale, boggy mucosa', 'Congested mucosa',
      'Mucopurulent discharge', 'Polyps', 'Little\'s area prominent vessels'] },
    { id: 'throat', label: 'Oral cavity & throat', type: 'chips', opts: ['Normal', 'Pharynx congested', 'Granular pharyngitis', 'Post-nasal drip', 'Tonsils grade I',
      'Tonsils grade II', 'Tonsils grade III', 'Tonsils grade IV', 'Tonsils congested', 'Ulcer'] },
    { id: 'larynx', label: 'Larynx (IDL / VL)', type: 'text', opts: ['Normal, both cords mobile', 'Vocal nodules', 'Cord congestion', 'Not done'] },
    { id: 'neck', label: 'Neck', type: 'text', opts: ['No lymphadenopathy', 'Thyroid normal', 'Palpable lymph nodes'] }
  ] },
  vision: { title: 'Vision & IOP', fields: [
    { id: 'va', label: 'VA unaided', type: 'lr', opts: VA },
    { id: 'vag', label: 'VA with glasses / PH', type: 'lr', opts: VA },
    { id: 'nv', label: 'Near vision', type: 'lr', opts: NV },
    { id: 'iop', label: 'IOP (mmHg)', type: 'lr', num: true, opts: [] }
  ] },
  eyeexam: { title: 'Eye examination', fields: [
    { id: 'lids', label: 'Lids & adnexa', type: 'lr', multi: true, opts: ['Normal', 'Oedema', 'Stye', 'Chalazion', 'Blepharitis', 'Ptosis', 'Trichiasis'] },
    { id: 'conj', label: 'Conjunctiva', type: 'lr', multi: true, opts: ['Normal', 'Congested', 'Papillae', 'Follicles', 'Discharge', 'Pterygium', 'Pinguecula', 'SCH'] },
    { id: 'cornea', label: 'Cornea', type: 'lr', multi: true, opts: ['Clear', 'Oedema', 'Opacity', 'Ulcer', 'Foreign body', 'Keratic precipitates', 'Punctate staining'] },
    { id: 'ac', label: 'Anterior chamber', type: 'lr', multi: true, opts: ['Normal depth', 'Shallow', 'Cells +', 'Flare +', 'Hypopyon'] },
    { id: 'pupil', label: 'Pupil', type: 'lr', multi: true, opts: ['RRR', 'Sluggish', 'Dilated', 'RAPD +', 'Irregular'] },
    { id: 'lens', label: 'Lens', type: 'lr', multi: true, opts: ['Clear', 'Immature cataract', 'Mature cataract', 'NS grade 1', 'NS grade 2', 'NS grade 3', 'PSC',
      'Cortical cataract', 'Pseudophakia (PCIOL)', 'Aphakia'] },
    { id: 'fundus', label: 'Fundus', type: 'lr', multi: true, opts: ['Normal', 'Not visible', 'CDR 0.3', 'CDR 0.5', 'CDR 0.7', 'NPDR – mild', 'NPDR – moderate', 'NPDR – severe',
      'PDR', 'CSME', 'Hypertensive changes', 'Drusen', 'Tessellated fundus'] },
    { id: 'eom', label: 'Ocular movements', type: 'text', opts: ['Full and free', 'Restricted', 'Squint present'] }
  ] },
  glasses: { title: 'Spectacle prescription', fields: [ { id: 'rx', label: 'Glasses', type: 'refraction' } ] },
  mse: { title: 'Mental status examination', loinc: ['10190-7', 'Mental status Narrative'], fields: [
    ...Object.entries(P.mse || {}).map(([dom, opts]) => ({ id: dom.toLowerCase().replace(/[^a-z]+/g, '-').replace(/-$/, ''), label: dom, type: 'chips', opts,
      ph: dom === 'Mood' ? 'In the patient’s own words, e.g. "feeling low"' : undefined })),
    { id: 'notes', label: 'Other notes', type: 'text' }
  ] },
  skin: { title: 'Skin examination', fields: [
    { id: 'site', label: 'Site', type: 'chips', opts: ['Face', 'Scalp', 'Neck', 'Trunk', 'Back', 'Upper limbs', 'Lower limbs', 'Hands', 'Feet', 'Palms & soles',
      'Groin', 'Axillae', 'Flexures', 'Buttocks', 'Genitals', 'Nails', 'Oral mucosa', 'Generalised'] },
    { id: 'pattern', label: 'Distribution', type: 'chips', opts: ['Localised', 'Symmetrical', 'Asymmetrical', 'Unilateral', 'Dermatomal', 'Annular', 'Linear', 'Grouped', 'Photo-exposed'] },
    { id: 'morph', label: 'Morphology', type: 'chips', opts: ['Macule', 'Patch', 'Papule', 'Plaque', 'Nodule', 'Vesicle', 'Bulla', 'Pustule', 'Wheal', 'Comedones',
      'Scaling', 'Crusting', 'Erosion', 'Ulcer', 'Excoriation', 'Lichenification', 'Atrophy', 'Burrows', 'Erythematous', 'Hyperpigmented', 'Hypopigmented',
      'Depigmented', 'Active border with central clearing'] },
    { id: 'size', label: 'Size / number', type: 'text', ph: 'e.g. multiple, 1–3 cm' },
    { id: 'signs', label: 'Signs', type: 'chips', opts: ['Auspitz sign +', 'Koebner phenomenon', 'Nikolsky sign +', 'Dermographism +', 'Grattage test +', 'Pull test +', 'Sensation reduced'] },
    { id: 'acne', label: 'Acne grade', type: 'one', opts: ['Grade I', 'Grade II', 'Grade III', 'Grade IV'] },
    { id: 'hairnail', label: 'Hair & nails', type: 'text', opts: ['Normal', 'Diffuse thinning', 'Patchy alopecia', 'Nail pitting', 'Nail dystrophy', 'Subungual hyperkeratosis'] }
  ] },
  chest: { title: 'Respiratory examination', fields: [
    { id: 'insp', label: 'Inspection', type: 'chips', opts: ['Normal chest shape', 'Barrel chest', 'Tachypnoea', 'Accessory muscle use', 'Pursed lip breathing', 'Clubbing', 'Cyanosis'] },
    { id: 'ausc', label: 'Auscultation', type: 'chips', opts: ['Bilateral air entry equal', 'NVBS', 'Wheeze – bilateral', 'Rhonchi', 'Crepitations – basal', 'Fine end-inspiratory crackles',
      'Coarse crepitations', 'Bronchial breathing', 'Decreased air entry – right', 'Decreased air entry – left', 'Prolonged expiration'] },
    { id: 'perc', label: 'Percussion', type: 'text', opts: ['Resonant', 'Dull – right base', 'Dull – left base', 'Hyper-resonant'] },
    { id: 'mmrc', label: 'mMRC dyspnoea', type: 'one', opts: ['Grade 0', 'Grade 1', 'Grade 2', 'Grade 3', 'Grade 4'] },
    { id: 'packyr', label: 'Smoking', type: 'num', unit: 'pack-years' },
    { id: 'inh', label: 'Inhaler technique', type: 'one', opts: ['Good', 'Needs correction', 'Demonstrated today', 'Not on inhaler'] },
    { id: 'act', label: 'Asthma control', type: 'one', opts: ['Well controlled', 'Partly controlled', 'Uncontrolled'] }
  ] },
  teeth: { title: 'Dental chart', fields: [ { id: 'chart', label: 'Teeth', type: 'teeth' } ] },
  oral: { title: 'Oral examination', fields: [
    { id: 'f', label: 'Findings', type: 'chips', opts: ['Oral hygiene – good', 'Oral hygiene – fair', 'Oral hygiene – poor', 'Calculus +', 'Calculus ++', 'Stains',
      'Generalised gingivitis', 'Bleeding on probing', 'Periodontal pockets', 'Gingival recession', 'Halitosis', 'Ulcer', 'Leukoplakia', 'Restricted mouth opening'] },
    { id: 'occl', label: 'Occlusion', type: 'text', opts: ['Class I', 'Class II', 'Class III', 'Crowding', 'Spacing', 'Deep bite', 'Open bite'] },
    { id: 'soft', label: 'Soft tissues', type: 'text', opts: ['Normal', 'Swelling', 'Sinus opening', 'Tender vestibule'] }
  ] }
});
for (const [id, p] of Object.entries(PANELS)) p.id = id;

// Dental chart (FDI). Permanent and primary teeth, quadrant order as seen facing the patient.
const TEETH = {
  upper: [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28], lower: [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38],
  upperKid: [55, 54, 53, 52, 51, 61, 62, 63, 64, 65], lowerKid: [85, 84, 83, 82, 81, 71, 72, 73, 74, 75],
  findings: ['Caries', 'Deep caries', 'Missing', 'Filled', 'RCT done', 'Crown', 'Fractured', 'Mobile', 'Impacted', 'Root stump', 'Tender on percussion', 'Attrition', 'Sensitive'],
  plans: ['Filling', 'RCT', 'Extraction', 'Crown', 'Scaling', 'Implant', 'Observe']
};

const ORDER = ['general', 'obg', 'surgery', 'medicine', 'ortho', 'ent', 'ophtha', 'psych', 'derm', 'resp', 'dental'];
/* Line icons (24×24, stroke = currentColor). Shapes adapted from Lucide (ISC) and Tabler Icons (MIT). */
const ICONS = {
  general: '<path d="M11 2v2"/><path d="M5 2v2"/><path d="M5 3H4a2 2 0 0 0-2 2v4a6 6 0 0 0 12 0V5a2 2 0 0 0-2-2h-1"/><path d="M8 15a6 6 0 0 0 12 0v-3"/><circle cx="20" cy="10" r="2"/>',
  obg: '<path d="M9 12h.01"/><path d="M15 12h.01"/><path d="M10 16c.5.3 1.2.5 2 .5s1.5-.2 2-.5"/><path d="M19 6.3a9 9 0 0 1 1.8 3.9 2 2 0 0 1 0 3.6 9 9 0 0 1-17.6 0 2 2 0 0 1 0-3.6A9 9 0 0 1 12 3c2 0 3.5 1.1 3.5 2.5s-.9 2.5-2 2.5c-.8 0-1.5-.4-1.5-1"/>',
  surgery: '<circle cx="6" cy="6" r="3"/><path d="M8.12 8.12 12 12"/><path d="M20 4 8.12 15.88"/><circle cx="6" cy="18" r="3"/><path d="M14.8 14.8 20 20"/>',
  medicine: '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/><path d="M3.22 12H9.5l.5-1 2 4.5 2-7 1.5 3.5h5.27"/>',
  ortho: '<path d="M17 10c.7-.7 1.69 0 2.5 0a2.5 2.5 0 1 0 0-5 .5.5 0 0 1-.5-.5 2.5 2.5 0 1 0-5 0c0 .81.7 1.8 0 2.5l-7 7c-.7.7-1.69 0-2.5 0a2.5 2.5 0 0 0 0 5c.28 0 .5.22.5.5a2.5 2.5 0 1 0 5 0c0-.81-.7-1.8 0-2.5Z"/>',
  ent: '<path d="M6 8.5a6.5 6.5 0 1 1 13 0c0 6-6 6-6 10a3.5 3.5 0 1 1-7 0"/><path d="M15 8.5a2.5 2.5 0 0 0-5 0v1a2 2 0 1 1 0 4"/>',
  ophtha: '<path d="M2.06 12.35a1 1 0 0 1 0-.7 10.75 10.75 0 0 1 19.88 0 1 1 0 0 1 0 .7 10.75 10.75 0 0 1-19.88 0"/><circle cx="12" cy="12" r="3"/>',
  psych: '<path d="M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z"/><path d="M12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18Z"/><path d="M15 13a4.5 4.5 0 0 1-3-4 4.5 4.5 0 0 1-3 4"/><path d="M17.6 6.5a3 3 0 0 0 .4-1.375"/><path d="M6 5.125A3 3 0 0 0 6.4 6.5"/>',
  derm: '<path d="M3 9.5c1.5-1 3-1 4.5 0s3 1 4.5 0 3-1 4.5 0 3 1 4.5 0"/><path d="M3 15h18"/><path d="M3 20h18"/><path d="M11 15c0-3.5.6-7.2 3-11"/><path d="M9.5 15a1.5 1.5 0 0 0 3 0"/>',
  resp: '<path d="M6.08 20C7.69 20 9 18.67 9 17.02V7.26C9 6.56 8.45 6 7.77 6c-.2 0-.4.05-.58.15l-.13.08C5.6 7.3 4.63 8.88 3.66 12.06c-.42 1.37-.64 2.96-.65 4.77-.01 1.68 1.26 3.05 2.88 3.16Z"/><path d="M17.92 20C16.31 20 15 18.67 15 17.02V7.26c0-.7.55-1.26 1.23-1.26.2 0 .4.05.58.15l.13.08c1.46 1.06 2.43 2.65 3.4 5.83.42 1.37.64 2.96.65 4.77.01 1.68-1.26 3.05-2.88 3.16Z"/><path d="M9 12a3 3 0 0 0 3-3 3 3 0 0 0 3 3"/><path d="M12 4v5"/>',
  dental: '<path d="M12 5.5C10.93 4.91 9.42 4 8 4c-2.1 0-4 1.25-4 5 0 4.9 1.06 8.41 2.67 10.54.57.76 1.97.52 2.57-.24.4-.5.82-1.44 1.26-2.8.29-.77.89-1.5 1.5-1.5.6 0 1.21.74 1.5 1.5.44 1.36.86 2.3 1.26 2.8.6.76 2 .99 2.57.24C18.94 17.41 20 13.9 20 9c0-3.74-1.91-5-4-5-1.42 0-2.92.91-4 1.5Z"/><path d="m12 5.5 3 1.5"/>'
};
for (const [id, s] of Object.entries(SPECS)) { s.id = id; s.icon = ICONS[id] || ICONS.general; }

const api = { SPECS, PANELS, VITALS, BASE, TEETH, ORDER, merge };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.SPECS = api;
})(typeof self !== 'undefined' ? self : this);
