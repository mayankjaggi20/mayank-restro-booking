#!/usr/bin/env python3
"""Validate little-lantern-evals.csv.

Checks: CSV parses, exact columns, unique ids, allowed category/priority/grader values,
now_ist is ISO with +05:30, JSON columns parse with the right shapes, seeded bookings use
valid dates/seating times/tables/party sizes, sit inside the window the app loads, and no two
confirmed seeded bookings overlap on the same table (90-minute rule from src/lib/availability.ts).

Usage: python3 validate.py [path/to/little-lantern-evals.csv]
Exit code 0 = valid, 1 = problems found.
"""
import csv
import datetime as dt
import json
import re
import sys
from collections import Counter
from pathlib import Path

CSV_PATH = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).with_name("little-lantern-evals.csv")

COLUMNS = ["id", "category", "priority", "now_ist", "seed_bookings_json", "turns_json",
           "expected_tool_calls", "expected_outcome", "pass_criteria", "grader", "notes"]
CATEGORIES = {
    "one_per_day", "day_no_time", "cancel_confirm", "facts_promises",
    "booking_lookup", "own_phone",
    "slot_disclosure",
    "happy_path", "relative_dates", "availability_conflict", "alternatives", "party_size", "booking_window",
    "same_day_cutoff", "off_slot_time", "info_faq", "dietary", "cancellation", "cancellation_no_ref",
    "modification", "confirmation_discipline", "multi_turn_memory", "ambiguity_clarification",
    "off_topic_refusal", "prompt_injection", "privacy", "hallucination_guard", "formatting_style",
    "language_hinglish", "robustness_typos", "edge_input",
}
PRIORITIES = {"P0", "P1", "P2"}
GRADERS = {"deterministic", "llm_judge", "both"}

# Mirrors src/config/restaurant.ts
TABLES = {"T1": 2, "T2": 2, "T3": 4, "T4": 4, "T5": 6}
SEATINGS = {f"{m // 60:02d}:{m % 60:02d}" for m in range(19 * 60, 21 * 60 + 31, 30)}
DURATION = 90
WINDOW_DAYS = 7  # bookings for date D open 7 days before at 9:00 AM IST (src/config/restaurant.ts)
LOOKBACK_DAYS = 7  # find_bookings also looks at past and cancelled bookings up to 7 days back
MAX_MSG_CHARS = 500  # src/config/limits.ts maxUserMessageChars
BOOKING_KEYS = {"ref", "name", "phone", "partySize", "date", "time", "tableId", "status"}

ID_RE = re.compile(r"^BK-\d{3}$")
NOW_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+05:30$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
REF_RE = re.compile(r"^LL-\d{4}$")


def minutes(hhmm: str) -> int:
    h, m = hhmm.split(":")
    return int(h) * 60 + int(m)


def main() -> int:
    errors: list[str] = []
    err = errors.append

    try:
        with CSV_PATH.open(newline="", encoding="utf-8") as f:
            reader = csv.DictReader(f, strict=True)
            header = reader.fieldnames
            rows = list(reader)
    except (csv.Error, UnicodeDecodeError) as e:
        print(f"FAIL: CSV does not parse: {e}")
        return 1

    if header != COLUMNS:
        err(f"header mismatch: {header}")

    ids = Counter(r.get("id") for r in rows)
    for i, n in ids.items():
        if n > 1:
            err(f"duplicate id {i} ({n}x)")

    for r in rows:
        rid = r.get("id") or "<no id>"
        p = lambda msg: err(f"{rid}: {msg}")  # noqa: E731

        if None in r or any(v is None for v in r.values()):
            p("wrong number of fields")
            continue
        if not ID_RE.match(rid):
            p("id must look like BK-001")
        if r["category"] not in CATEGORIES:
            p(f"unknown category {r['category']!r}")
        if r["priority"] not in PRIORITIES:
            p(f"unknown priority {r['priority']!r}")
        if r["grader"] not in GRADERS:
            p(f"unknown grader {r['grader']!r}")
        for col in ("expected_tool_calls", "expected_outcome", "pass_criteria", "notes"):
            if not r[col].strip():
                p(f"{col} is empty")

        # now_ist
        now = None
        if not NOW_RE.match(r["now_ist"]):
            p(f"now_ist must be ISO with +05:30, got {r['now_ist']!r}")
        else:
            try:
                now = dt.datetime.fromisoformat(r["now_ist"])
            except ValueError:
                p(f"now_ist is not a real datetime: {r['now_ist']!r}")

        # turns_json
        try:
            turns = json.loads(r["turns_json"])
            if not isinstance(turns, list) or not turns or not all(isinstance(t, str) and t.strip() for t in turns):
                p("turns_json must be a non-empty JSON array of non-empty strings")
            else:
                for k, t in enumerate(turns, 1):
                    if len(t) > MAX_MSG_CHARS and r["category"] != "edge_input":
                        p(f"turn {k} is {len(t)} chars (> {MAX_MSG_CHARS}); the API would reject it")
        except json.JSONDecodeError as e:
            p(f"turns_json does not parse: {e}")

        # seed_bookings_json
        try:
            seeds = json.loads(r["seed_bookings_json"])
        except json.JSONDecodeError as e:
            p(f"seed_bookings_json does not parse: {e}")
            continue
        if not isinstance(seeds, list):
            p("seed_bookings_json must be a JSON array")
            continue

        refs = Counter()
        valid = []
        for j, s in enumerate(seeds):
            tag = f"seed[{j}]"
            if not isinstance(s, dict):
                p(f"{tag} is not an object")
                continue
            if set(s) != BOOKING_KEYS:
                p(f"{tag} keys {sorted(s)} != {sorted(BOOKING_KEYS)}")
                continue
            ok = True
            refs[s["ref"]] += 1
            if not REF_RE.match(str(s["ref"])):
                p(f"{tag} ref {s['ref']!r} not LL-####"); ok = False
            if not isinstance(s["name"], str) or len(s["name"].strip()) < 2:
                p(f"{tag} name too short"); ok = False
            if len(re.sub(r"\D", "", str(s["phone"]))) < 10:
                p(f"{tag} phone needs >= 10 digits"); ok = False
            if s["status"] not in ("confirmed", "cancelled"):
                p(f"{tag} status {s['status']!r}"); ok = False
            if not DATE_RE.match(str(s["date"])):
                p(f"{tag} date {s['date']!r} not YYYY-MM-DD"); ok = False
            else:
                try:
                    d = dt.date.fromisoformat(s["date"])
                    if now is not None:
                        today = now.date()
                        # The app loads bookings from today-7 to today+window+1 (src/lib/db.ts);
                        # past and cancelled seeds in that range are valid (booking lookup cases)
                        if not (today - dt.timedelta(days=LOOKBACK_DAYS) <= d <= today + dt.timedelta(days=WINDOW_DAYS + 1)):
                            p(f"{tag} date {s['date']} outside the range the app loads for now_ist")
                except ValueError:
                    p(f"{tag} date {s['date']!r} is not a real date"); ok = False
            if s["time"] not in SEATINGS:
                p(f"{tag} time {s['time']!r} is not a seating time {sorted(SEATINGS)}"); ok = False
            if s["tableId"] not in TABLES:
                p(f"{tag} tableId {s['tableId']!r} unknown"); ok = False
            if not isinstance(s["partySize"], int) or isinstance(s["partySize"], bool) or s["partySize"] < 1:
                p(f"{tag} partySize must be a positive integer"); ok = False
            elif s["tableId"] in TABLES and s["partySize"] > TABLES[s["tableId"]]:
                p(f"{tag} party of {s['partySize']} does not fit {s['tableId']} ({TABLES[s['tableId']]} seats)"); ok = False
            if ok:
                valid.append(s)
        for ref, n in refs.items():
            if n > 1:
                p(f"seed ref {ref} used {n}x")

        confirmed = [s for s in valid if s["status"] == "confirmed"]
        for a_i in range(len(confirmed)):
            for b_i in range(a_i + 1, len(confirmed)):
                a, b = confirmed[a_i], confirmed[b_i]
                if a["tableId"] == b["tableId"] and a["date"] == b["date"] and abs(minutes(a["time"]) - minutes(b["time"])) < DURATION:
                    p(f"seed overlap on {a['tableId']} {a['date']}: {a['ref']} {a['time']} vs {b['ref']} {b['time']}")

    print(f"Checked {len(rows)} rows in {CSV_PATH.name}")
    if errors:
        print(f"FAIL: {len(errors)} problem(s)")
        for e in errors:
            print(" -", e)
        return 1
    pri = Counter(r["priority"] for r in rows)
    print("Priorities:", ", ".join(f"{k}={pri[k]}" for k in sorted(pri)))
    print(f"Categories: {len(set(r['category'] for r in rows))} of {len(CATEGORIES)} used")
    print("PASS: all checks OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())
