"""Convert an old-EMR import file into a ClinicMate backup.

    py -I tools/import_legacy.py <legacy-import.json.gz> <term-map.json> <out-backup.json>

Input:  the gzipped "evhc-emr" import file (patients, visits, vitals, labs, … and the doctor's libraries)
        and a term map (JSON) that says where each exam finding, medicine form and dose wording goes.
Output: a ClinicMate backup ({"app": "clinicmate", ...}). Load it with Settings -> Import backup.
        A short report of what went where is printed (counts only, never patient details).

THE INPUT AND OUTPUT HOLD REAL PATIENT RECORDS. Never commit, upload or email them.
This script contains no patient data. Every conversion is plain rules: nothing is sent anywhere.
"""
import collections
import datetime as dt
import gzip
import json
import re
import sys

C = collections.Counter
report = C()


def norm(s):
    return re.sub(r"\s+", " ", str(s or "")).strip().lower()


def tidy(s):
    return re.sub(r"\s+", " ", str(s or "")).strip()


def uniq(items):
    seen, out = set(), []
    for x in items:
        k = norm(x)
        if k and k not in seen:
            seen.add(k)
            out.append(x)
    return out


def add_days(iso, n):
    return (dt.date.fromisoformat(iso) + dt.timedelta(days=n)).isoformat()


def age_on(dob, on):
    if not dob or not on:
        return ""
    y, m, d = map(int, dob.split("-"))
    Y, M, D = map(int, on.split("-"))
    a = Y - y - (1 if (M, D) < (m, d) else 0)
    return str(a) if 0 <= a < 130 else ""


def ms(iso_local):
    """'2024-03-05T11:20' (India time) -> epoch ms."""
    if not iso_local:
        return None
    t = dt.datetime.fromisoformat(iso_local[:16]).replace(tzinfo=dt.timezone(dt.timedelta(hours=5, minutes=30)))
    return int(t.timestamp() * 1000)


def year_of(s):
    m = re.match(r"(\d{4})", s or "")
    return m.group(1) if m else ""


# ---------- findings ----------
def finding_values(f):
    """The answers recorded for a finding, as text: 'Healthy, os closed – note'."""
    vals = [tidy(v) for _, v in f.get("h", []) if tidy(v)]
    return vals, tidy(f.get("note"))


class Visit:
    """Collects one visit in ClinicMate's shape."""

    def __init__(self):
        self.cc, self.hopi, self.past, self.personal = [], [], [], []
        self.exam, self.dx, self.meds, self.ix, self.adv, self.proc = {}, [], [], [], [], []
        self.labs, self.risks, self.notes = [], [], []

    def exam_add(self, key, text, chips):
        if not text:
            return
        if chips:
            cur = self.exam.setdefault(key, [])
            if text not in cur:
                cur.append(text)
        else:
            self.exam[key] = (self.exam[key] + "; " + text) if self.exam.get(key) else text


CHIP_FIELDS = {"gynexam.ps", "gynexam.pv", "local.insp", "gen.f", "obstetric.prev"}


def map_finding(f, V, M, date):
    term = f.get("n") or ""
    rule = M["findings"].get(term)
    if rule is None:
        key = M["examGroups"].get(f.get("g", ""))
        rule = {"to": "exam", "key": key} if key else M["defaultNoGroup"]
        report["finding: by group" if key else "finding: default (past)"] += 1
    vals, note = finding_values(f)
    name = rule.get("name", term)
    text = ", ".join(vals) + (f" – {note}" if note else "")
    to = rule["to"]
    report["finding -> " + to] += 1
    if rule.get("risk"):
        V.risks.append((rule["risk"], rule.get("scope", "always")))
    if to == "exam":
        key = rule["key"]
        if rule.get("nad") and (not vals or vals == ["Done"]) and not note:
            return  # "P/A: Done" with nothing else says nothing
        val = rule.get("value") or text or name
        if rule.get("nad") and vals and vals[0] in ("NAD", "Not done") and len(vals) == 1:
            val = vals[0]
        if rule.get("prefix") and not rule.get("value"):
            val = f"{rule['prefix']}: {val}" if (text and val != rule["prefix"]) else rule["prefix"]
        V.exam_add(key, val, key in CHIP_FIELDS)
    elif to == "fhr":
        num = next((v for v in vals if re.fullmatch(r"\d{2,3}", v)), "")
        rest = [v for v in vals if v != num and not re.match(r"[<>]?\d", v)]
        if num:
            V.exam["anc.fhr"] = num
        if rest or note:
            V.exam_add("anc.pa", "FHR: " + ", ".join(rest) + (f" – {note}" if note else ""), False)
    elif to == "fm":
        joined = " ".join(vals).lower()
        V.exam["anc.fm"] = "Absent" if "absent" in joined else "Reduced" if "less than" in joined else "Present"
        if note:
            V.exam_add("anc.pa", "Fetal movements: " + note, False)
    elif to == "menstrual":
        V.exam[rule["key"]] = rule["value"]
    elif to == "lab":
        if text:
            V.labs.append({"date": date, "test": name, "value": text})
        else:
            V.past.append(name)
    elif to == "cc":
        V.cc.append({"t": name, "d": ""})
        if text:
            V.hopi.append(f"{name}: {text}")
    elif to == "visitnote":
        V.notes.append(rule["value"] + (f" – {text}" if text else ""))
    elif to == "personal":
        V.personal.append(name + (f": {text}" if text else ""))
    else:  # past
        V.past.append(name + (f": {text}" if text else ""))


# ---------- medicines ----------
def med_name(m, M):
    n = tidy(m.get("n"))
    pre = M["medForms"].get(m.get("cat") or "", "")
    if not pre or not n:
        return n
    first = norm(n).split(" ")[0].rstrip(".")
    if first in (norm(pre).rstrip("."), norm(m.get("cat")), "tab", "cap", "inj", "syp", "syr", "susp", "oint", "supp"):
        return n
    return f"{pre} {n}"


def med_dose(m, M):
    q = (m.get("q") or "").replace("�", "½").replace("1/2", "½")
    qt = (m.get("qt") or "").lower()
    f = M["freq"].get(m.get("f") or "", m.get("f") or "")
    if not q and not f:
        return ""
    if not q:
        return f
    if q == "1" and (qt in M["unitDefault"] or not qt):
        return f or f"1 {qt}".strip()
    unit = qt
    if q not in ("1", "½") and qt in ("tablet", "capsule", "scoop", "sachet", "ampule", "fingertip", "biscuit", "suppository", "pessary"):
        unit = qt + "s"
    return " ".join(x for x in (q, unit, f.lower() if f else "") if x)


def convert_med(m, M, count=True):
    d = m.get("d") or ""
    unit = {"Months": "months", "Weeks": "weeks", "Days": "days", "Years": "months"}.get(m.get("dt") or "", "days")
    if m.get("dt") == "Years" and d.isdigit():
        d = str(int(d) * 12)
    if d and not re.fullmatch(r"\d+", d):
        d = re.sub(r"\D", "", d)
    route = tidy(m.get("route"))
    instr = "; ".join(x for x in (route if route.lower() not in ("", "oral") else "", tidy(m.get("note"))) if x)
    if count:
        report["medicines"] += 1
    return {"name": med_name(m, M), "comp": tidy(m.get("comp")), "freq": med_dose(m, M),
            "timing": M["timing"].get(m.get("t") or "", m.get("t") or ""), "dur": d, "unit": unit, "instr": instr}


# ---------- patient history ----------
def pregnancy_rows(o):
    rows = []
    for r in o.get("pregnancies", []):
        typ = r.get("Type")
        if typ not in ("Para", "Abortion"):
            continue
        when = r.get("Date of delivery") or r.get("Pregnancy End Date") or r.get("Date of Abortion") or ""
        y = year_of(when) or year_of(r.get("Pregnancy Start Date"))
        if typ == "Para":
            vag = r.get("Type of vaginal delivery") or ""
            out = "LSCS" if r.get("Mode") == "LSCS" else "Assisted delivery" if vag in ("Forceps", "Vaccum") else "NVD" if r.get("Mode") == "Vaginal" else "Delivery"
            sex = {"Female": "Girl", "Male": "Boy"}.get(r.get("Child") or "", "")
        else:
            out, sex = "Abortion", ""
        note = "; ".join(x for x in (
            r.get("Indication for LSCS") and f"Indication: {r['Indication for LSCS']}",
            vag if typ == "Para" and vag and vag != "Normal" else "",
            r.get("How was it managed") and f"Managed {r['How was it managed'].lower()}",
            r.get("At Gestation week") and f"at {r['At Gestation week'].strip('-')} wk",
            r.get("APGAR Score") and f"APGAR {r['APGAR Score']}",
            r.get("Type of malpresentation"),
            tidy(r.get("Note")), tidy(r.get("Notes"))) if x)
        rows.append({"y": y, "out": out, "sex": sex, "wt": tidy(r.get("Birth weight (kg)")), "note": note, "_typ": typ, "_end": when})
    rows.sort(key=lambda r: r["y"] or "0000")
    return rows


def main(src, map_path, out):
    d = json.load(gzip.open(src) if src.endswith(".gz") else open(src, encoding="utf-8"))
    if d.get("format") != "evhc-emr":
        sys.exit("Not an old-EMR import file")
    M = json.load(open(map_path, encoding="utf-8"))
    L = d["library"]
    snap = max(v["date"][:10] for v in d["visits"] if v.get("date"))

    # vitals by patient and date
    vit = collections.defaultdict(lambda: collections.defaultdict(dict))
    for r in d["vitals"]:
        if r.get("date"):
            vit[r["patientId"]][r["date"]][r["k"]] = r["v"]
    vaccine_name = {v["id"]: v["n"] for v in L.get("vaccines", [])}

    visits_by_pt = collections.defaultdict(list)
    for v in d["visits"]:
        if v.get("date"):
            visits_by_pt[v["patientId"]].append(v)

    patients, rxs = [], []
    seq_all = []
    for p in d["patients"]:
        pid = p["id"]
        dob = p.get("dob") or ""
        pt = {"id": pid, "created": (p.get("createdAt") or "")[:10] or snap, "name": tidy(p["name"]), "phone": tidy(p.get("mobile")),
              "sex": {"Female": "F", "Male": "M"}.get(p.get("sex"), p.get("sex") or ""), "uhid": tidy(p.get("officeId")),
              "allergies": [a.strip() for a in re.split(r"[,;]", p.get("allergies") or "") if a.strip()]}
        if dob:
            pt["dob"], pt["dobEst"] = dob, bool(p.get("dobEstimated"))
            pt["age"] = age_on(dob, snap)
        o = p.get("obstetric") or {}
        pregs = pregnancy_rows(o)
        mh = p.get("menstrual") or {}

        vs = sorted(visits_by_pt.get(pid, []), key=lambda v: v["date"])
        used_vit = set()
        risks_seen = []
        out_rx = []
        for i, v in enumerate(vs):
            date = v["date"][:10]
            V = Visit()
            for c in v.get("complaints", []):
                dur = " ".join(x for x in (c.get("dur"), (c.get("durT") or "").lower()) if x)
                V.cc.append({"t": tidy(c.get("n")), "d": dur})
                bits = [f"{q}: {a}" if q else a for q, a in c.get("h", [])] + ([c["sev"]] if c.get("sev") else []) + ([c["note"]] if c.get("note") else [])
                if bits:
                    V.hopi.append(f"{tidy(c.get('n'))} – {', '.join(tidy(b) for b in bits)}")
                report["complaints"] += 1
            for f in v.get("findings", []):
                map_finding(f, V, M, date)
            V.dx = uniq([tidy(x.get("n")) + (f" ({tidy(x['note'])})" if x.get("note") else "") for x in v.get("diagnosis", []) if x.get("n")])
            V.meds = [convert_med(m, M) for m in v.get("meds", []) if m.get("n")]
            V.ix = uniq([tidy(x.get("n")) for x in v.get("tests", []) if x.get("n")])
            V.adv = uniq([tidy(a) for a in v.get("advice", [])])
            for pl in v.get("plans", []):
                V.adv.append(f"Diet / exercise plan: {tidy(pl.get('n'))}")
            for rf in v.get("refer", []):
                V.adv.append("Referred to " + " ".join(x for x in (tidy(rf.get("n")), rf.get("spec") and f"({rf['spec']})", rf.get("note") and f"– {tidy(rf['note'])}") if x))
            if v.get("rxNote"):
                V.adv.append(tidy(v["rxNote"]))
            for pr in v.get("procedures", []):
                params = ", ".join(f"{a}: {b}" for a, b in pr.get("params", []))
                V.proc.append({"t": tidy(pr.get("n")) + (f" ({params})" if params else ""), "done": False})
            # vitals of the same day (else within 2 days, unused)
            day = vit.get(pid, {}).get(date)
            if day is None:
                for k in (-1, 1, -2, 2):
                    dd = add_days(date, k)
                    if dd in vit.get(pid, {}) and dd not in used_vit and not any(x["date"][:10] == dd for x in vs):
                        day, date_used = vit[pid][dd], dd
                        break
                else:
                    date_used = None
            else:
                date_used = date
            vitals = {}
            if day is not None:
                used_vit.add(date_used)
                if day.get("sys") and day.get("dia"):
                    vitals["bp"] = f"{day['sys']}/{day['dia']}"
                for a, b in (("weight", "wt"), ("height", "ht"), ("pulse", "pulse"), ("temp", "temp"), ("spo2", "spo2"), ("rr", "rr"), ("rbs", "rbs")):
                    if day.get(a):
                        vitals[b] = day[a]
                if day.get("fundal"):
                    V.exam["anc.fh"] = day["fundal"]
            # obstetric snapshot of the visit
            g = v.get("gynae") or {}
            gp = g.get("gpale") or {}
            for k in "GPAL":
                if gp.get(k):
                    V.exam["obstetric." + k.lower()] = gp[k]
            if gp.get("E") and gp["E"] != "0":
                V.exam_add("obstetric.notes", f"Ectopic: {gp['E']}", False)
            if g.get("lmp"):
                V.exam["menstrual.lmp"] = g["lmp"]
            if g.get("pregnant"):
                V.exam["menstrual.preg"] = "Pregnant"
                if g.get("eddUsg"):
                    V.exam["anc.edd_usg"] = g["eddUsg"]
            prev = uniq([r["out"] for r in pregs if r["out"] and (not r["y"] or r["y"] <= date[:4])])  # only pregnancies before this visit
            if prev:
                V.exam["obstetric.prev"] = prev
            fu = v.get("followUp") or {}
            note = "; ".join(x for x in ([fu.get("note")] if fu.get("note") else []) + V.notes if x)
            rx = {
                "id": v["id"], "patientId": pid, "status": "final", "spec": "obg",
                "created": ms(v["date"]), "updated": ms(v.get("end") or v["date"]), "finalized": ms(v.get("end") or v["date"]),
                "patient": {"name": pt["name"], "age": age_on(dob, date) if dob else "", "sex": pt["sex"], "phone": pt["phone"], "uhid": pt["uhid"],
                            "date": date, "visit": "New" if i == 0 else "Follow-up"},
                "cc": V.cc, "hopi": ". ".join(V.hopi), "past": ". ".join(uniq(V.past)), "family": "", "personal": ". ".join(V.personal), "prevmeds": "",
                "allergies": list(pt["allergies"]), "vitals": vitals, "exam": V.exam, "codes": {},
                "dx": V.dx, "meds": V.meds, "proc": V.proc, "ix": V.ix, "adv": uniq(V.adv),
                "fu": {"date": fu.get("date", ""), "note": note}, "src": "legacy",
            }
            for lab in V.labs:
                pt.setdefault("labs", []).append({"id": f"{v['id']}-{len(pt.get('labs', []))}", **lab})
                report["finding results -> labs"] += 1
            risks_seen += [(r, s, date) for r, s in V.risks]
            out_rx.append(rx)
            seq_all.append(rx)
        report["vitals days not matched to a visit"] += sum(1 for dd in vit.get(pid, {}) if dd not in used_vit)

        # Patient-level history: the latest visit's obstetric snapshot + the menstrual pattern
        hx = {}
        last = out_rx[-1]["exam"] if out_rx else {}
        for k, val in last.items():
            if re.match(r"^(obstetric\.[a-z_]+|menstrual\.(preg|lmp)|anc\.edd_usg)$", k):
                hx[k] = val
        gpale = o.get("gpale") or {}
        for k in "GPAL":
            if gpale.get(k) and f"obstetric.{k.lower()}" not in hx:
                hx[f"obstetric.{k.lower()}"] = gpale[k]
        if mh.get("Cycle"):
            hx["menstrual.cycle"] = mh["Cycle"]
        dur, itv = (mh.get("Duration of menstrual flow (in days)") or "").strip("-"), (mh.get("Interval of cycle (days)") or "").strip("-")
        if dur or itv:
            hx["menstrual.len"] = f"{dur or '?'} / {itv or '?'} days"
        if mh.get("Age at menarche"):
            hx["menstrual.menarche"] = mh["Age at menarche"]
        if "menstrual.lmp" not in hx and mh.get("lmp"):
            hx["menstrual.lmp"] = mh["lmp"]
        # Still pregnant? Only if the latest visit says so and the EDD is not long past, and no delivery / abortion was recorded after that LMP.
        preg_start = None
        if hx.get("menstrual.preg") == "Pregnant":
            edd = hx.get("anc.edd_usg") or (add_days(hx["menstrual.lmp"], 280) if hx.get("menstrual.lmp") else "")
            start = add_days(edd, -280) if edd else ""
            ended = any(r["_end"] and start and r["_end"][:10] > start for r in pregs)
            if edd and edd >= add_days(snap, -21) and not ended:
                preg_start = start
                report["currently pregnant"] += 1
            else:
                hx["menstrual.preg"] = "Not pregnant"
                hx.pop("anc.edd_usg", None)
                report["pregnancy marked over (EDD past or delivery recorded)"] += 1
        if hx:
            pt["hx"] = hx
        if pregs:
            pt["pregs"] = [{k: v for k, v in r.items() if not k.startswith("_")} for r in pregs]
        risk = []
        if any(r["out"] == "LSCS" for r in pregs):
            risk.append("Previous LSCS")
        for r, scope, date in risks_seen:
            if scope == "always" or (preg_start and date >= preg_start):
                risk.append(r)
        if p.get("bloodGroup") and "-" in p["bloodGroup"]:
            risk.append("Rh negative")
        risk = uniq(risk)
        if risk:
            pt["risk"] = risk
            report["patients with high-risk tags"] += 1
        patients.append(pt)
        rxs.extend(out_rx)

    # Lab results from the old app's results screen
    by_id = {p["id"]: p for p in patients}
    for l in d["labs"]:
        p = by_id.get(l["patientId"])
        if not p:
            continue
        test = tidy(l.get("param")) or tidy(l.get("test"))
        p.setdefault("labs", []).append({"id": l["id"], "date": l.get("date") or "", "test": test, "value": tidy(l.get("v")),
                                         "unit": tidy(l.get("unit")), "range": tidy(l.get("range")), **({"note": tidy(l["note"])} if l.get("note") else {})})
        report["lab results"] += 1
    # Vaccine doses actually given (the rest were an unused schedule): kept as a lab-style entry so nothing is lost
    for x in d["vaccinations"]:
        p = by_id.get(x["patientId"])
        if p and x.get("given"):
            p.setdefault("labs", []).append({"id": x["id"], "date": x["given"], "test": "Vaccine: " + vaccine_name.get(x.get("n"), x.get("n") or ""),
                                             "value": "Given" + (f" ({x['brand']})" if x.get("brand") else "")})
            report["vaccine doses given"] += 1
    report["vaccine schedule rows skipped (not given)"] = sum(1 for x in d["vaccinations"] if not x.get("given"))
    report["certificates not imported"] = len(d.get("certificates", []))
    report["photos not imported"] = len(d.get("attachments", []))

    # Prescription numbers in date order
    seq_all.sort(key=lambda r: (r["patient"]["date"], r["created"] or 0))
    for n, r in enumerate(seq_all, 1):
        r["no"] = n

    # Summaries the home screen uses
    for p in patients:
        mine = sorted((r for r in rxs if r["patientId"] == p["id"]), key=lambda r: r["patient"]["date"])
        last = mine[-1] if mine else None
        p.update({"rxCount": len(mine), "lastVisit": last["patient"]["date"] if last else "", "lastDx": (last["dx"] or [""])[0] if last else "",
                  "nextFu": last["fu"]["date"] if last else "", "fuNote": last["fu"]["note"] if last else "", "sumV": 2})

    # Learned terms: the doctor's own library, ranked by how often each was used
    now = int(dt.datetime.now().timestamp() * 1000)
    use = collections.defaultdict(C)
    for r in rxs:
        for c in r["cc"]:
            use["cc"][c["t"]] += 1
        for k in ("dx", "ix", "adv"):
            for t in r[k]:
                use[k][t] += 1
        for m in r["meds"]:
            use["med"][m["name"]] += 1
        for x in r["proc"]:
            use["proc"][x["t"]] += 1
    lib_terms = {"cc": [(s["n"], s.get("c", 0)) for s in L["symptoms"] if not s.get("f")], "dx": [(x["n"], x.get("c", 0)) for x in L["diagnoses"]],
                 "ix": [(x["n"], x.get("c", 0)) for x in L["tests"]], "adv": [(x["n"], x.get("c", 0)) for x in L["advice"]],
                 "proc": [(x["n"], x.get("c", 0)) for x in L["procedures"]],
                 "med": [(med_name({"n": m["n"], "cat": m.get("cat")}, M), m.get("c", 0)) for m in L["medicines"]]}
    terms = {}
    for f, items in lib_terms.items():
        for t, c in items:
            t = tidy(t)
            n = max(int(c or 0), use[f][t])
            if t and n > 0 and len(t) <= 200:
                terms[f + "|" + norm(t)] = {"k": f + "|" + norm(t), "f": f, "t": t, "n": n, "last": now}
    for f, cnt in use.items():
        for t, n in cnt.items():
            k = f + "|" + norm(t)
            if t and k not in terms and len(t) <= 200:
                terms[k] = {"k": k, "f": f, "t": t, "n": n, "last": now}
    report["learned terms"] = len(terms)

    # Default dose per medicine: the old app's saved dose, else the dose last prescribed
    meddef = {}
    for m in L["medicines"]:
        dose = m.get("dose")
        if not dose or not m.get("c"):
            continue
        mm = convert_med({"n": m["n"], "cat": m.get("cat"), "comp": m.get("comp"), **dose}, M, count=False)
        meddef[norm(mm["name"])] = {"k": norm(mm["name"]), **{k: mm[k] for k in ("comp", "freq", "timing", "dur", "unit", "instr")}}
    for r in sorted(rxs, key=lambda r: r["patient"]["date"]):
        for m in r["meds"]:
            meddef[norm(m["name"])] = {"k": norm(m["name"]), **{k: m[k] for k in ("comp", "freq", "timing", "dur", "unit", "instr")}}
    report["default doses"] = len(meddef)

    # Templates: the old app's test panels and diet plans (and any visit templates)
    tname = {t["id"]: t["n"] for t in L["tests"]}
    templates = []
    for pn in L.get("panels", []):
        tests = [tname[i] for i in pn["tests"] if i in tname]
        if tests:
            templates.append({"id": "lg-" + str(pn["id"]), "name": M["panelNames"].get(pn["n"], "Tests " + pn["n"]), "ix": tests, "created": now})
    seen_plans = set()
    for pl in L.get("plans", []):
        if norm(pl["n"]) in seen_plans:
            continue
        seen_plans.add(norm(pl["n"]))
        adv = [f"{tidy(a)}: {tidy(b)}" if a and b else tidy(a or b) for a, b in pl.get("items", []) if a or b]
        if adv:
            templates.append({"id": "lg-" + str(pl["id"]), "name": "Plan: " + tidy(pl["n"]), "adv": adv, "created": now})
    for t in L.get("templates", []):
        templates.append({"id": "lg-" + str(t["id"]), "name": tidy(t["n"]), "created": now,
                          "cc": [{"t": tidy(c["n"]), "d": ""} for c in t.get("complaints", [])], "dx": [tidy(x["n"]) for x in t.get("diagnosis", [])],
                          "meds": [convert_med(m, M, count=False) for m in t.get("meds", [])], "ix": [tidy(x["n"]) for x in t.get("tests", [])], "adv": t.get("advice", [])})
    report["templates"] = len(templates)

    s = d.get("settings") or {}
    pre = C(re.match(r"[A-Za-z]*", p["uhid"]).group(0) for p in patients if p["uhid"]).most_common(1)
    nums = [int(m.group(1)) for p in patients for m in [re.match(r"[A-Za-z]*(\d+)$", p["uhid"])] if m]
    settings = {k: s[k] for k in ("name", "qual", "spec", "reg", "clinic", "address", "phone", "email") if s.get(k)}
    settings.update({"mode": "obg", "modeChosen": True, "idPrefix": pre[0][0] if pre else ""})

    backup = {
        "app": "clinicmate", "v": 1, "exported": dt.datetime.now().isoformat(timespec="seconds"), "source": "legacy-import",
        "patients": patients, "rx": rxs, "terms": list(terms.values()), "meddef": list(meddef.values()),
        "kv": [{"k": "settings", "v": settings}, {"k": "templates", "v": templates},
               {"k": "rxSeq", "v": len(seq_all)}, {"k": "ptSeq", "v": max(nums) if nums else 0}],
    }
    with open(out, "w", encoding="utf-8") as fh:
        json.dump(backup, fh, ensure_ascii=False, separators=(",", ":"))
    report["patients"], report["prescriptions"] = len(patients), len(rxs)
    for k, v in sorted(report.items()):
        print(f"{v:>7}  {k}")


if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    main(*sys.argv[1:])
