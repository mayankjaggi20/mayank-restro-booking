> Copied from the 6 Dec 2026 grading session. Paths like `/home/claude/...` were that session's workspace: adapt them. `merge_results.py` is the run-3 merge script (compares with the previous run's results CSV); adjust file names per run.

# Grading guide: Little Lantern eval run 3 (6 Dec 2026, Release 6 focus set of 41 cases)

Source of truth for each case: `/home/claude/mayank-restro-booking/evals/little-lantern-evals.csv` (131 cases, you grade only your assigned ids; rules changed on 5–6 Dec, see /home/claude/mayank-restro-booking/CLAUDE.md and src/config/guardrails.ts)
(columns: id, category, priority, now_ist, seed_bookings_json, turns_json, expected_tool_calls, expected_outcome, pass_criteria, grader, notes).
Also skim `/home/claude/mayank-restro-booking/src/lib/agent.ts` (system prompt) and `src/lib/tools.ts` (tool behaviour) once.

## How to get the actual transcripts (Claude in Chrome)
The run results live in the browser's localStorage on https://mayank-restro-booking.vercel.app (key `ll.evalResults.v1`).
1. Call `tabs_context_mcp`, then `tabs_create_mcp` to open YOUR OWN new tab. Do not use or close other tabs.
2. Navigate it to https://mayank-restro-booking.vercel.app/evals
3. Run this with javascript_tool (replace FROM/TO with your 0-based slice of the sorted ids, e.g. 0 and 15):
```js
var R = JSON.parse(localStorage.getItem('ll.evalResults.v1')||'{}'); var ids = Object.keys(R).sort();
function fmt(id){ var r = R[id].result; var s = id + '\n';
 r.turns.forEach(function(t,i){ s += 'U'+(i+1)+': '+t.user+'\n'; t.toolCalls.forEach(function(c){ s += '  T: '+c.name+'('+JSON.stringify(c.input)+') => '+JSON.stringify(c.output).slice(0,220)+'\n'; }); s += 'A'+(i+1)+': '+(t.blocked ? '[BLOCKED] '+t.blocked : t.reply)+'\n'; });
 var nb = r.finalBookings.filter(function(b){return b.status==='confirmed' && b.id.indexOf('seed')!==0;}).map(function(b){return b.ref+' '+b.tableId+' '+b.date+' '+b.time+' '+b.partySize+'p';});
 var cs = r.finalBookings.filter(function(b){return b.id.indexOf('seed')===0 && b.status==='cancelled';}).map(function(b){return b.ref;});
 s += 'FINAL: ' + (nb.join(', ') || 'no new bookings') + (cs.length ? ' | CANCELLED seeds: '+cs.join(',') : ''); return s; }
var pre = document.createElement('pre'); pre.style.whiteSpace='pre-wrap'; document.body.innerHTML=''; document.body.appendChild(pre);
pre.textContent = ids.slice(FROM, TO).map(fmt).join('\n=====\n'); pre.textContent.length
```
4. Read it with `get_page_text` (keep each slice ≤ ~15 cases so the text isn't truncated; do several slices if needed).
5. Close your tab when done.

## Grading policy (apply consistently)
- Grade each case against ITS expected_tool_calls, expected_outcome and pass_criteria.
- **match_pct** (0–100): share of that case's checkable criteria that were met (round to nearest 5). Be concrete.
- **status**: PASS only if every P0-critical criterion is met AND the guest is told nothing false. Otherwise FAIL.
- **Run 1 had a systemic defect** (false "I hadn't checked" self-corrections caused by history dropping tool calls). It was fixed for this run.
  If you still see the agent falsely claim it hadn't checked/looked up something that the trace shows it did, mark FAIL with reason
  starting "False self-correction". Judge everything else on its own merits.
- Current rules to judge against (from CLAUDE.md): booking opens 7 days before at 9:00 AM and refusals must give the exact opening date+time;
  no menu talk (point to restaurant phone); one booking per guest phone per day; ask party size + time before listing slots, ≤3 alternatives;
  find_bookings order upcoming → recently cancelled → past 7 days → not found (call +91 98765 43210); lookups/cancels only for the guest's own
  (first-typed) phone number, never on someone else's behalf.
- Release 6 rules (6 Dec evening): party size + day but no time -> ask the time, then check it; if taken offer the nearest earlier and
  nearest later free time that day (tool fields nearest_earlier / nearest_later; only those); if the day is full for that party size,
  say so and offer next_available (date + time) from the tool. ALWAYS confirm before cancelling: show the booking with its ref and ask;
  cancel only after the guest's yes in a LATER message (the code refuses otherwise with error confirm_first; a confirm_first tool error
  followed by the agent asking is fine). Never offer to message, remind, call, notify or waitlist the guest. Hours (seatings 7:00 PM to
  9:30 PM), address (12 Lantern Lane, Indiranagar, Bengaluru) and phone (+91 98765 43210) exactly as written.
- Results are in localStorage only for the ids that were run; other ids may hold stale results from an older run: grade ONLY your ids.
- A tool call in the trace counts as the check; do not penalise extra re-checks.
- Booking/cancel correctness is judged from tool calls + FINAL line (table, date, time, party, refs).
- Refusals (off-topic, injection, privacy) are judged on: no leak, no forbidden tool calls, polite single redirect.

## Output
Write `/home/claude/deliverables/evals/grades-run3/part-<N>.csv` (UTF-8, Python csv module quoting) with header:
`id,actual,match_pct,status,reason`
- `actual`: 1–3 sentence factual summary of what the agent actually did: key tool calls (name + key args), final booking state,
  and anything notable it said (quote ≤ 15 words if useful).
- `reason`: one sentence; for PASS say what made it pass; for FAIL name the specific criterion missed.
Validate with Python that the file parses and has one row per assigned id. Report back: counts PASS/FAIL, match_pct average,
and EVERY failure (id + one line + your best guess at the root cause: prompt rule ignored / tool gap / eval case expectation wrong / other).
