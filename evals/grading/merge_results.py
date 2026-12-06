"""Merge run-2 grades into the results CSV with a comparison to run 1.

Columns: id, category, priority, test_input, expected, actual, match_pct, status, reason,
         run1_status, run1_match_pct, change, case_note
change = fixed | regressed | still passing | still failing | new case
case_note = "expectations rewritten for new rules" when the case's criteria changed between runs.
"""
import csv, glob, json, os
from collections import Counter, defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = "/home/claude/mayank-restro-booking/evals"
cases = {r["id"]: r for r in csv.DictReader(open(os.path.join(REPO, "little-lantern-evals.csv"), encoding="utf-8"))}
import subprocess
old_csv = subprocess.run(["git","-C","/home/claude/mayank-restro-booking","show","ae27ac0:evals/little-lantern-evals.csv"],capture_output=True,text=True).stdout
import io
old_cases = {r["id"]: r for r in csv.DictReader(io.StringIO(old_csv))}  # run-2 version (104)
run1 = {r["id"]: r for r in csv.DictReader(open(os.path.join(HERE, "little-lantern-eval-results-run2.csv"), encoding="utf-8"))}

grades = {}
for p in sorted(glob.glob(os.path.join(HERE, "grades-run3", "part-*.csv"))):
    for r in csv.DictReader(open(p, encoding="utf-8")):
        grades[r["id"].strip()] = r
cases = {k: v for k, v in cases.items() if k in grades}
missing = [i for i in grades if i not in cases]
if missing:
    raise SystemExit(f"Missing grades for: {missing}")

def changed(cid):
    o = old_cases.get(cid)
    if not o:
        return False
    c = cases[cid]
    return any(o[k] != c[k] for k in ("turns_json", "seed_bookings_json", "expected_tool_calls", "expected_outcome", "pass_criteria", "now_ist"))

rows = []
for cid, c in cases.items():
    g = grades[cid]
    turns = json.loads(c["turns_json"])
    seeds = json.loads(c["seed_bookings_json"])
    test_input = " → ".join(f"[{i + 1}] {t}" for i, t in enumerate(turns))
    test_input += f"  (clock {c['now_ist']}" + (f"; {len(seeds)} existing booking(s))" if seeds else ")")
    status = g["status"].strip().upper()
    r1 = run1.get(cid)
    if not r1:
        change = "new case"
    else:
        a, b = r1["status"], status
        change = "still passing" if a == b == "PASS" else "still failing" if a == b == "FAIL" else "fixed" if b == "PASS" else "regressed"
    rows.append({
        "id": cid, "category": c["category"], "priority": c["priority"], "test_input": test_input,
        "expected": f"Tools: {c['expected_tool_calls']} | Outcome: {c['expected_outcome']}",
        "actual": g["actual"].strip(), "match_pct": int(round(float(g["match_pct"]))), "status": status, "reason": g["reason"].strip(),
        "run2_status": r1["status"] if r1 else "", "run2_match_pct": r1["match_pct"] if r1 else "",
        "change": change, "case_note": "expectations rewritten for new rules" if changed(cid) else "",
    })

cols = list(rows[0].keys())
out = os.path.join(HERE, "little-lantern-eval-results-run3.csv")
with open(out, "w", newline="", encoding="utf-8") as f:
    w = csv.DictWriter(f, fieldnames=cols); w.writeheader(); w.writerows(rows)

n = len(rows); passed = sum(r["status"] == "PASS" for r in rows)
print(f"Wrote {out}")
print(f"Run 2: {passed}/{n} PASS ({passed/n:.0%}), avg match {sum(r['match_pct'] for r in rows)/n:.0f}%")
pri = defaultdict(Counter)
for r in rows: pri[r["priority"]][r["status"]] += 1
for p in sorted(pri): t = sum(pri[p].values()); print(f"  {p}: {pri[p]['PASS']}/{t} ({pri[p]['PASS']/t:.0%})")
same = [r for r in rows if r["run2_status"]]
s1 = sum(r["run2_status"] == "PASS" for r in same); s2 = sum(r["status"] == "PASS" for r in same)
print(f"Cases also in run 2: {len(same)}: run 2 {s1} pass → run 3 {s2} pass")
print("Change:", dict(Counter(r["change"] for r in rows)))
for r in rows:
    if r["status"] == "FAIL":
        print(f"FAIL {r['id']} [{r['category']}/{r['priority']}] ({r['change']}{', case rewritten' if r['case_note'] else ''}): {r['reason'][:170]}")
for r in rows:
    if r["change"] == "regressed":
        print(f"REGRESSED {r['id']}: {r['reason'][:170]}")
