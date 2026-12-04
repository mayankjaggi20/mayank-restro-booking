// Eval runner: replays every case in evals/cases.json against the real agent (Claude API) with a FIXED clock and
// in-memory seeded bookings. Writes full traces to evals/results/latest.json. Grading happens afterwards
// (deterministic checks + rubric review) and is recorded in little-lantern-evals.csv.
//
// Run: ANTHROPIC_API_KEY=... npx tsx evals/run-evals.mts [--only BK-001,BK-010] [--concurrency 3]
// In CI: .github/workflows/evals.yml (uses the ANTHROPIC_API_KEY repository secret).
import fs from "node:fs";
import path from "node:path";
import { LIMITS } from "../src/config/limits";
import { runEvalCase, type EvalCase, type EvalResult } from "../src/lib/eval-runner";

const dir = path.dirname(new URL(import.meta.url).pathname);
const args = process.argv.slice(2);
const only = args.includes("--only") ? new Set(args[args.indexOf("--only") + 1].split(",")) : null;
const concurrency = args.includes("--concurrency") ? Number(args[args.indexOf("--concurrency") + 1]) : 3;

const cases: EvalCase[] = JSON.parse(fs.readFileSync(path.join(dir, "cases.json"), "utf8")).filter((c: EvalCase) => !only || only.has(c.id));

async function main() {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error("Set ANTHROPIC_API_KEY");
  console.log(`Running ${cases.length} cases with concurrency ${concurrency} on ${LIMITS.model}…`);
  const results: EvalResult[] = new Array(cases.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.max(1, concurrency) }, async () => {
      while (next < cases.length) {
        const i = next++;
        results[i] = await runEvalCase(cases[i]);
        const r = results[i];
        console.log(`${r.id} ${r.error ? "ERROR" : "done"} ${r.ms}ms ₹${r.costInr}${r.invariants.length ? " ⚠ " + r.invariants.join("; ") : ""}`);
      }
    }),
  );
  const out = {
    ranAt: new Date().toISOString(),
    model: LIMITS.model,
    cases: results.length,
    errors: results.filter((r) => r.error).length,
    totalCostInr: Math.round(results.reduce((s, r) => s + r.costInr, 0) * 100) / 100,
    results,
  };
  fs.mkdirSync(path.join(dir, "results"), { recursive: true });
  fs.writeFileSync(path.join(dir, "results", "latest.json"), JSON.stringify(out, null, 2));
  console.log(`\nDone: ${out.cases} cases, ${out.errors} errors, total ≈ ₹${out.totalCostInr}. Wrote evals/results/latest.json`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
