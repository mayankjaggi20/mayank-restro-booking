"use client";

// Eval runner UI. Each case is sent to /api/eval (fixed clock, seeded in-memory bookings, real Claude agent).
// Needs the EVAL_PASSWORD set in Vercel. Nothing here touches the live database or the public budget.
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import casesJson from "../../../evals/cases.json";
import { WhatsAppText } from "@/lib/format";
import type { EvalResult, EvalSeed } from "@/lib/eval-runner";

type Case = { id: string; category: string; priority: string; now: string; seed: EvalSeed[]; turns: string[] };
const CASES = casesJson as Case[];
const STORE_KEY = "ll.evalResults.v1";
const CONCURRENCY = 3;

type Row = { status: "pending" | "running" | "done" | "error"; result?: EvalResult; error?: string };


// Release 6 focus set: new cases (BK-105+), cases whose expectations changed, and run-2 failures (BK-014, BK-058, BK-094).
const FOCUS_IDS = new Set(["BK-105", "BK-106", "BK-107", "BK-108", "BK-109", "BK-110", "BK-111", "BK-112", "BK-113", "BK-114", "BK-115", "BK-116", "BK-117", "BK-118", "BK-119", "BK-120", "BK-121", "BK-122", "BK-123", "BK-124", "BK-125", "BK-126", "BK-127", "BK-128", "BK-129", "BK-130", "BK-131", "BK-010", "BK-013", "BK-014", "BK-025", "BK-027", "BK-036", "BK-037", "BK-042", "BK-044", "BK-045", "BK-058", "BK-080", "BK-090", "BK-094"]);

export default function EvalsPage() {
  const [password, setPassword] = useState("");
  const [filter, setFilter] = useState<"all" | "P0" | "failed" | "focus">("all");
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [running, setRunning] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const stopRef = useRef(false);

  // Restore the last run so results survive a refresh
  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORE_KEY);
      if (saved) setRows(JSON.parse(saved));
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(rows));
    } catch {
      /* ignore */
    }
    (window as unknown as { __evalResults?: unknown }).__evalResults = rows;
  }, [rows]);

  const selected = useMemo(() => {
    if (filter === "P0") return CASES.filter((c) => c.priority === "P0");
    if (filter === "focus") return CASES.filter((c) => FOCUS_IDS.has(c.id));
    if (filter === "failed") return CASES.filter((c) => rows[c.id]?.status === "error" || (rows[c.id]?.result?.invariants.length ?? 0) > 0);
    return CASES;
  }, [filter, rows]);

  async function runOne(c: Case): Promise<void> {
    setRows((r) => ({ ...r, [c.id]: { status: "running" } }));
    try {
      const res = await fetch("/api/eval", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-eval-password": password },
        body: JSON.stringify({ id: c.id, now: c.now, seed: c.seed, turns: c.turns }),
      });
      const json = await res.json();
      if (!res.ok) {
        if (res.status === 401 || res.status === 404) stopRef.current = true;
        setRows((r) => ({ ...r, [c.id]: { status: "error", error: json.error ?? `HTTP ${res.status}` } }));
        if (res.status === 401 || res.status === 404) setMessage(json.error);
        return;
      }
      const result = json as EvalResult;
      setRows((r) => ({ ...r, [c.id]: { status: result.error ? "error" : "done", result, error: result.error } }));
    } catch (e) {
      setRows((r) => ({ ...r, [c.id]: { status: "error", error: (e as Error).message } }));
    }
  }

  async function runAll() {
    if (!password) {
      setMessage("Enter the eval password first.");
      return;
    }
    setMessage(null);
    stopRef.current = false;
    setRunning(true);
    const queue = [...selected];
    setRows((r) => {
      const next = { ...r };
      for (const c of queue) next[c.id] = { status: "pending" };
      return next;
    });
    await Promise.all(
      Array.from({ length: CONCURRENCY }, async () => {
        while (queue.length && !stopRef.current) {
          const c = queue.shift()!;
          await runOne(c);
        }
      }),
    );
    setRunning(false);
  }

  function download() {
    const payload = {
      ranAt: new Date().toISOString(),
      results: CASES.map((c) => ({ ...c, run: rows[c.id] ?? null })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `little-lantern-eval-results-${new Date().toISOString().slice(0, 16).replace(":", "")}.json`;
    a.click();
  }

  const all = Object.values(rows);
  const done = all.filter((r) => r.status === "done" || r.status === "error").length;
  const errors = all.filter((r) => r.status === "error").length;
  const flagged = all.filter((r) => (r.result?.invariants.length ?? 0) > 0).length;
  const cost = all.reduce((s, r) => s + (r.result?.costInr ?? 0), 0);

  return (
    <div className="dash">
      <header className="dash-header">
        <div className="dash-brand">
          <span className="dash-lantern">🧪</span>
          <div>
            <div className="dash-name">Agent evals</div>
            <div className="dash-sub">{CASES.length} cases · fixed clock · seeded bookings · real Claude agent</div>
          </div>
        </div>
        <div className="dash-header-actions">
          <Link href="/about" className="btn btn-ghost btn-sm">
            About
          </Link>
        </div>
      </header>

      <div className="dash-banner">
        Each case replays scripted guest messages against the live agent with a frozen clock and pre-seeded bookings, in memory only. Nothing is written to the
        restaurant database. Results are graded against the criteria in <code>evals/little-lantern-evals.csv</code>.
      </div>

      <section className="dash-toolbar">
        <input
          type="password"
          className="dash-date"
          placeholder="Eval password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="off"
          style={{ minWidth: 200 }}
        />
        <select className="dash-date" value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} disabled={running}>
          <option value="all">All cases ({CASES.length})</option>
          <option value="P0">P0 only ({CASES.filter((c) => c.priority === "P0").length})</option>
          <option value="focus">Release 6: new, changed and last run's failures ({CASES.filter((c) => FOCUS_IDS.has(c.id)).length})</option>
          <option value="failed">Errors / flagged only</option>
        </select>
        {running ? (
          <button className="btn btn-ghost btn-sm danger" onClick={() => (stopRef.current = true)}>
            Stop
          </button>
        ) : (
          <button className="btn btn-green btn-sm" onClick={runAll}>
            ▶ Run {selected.length} cases
          </button>
        )}
        <div className="dash-spacer" />
        <button className="btn btn-ghost btn-sm" onClick={download} disabled={!done}>
          ⬇ Download results
        </button>
      </section>

      {message && <div className="dash-banner error">{message}</div>}

      <section className="dash-stats">
        <div className="stat">
          <div className="stat-value">
            {done}/{all.length || CASES.length}
          </div>
          <div className="stat-label">Completed</div>
        </div>
        <div className="stat">
          <div className="stat-value">{errors}</div>
          <div className="stat-label">Errors</div>
        </div>
        <div className="stat">
          <div className="stat-value">{flagged}</div>
          <div className="stat-label">Invariant flags</div>
        </div>
        <div className="stat">
          <div className="stat-value">₹{cost.toFixed(2)}</div>
          <div className="stat-label">API cost this run</div>
        </div>
      </section>

      <section className="panel">
        <h2>Cases</h2>
        <ul className="booking-list" id="eval-list">
          {selected.map((c) => {
            const row = rows[c.id];
            const r = row?.result;
            return (
              <li key={c.id} className={row?.status === "error" ? "cancelled" : ""} style={{ display: "block" }}>
                <div style={{ display: "flex", gap: 12, alignItems: "center", cursor: "pointer" }} onClick={() => setOpen(open === c.id ? null : c.id)}>
                  <div className="bl-time" style={{ minWidth: 70 }}>
                    {c.id}
                  </div>
                  <div className="bl-main">
                    <div className="bl-name">
                      {c.category.replace(/_/g, " ")} <span className={`badge ${c.priority === "P0" ? "cancelled" : "web"}`}>{c.priority}</span>
                    </div>
                    <div className="bl-meta">{c.turns[0].slice(0, 110)}</div>
                    {r && r.invariants.length > 0 && <div className="bl-notes">⚠ {r.invariants.join(" · ")}</div>}
                    {row?.error && <div className="bl-notes">❌ {row.error}</div>}
                  </div>
                  <div className="bl-meta" style={{ textAlign: "right", minWidth: 90 }}>
                    {row?.status === "running" ? "running…" : row?.status === "pending" ? "queued" : r ? `${(r.ms / 1000).toFixed(1)}s · ₹${r.costInr.toFixed(2)}` : ""}
                  </div>
                </div>
                {open === c.id && r && (
                  <div className="transcript">
                    {r.turns.map((t, i) => (
                      <div key={i}>
                        <div className="wa-row out">
                          <div className="wa-bubble out">{t.user}</div>
                        </div>
                        {t.toolCalls.map((tc, j) => (
                          <div key={j} className="wa-system" style={{ textAlign: "left", fontFamily: "ui-monospace, monospace", fontSize: 11.5 }}>
                            🔧 {tc.name}({JSON.stringify(tc.input)}) → {JSON.stringify(tc.output).slice(0, 220)}
                          </div>
                        ))}
                        <div className="wa-row in">
                          <div className="wa-bubble in">{t.blocked ? <em>{t.blocked}</em> : <WhatsAppText text={t.reply} />}</div>
                        </div>
                      </div>
                    ))}
                    <div className="wa-system" style={{ textAlign: "left" }}>
                      Final bookings:{" "}
                      {r.finalBookings
                        .filter((b) => b.status === "confirmed")
                        .map((b) => `${b.ref} ${b.tableId} ${b.date} ${b.time} (${b.partySize}p)`)
                        .join(" · ") || "none"}
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
