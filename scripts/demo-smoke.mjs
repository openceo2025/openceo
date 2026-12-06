import process from "node:process";
import { runSlice } from "../apps/api/src/slice/scenario.ts";

/**
 * One command that demonstrates the offline vertical slice.
 *
 * It exists so that "does this work" has an answer shorter than reading a test
 * file. It runs the real boundary, the real application service, the real
 * workflow decisions, and the two fakes, and prints what came out.
 *
 * It reaches no network, needs no database, no workflow engine, no model, and
 * no credential. If this command needs any of those to pass, something has been
 * wired that `INV-018` says must not be.
 */

const SCENARIOS = [
  { scenario: "success", expect: "completed" },
  { scenario: "approval-required", expect: "completed" },
  { scenario: "approval-rejected", expect: "failed" },
  { scenario: "agent-failure", expect: "failed" },
];

const failures = [];

for (const { scenario, expect } of SCENARIOS) {
  const trace = await runSlice(scenario);
  const status = trace.workflow?.status ?? "not_started";
  const ok = status === expect;
  if (!ok) {
    failures.push(`${scenario}: expected ${expect}, got ${status}`);
  }
  console.log(
    `${ok ? "ok  " : "FAIL"} ${scenario.padEnd(18)} ` +
      `status=${status.padEnd(10)} ` +
      `events=${String(trace.events.length).padStart(2)} ` +
      `artifact=${trace.artifactProduced ? "yes" : "no"}`,
  );
}

// The one thing no scenario may ever do: claim a publication nobody confirmed.
for (const { scenario } of SCENARIOS) {
  const trace = await runSlice(scenario);
  if (trace.events.some((event) => event.eventType === "release.published")) {
    failures.push(`${scenario}: emitted release.published`);
  }
}

if (failures.length > 0) {
  console.error(`\nSmoke run failed (${failures.length}):`);
  for (const failure of failures) {
    console.error(`- ${failure}`);
  }
  process.exit(1);
}

console.log(
  "\nOffline slice reached command -> run -> events -> artifact with no network, no credential, and no provider.",
);
