import assert from "node:assert/strict";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { reviewCloudPilot } from "../scripts/lib/cloud-readiness.mjs";

const example = JSON.parse(
  fs.readFileSync(
    new URL("../config/cloud-pilot.plan.json", import.meta.url),
    "utf8",
  ),
);

test("the real example exposes missing decisions and evidence without claiming deployment", () => {
  const result = reviewCloudPilot(example);
  assert.equal(result.reviewComplete, false);
  assert.equal(result.missingEvidence.length, 10);
  assert.equal(result.missingDecisions.length, 5);
  assert.equal(result.deployed, false);
  assert.equal(result.charged, false);
});

test("a pass from another revision is not evidence for this release", () => {
  const result = reviewCloudPilot({
    ...example,
    evidence: [
      {
        check: "budget-stop",
        result: "passed",
        source: "test-run-1",
        commit: "a".repeat(40),
        at: "2026-11-06T12:00:00.000Z",
      },
    ],
  });
  assert.ok(result.missingEvidence.includes("budget-stop"));
});

test("a complete review still asks for release review and performs no deployment", () => {
  const checks = reviewCloudPilot(example).missingEvidence;
  const result = reviewCloudPilot({
    ...example,
    decisions: {
      vps: "reviewed-target",
      domain: "reviewed-domain",
      provider: "reviewed-provider",
      monthlyBudget: "owner-set-ceiling",
      ownerRequest: "concrete-release-request",
    },
    evidence: checks.map((check) => ({
      check,
      result: "passed",
      source: "fixture-only",
      commit: example.sourceCommit,
      at: "2026-11-06T12:00:00.000Z",
    })),
  });
  assert.equal(result.reviewComplete, true);
  assert.equal(result.next, "owner-release-review");
  assert.equal(result.deployed, false);
});

test("unsafe pilot modes and credentials are refused", () => {
  for (const change of [
    { credentials: "shared-cli-login" },
    { desktop: "owner-pc" },
    { billing: "enabled" },
    { publication: "enabled" },
    { tenants: ["pilot-a", "pilot-a"] },
  ]) {
    assert.throws(() => reviewCloudPilot({ ...example, ...change }));
  }
});

test("duplicate, invalid and undated evidence is refused", () => {
  const item = {
    check: "budget-stop",
    result: "passed",
    source: "fixture",
    commit: example.sourceCommit,
    at: "2026-11-06T12:00:00.000Z",
  };
  for (const evidence of [
    [item, item],
    [{ ...item, at: "not-a-date" }],
    [{ ...item, check: "unrelated-test" }],
    [{ ...item, source: "" }],
  ]) {
    assert.throws(() => reviewCloudPilot({ ...example, evidence }));
  }
});

test("CLI reviews the checked-in plan without credentials or external services", () => {
  const run = spawnSync(
    process.execPath,
    ["scripts/cloud-readiness.mjs", "config/cloud-pilot.plan.json"],
    { cwd: new URL("..", import.meta.url), encoding: "utf8" },
  );
  assert.equal(run.status, 0, run.stderr);
  assert.equal(JSON.parse(run.stdout).next, "prepare-and-review");
});
