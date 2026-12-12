# ClinicMate

By MedCortico. Hosted at **https://clinicmate.medcortico.com/** (`CNAME`).

Mobile- and tablet-first prescription pad / EMR for every OPD.
Linked from the EMR page on medcortico.com and listed in the sitemap (only `data/` is blocked in `robots.txt`). Patient data stays on the device it was entered on (IndexedDB) unless the doctor connects a FHIR server.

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

## FHIR R4
Every save also writes FHIR R4 resources in the same IndexedDB transaction (`fhir.js`, bump `MAP_V` on mapping changes):
Patient, AllergyIntolerance, Practitioner, Organization, Location (clinic timings), Encounter (with speciality, Rx number), Condition (complaints + diagnoses, ICD-10 or SNOMED CT),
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
