# ClinicMate

By MedCortico. Hosted at **https://clinicmate.medcortico.com/** (`CNAME`).

Mobile- and tablet-first prescription pad / EMR for every OPD.
Linked from the EMR page on medcortico.com and listed in the sitemap (only `data/` is blocked in `robots.txt`). Patient data stays on the device it was entered on (IndexedDB) unless the doctor signs in to cloud sync or connects a FHIR server.

Generalised from the psychiatry pad (`/prescription/`, built for one psychiatrist). Its backups import here (MSE moves into the Psychiatry exam panel).

## Modes
Settings → **Speciality**. *General* works for any OPD; each speciality changes the curated suggestions, the vitals shown, the exam panels, advice groups, procedures and follow-up presets. Any panel can be added to any mode (Settings → *Also show these panels*), and each prescription can switch speciality for that visit.

| Mode | Exam panels | Extra |
|---|---|---|
| General | General exam, systemic exam | common OPD lists |
| Obs & Gynae | Menstrual (LMP → EDD + GA), obstetric (G P A L), antenatal (FH, FHR, presentation), gynae (P/S, P/V, breast) | obstetric history carried to the next visit |
| General Surgery | General, local exam, wound | |
| Internal Medicine | General, systemic | RBS, RR, full vitals |
| Orthopaedics | Musculoskeletal (side, region, findings, ROM, special tests, neuro, imaging), immobilisation | |
| ENT | Ear R/L, Rinne R/L, Weber, nose, throat, larynx, neck | |
| Ophthalmology | VA, near vision, IOP (R/L), slit lamp + fundus (R/L), spectacle prescription | glasses table on the Rx |
| Psychiatry | MSE | psych brand search, Tele-MANAS footer |
| Dermatology | Site, distribution, morphology, signs, acne grade, hair & nails | |
| Respiratory | Inspection, auscultation, percussion, mMRC, pack-years, inhaler technique, asthma control | SpO₂, RR, PEFR |
| Dentistry | FDI tooth chart (permanent / primary), oral exam | tooth plan → treatment plan |

Panels are declared in `specs.js` (field types: chips, one, text, num, date, lr, teeth, refraction); `rx.js` draws them and `fhir.js` maps them. Adding a speciality or a field is a data change in `specs.js`.

## Data (`data/`, from [MC-database](https://github.com/MedCortico-pvt-ltd/MC-database))
- `meds/` – 230k medicine terms (Indian brands with composition + rx.db), sharded by first letter
- `dx/` – 124k SNOMED CT diagnosis/finding terms (dx.db); a picked term keeps its SNOMED code
- `px/` – 49k SNOMED CT procedures (px.db, lab measurements removed)
- `complaints.json` (cc + cc2), `investigations.json` (Ix-lp), `advice.json`, `psych-brands.json`

Suggestion order: your learned terms › this speciality's curated list › general list › MC database / SNOMED.
The Obs & Gynae lists were shaped by the most-used terms of a working gynaecology practice (no patient records were used).

Regenerate: `node tools/build-data.mjs <path-to-MC-database>` then bump `DATA_V` in `rx.js`.

## Cloud sync (`sync.js`, Supabase)
Optional. Supabase project `clinicmate-mumbai` (ap-south-1). Settings → **Account & sync**, or *Already have an account? Sign in* on the onboarding screen.
- **Login:** email + password (create account / sign in / forgot password). Creating an account asks for name and mobile; both go into `public.profiles` (a trigger copies them from the sign-up). An account with no mobile is asked for one once.
- Signing in on a new device during onboarding pulls the account's settings and skips the rest of setup.
- Once signed in, every record in `patients`, `rx`, `terms`, `meddef` and `kv` is mirrored to `public.records` (schema: `supabase/migrations/`, RLS: each doctor sees only their own rows; the anon role has no access).
- IndexedDB stays the source the app reads; `sync.js` wraps `DB.put/putMany/del`, queues changed keys in a separate IndexedDB (`clinicmate-sync`), pushes 3 s later, and pulls on open, every 60 s while visible, and when back online.
- Pull cursor: `records.seq` (a server sequence bumped on every write). Last write wins by the device's clock (`client_ts`); the server trigger refuses an older write over a newer one.
- Not synced: sample records, the FHIR store (rebuilt locally), device-only kv keys (`inst`, `onboarded`, …). `rxSeq` merges as the max.
- *Remove all data* wipes the device only and signs out; signing in again brings the cloud copy back.
- Supabase JS is loaded from jsdelivr only when needed (cached by `sw.js`).

**Admin view:** `admin.doctors` (schema `admin`, not exposed to the API; open it in the Supabase Table editor or SQL editor): name, mobile, email, speciality, clinic, qualifications, reg. no., patients, prescriptions, drafts, prescriptions in the last 30 days, last visit, last sync, devices, signed up, last sign-in, email confirmed.

**Supabase Auth settings (dashboard):** Site URL `https://clinicmate.medcortico.com/`; redirect URLs also `http://localhost:5173/`. Confirm-email is on by default and Supabase's built-in mailer sends only a few emails an hour: add custom SMTP (Authentication → Emails) before launch, or turn *Confirm email* off.

## Reception portal (`reception/`)
`clinicmate.medcortico.com/reception/`: the front desk adds patients to a doctor's queue for today; the doctor sees them live in **Today's queue** on the home screen (signed-in doctors only).
- Receptionists have their own accounts (`profiles.role = 'reception'`, set at sign-up on the reception page). A reception account signing into the doctor's app is signed out again.
- Linking: doctor → Settings → **Reception** → *Add a receptionist* makes a single-use code valid 48 h (`create_staff_invite`), shared as a link `reception/#join=CODE` (WhatsApp / copy). The receptionist signs up or in there and joins (`join_clinic`). One receptionist can work for several doctors (doctor chips at the top). The doctor can remove a receptionist any time.
- Form: name, age, sex, height, weight, BP, pulse, temperature (doctor's unit), SpO₂ always; the doctor turns on mobile, new/follow-up, complaints, allergies, respiratory rate, RBS and a note (`reception_config.fields`).
- `public.queue`: one row per entry, token numbers per doctor per day (India time), status waiting → seen / cancelled. Reception sees only today's queue of its doctors and never any patient records (RLS via `private.is_staff_of`).
- Doctor taps an entry → the patient is matched by mobile (then name), or created → a new prescription opens with reception's vitals, complaints, allergies, visit type, age and sex filled in; the note shows as a message (it is not printed). The entry turns *With doctor* on the reception screen.
- Live updates: Supabase Realtime on `queue`, plus a re-read every 30 s.
- Admin: `admin.receptionists` (who works for whom, entries added); `admin.doctors` also counts receptionists and reception entries.
- Supabase Auth → URL Configuration must allow `https://clinicmate.medcortico.com/reception/` (and the localhost one) for confirm / reset links.

Settings: the speciality picker now sits near the bottom as a collapsed *Speciality* section showing the current mode, and switching asks for confirmation.

## Patient record
- **Age** is stored as a birth date: exact when entered, otherwise estimated from the age typed (`dob`, `dobEst`), so it goes up every year.
- **High-risk tags** (`risk`): picked in the patient form (lists in `specs.js`, `risks`), red badges in the header and editor, printed on the prescription.
- **Clinic ID**: Settings → *Clinic ID prefix* turns on automatic numbering (`kv ptSeq`, merged as the max like `rxSeq`).
- **Obstetric history belongs to the patient** (`hx`, same keys as the menstrual / obstetric panels plus `anc.edd_usg`): copied into each new prescription, saved back when the latest visit is finished, editable from the patient screen (G P A L, status, LMP, EDD by USG, one row per previous pregnancy in `pregs`, *Count G P A L from list*, *Pregnancy ended*). An LMP is carried only while pregnant.
- **Lab results** (`labs`: date, test, value, unit, range): *＋ Add results* on the patient screen (tests advised at the last visit are offered), *Results on file* in the editor; out-of-range values are red.
- **ANC chart** on the patient screen: one row per visit of the current pregnancy (GA, BP, weight, FH, FHR, presentation, FM, oedema, urine, P/A).
- Patient summaries (`sumV`) also hold the next follow-up date; bump `SUM_V` when they gain a field.

## Reports (chart icon on the home screen)
- **Pregnancies**: everyone marked pregnant, by EDD, with GA today, high-risk tags, *EDD soon / passed* and *no visit for N days* flags. Export CSV.
- **Follow-ups**: missed (30 days), today, next 7 days, all upcoming; WhatsApp button with the reminder text (editable, `{name} {date} {clinic} {phone} {doctor}`). Export CSV.
- Home shows *deliveries due this month / next month* and *follow-ups today / missed*.

## Templates
Under ℞ Medicines → *Templates*: save the current prescription (complaints, diagnosis, medicines, tests, advice, procedures), search, apply (adds what is not already there), delete. Stored in `kv templates`, so they sync and go into backups. From the last visit the editor also offers to repeat medicines, diagnosis, tests and advice.

## Importing from an old EMR (`tools/import_legacy.py`)
`py -I tools/import_legacy.py <old-emr-import.json.gz> <term-map.json> <out.json>` turns an old-EMR import file (format `evhc-emr`) into a ClinicMate backup, loaded with Settings → *Import backup*.
- Plain rules only; nothing is sent anywhere. The script has no patient data; its input and output do: never commit them.
- The **term map** (JSON, kept with the data, not in git) says where each of the old app's exam findings goes (an exam field, a lab result, past history, a complaint, a high-risk tag), how medicine forms become prefixes (Tab., Cap., …) and how dose wording maps. It was made from the library term lists only.
- Visits keep their ids and dates; prescription numbers follow date order; vitals join the visit of the same day; obstetric history, pregnancies and pregnancy status go onto the patient (a pregnancy whose EDD is more than 3 weeks past the last visit date, or that has a delivery recorded after it, is marked over); the doctor's library becomes learned terms and default doses; test panels and diet plans become templates.
- It prints counts of what went where. Not imported: certificates, photos, vaccine schedule rows never given.

## FHIR R4
Every save also writes FHIR R4 resources in the same IndexedDB transaction (`fhir.js`, bump `MAP_V` on mapping changes):
Patient (birth date, year only when estimated), AllergyIntolerance, Flag (high-risk tags), Observation (patient-level obstetric history, pregnancy status, previous pregnancies, lab results), Practitioner, Organization, Location (clinic timings), Encounter (with speciality, Rx number), Condition (complaints + diagnoses, ICD-10 or SNOMED CT),
Observation (age; vitals with the R4 vital-sign profiles; LOINC-coded LMP, EDD, GA, gravida/para/abortions/living, fundal height, FHR; one Observation per exam panel),
MedicationRequest (one dosage line per time of day), ServiceRequest (tests, advised procedures), Procedure (done today), VisionPrescription (glasses), CarePlan (advice + follow-up), Composition (the prescription).

Ids are namespaced by a per-install id, so several devices can send to one server. Sync is a transaction Bundle of PUTs: re-sending updates, never duplicates.
Item ids come from the item's text (not its position), so removing or reordering one never renames the others.
Removals reach the server too: once a device has sent anything, every resource that disappears (an item removed, a record deleted, an id changed by a `MAP_V` bump) is kept as a tombstone in the `fhir` store (`gone:Type/id`) and sent as DELETE after the next send's PUTs (transaction, falling back to a batch where 404 counts as done).
Auto-send covers a finished prescription, edits to a finished prescription (sent on leaving the editor) and patient edits.

**Rule:** every field the app stores must have a FHIR place. When adding a field, panel or action, add its mapping in `fhir.js` in the same change and bump `MAP_V`.

Settings → **FHIR server**: test connection, send all records, auto-send each finished prescription, export a bundle, or *Try with public HAPI server* (fresh sample data only).
Public test servers (hapi.fhir.org and similar) only ever receive records tagged as sample data.

Check against HAPI: `node tools/fhir-check.mjs [server] [--post]` – sample patients for all 11 modes, `$validate` on every resource and the bundle, then (with `--post`) a real transaction and `$everything` read-back.
Last run (10 Dec 2026, hapi.fhir.org R4): 209 resources, **0 errors**; warnings are the public server not having LOINC/ICD-10 loaded. 209/209 stored, re-send → 209 × 200 OK.

## First open (`tour.js`)
1. **Onboarding**: doctor's name, mobile, email, then speciality (sets the mode). Skipped for devices that already have real patients.
2. **Details to MedCortico**: saved on the device (kv `lead`) and posted to OpnForms. Fill in `OPNFORM` at the top of `tour.js` (form slug + the field id of name / phone / email / spec); until then nothing is sent, and stored details go out on the first open after it is set.
3. **Tour**: loads the sample patients (`samples.js`) and walks through the doctor's own speciality's sample visit with a spotlight. *Skip tour* any time (or Esc) jumps to the last card.
4. **Clear samples**: after the tour a button in the header deletes the sample data. It disappears once the samples are gone (also when removed from Settings). Settings → *Replay the tour* brings both back.
5. **Install nudge**: ~15 s of free use after the tour, a sheet offers to install the app (one-tap Install where the browser allows it, otherwise the illustrated guide from `install.js`). Asked once; Settings → *Use as an app* reopens the guide; never shown when installed.

## Release
Bump `?v=` on `rx.css` and every script in `index.html` together (GitHub Pages caches JS for hours). Offline: `sw.js` caches the app and medicine files; diagnosis/procedure files cache as used.
