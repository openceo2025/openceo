import assert from "node:assert/strict";
import { test } from "node:test";

import {
  LiveAgentRefusedError,
  approveLivePlan,
  fingerprintPlan,
} from "./plan.ts";
import type { ApprovalGrant, LiveAgentPlan } from "./plan.ts";
import {
  LiveClaudeTransport,
  LiveTransportRefusedError,
  classify,
} from "./live.ts";
import { MODEL_RATES, RATES_CHECKED, costInCents } from "./pricing.ts";

/**
 * What has to be true before this adapter may spend money.
 *
 * Nothing here opens a socket. What these fix is the gate in front of the
 * socket: a plan bound to an approval, and an approval that cannot be moved,
 * replayed, or waited out (INV-010).
 */

const NOW = "2026-08-25T00:00:00.000Z";

const PLAN: LiveAgentPlan = {
  model: "claude-sonnet-5",
  costCeilingCents: 500,
  maximumTurns: 8,
  maximumOutputTokens: 8_000,
  runId: "run_demo_0001",
  companyId: "company_demo_01",
};

function grant(overrides: Partial<ApprovalGrant> = {}): ApprovalGrant {
  return {
    approvalId: "approval_demo_0001",
    approvedBy: "user_demo_0001",
    expiresAt: "2026-08-25T01:00:00.000Z",
    fingerprint: fingerprintPlan(PLAN),
    ...overrides,
  };
}

test("an approved plan carries its rates and its approval", () => {
  const approved = approveLivePlan(PLAN, grant(), NOW);
  assert.equal(approved.rates.model, "claude-sonnet-5");
  assert.equal(approved.approvalId, "approval_demo_0001");
  assert.equal(approved.approvedBy, "user_demo_0001");
});

test("an approval for one plan cannot be spent on another", () => {
  // The whole point of binding to a fingerprint. Approval for Haiku at fifty
  // cents must not become approval for Opus at fifty dollars (INV-010).
  const dearer: LiveAgentPlan = { ...PLAN, model: "claude-opus-5" };
  assert.throws(
    () => approveLivePlan(dearer, grant(), NOW),
    (error: unknown) =>
      error instanceof LiveAgentRefusedError &&
      error.code === "APPROVAL_FINGERPRINT_MISMATCH",
  );
});

test("raising the ceiling after approval invalidates it", () => {
  const richer: LiveAgentPlan = { ...PLAN, costCeilingCents: 50_000 };
  assert.throws(
    () => approveLivePlan(richer, grant(), NOW),
    (error: unknown) =>
      error instanceof LiveAgentRefusedError &&
      error.code === "APPROVAL_FINGERPRINT_MISMATCH",
  );
});

test("an approval is single use", () => {
  assert.throws(
    () => approveLivePlan(PLAN, grant({ usedAt: NOW }), NOW),
    (error: unknown) =>
      error instanceof LiveAgentRefusedError &&
      error.code === "APPROVAL_ALREADY_USED",
  );
});

test("an expired approval is not a slightly old approval", () => {
  assert.throws(
    () =>
      approveLivePlan(
        PLAN,
        grant({ expiresAt: "2026-08-24T23:59:59.999Z" }),
        NOW,
      ),
    (error: unknown) =>
      error instanceof LiveAgentRefusedError &&
      error.code === "APPROVAL_EXPIRED",
  );
});

test("a model with no verified rates cannot be planned", () => {
  const unpriced: LiveAgentPlan = { ...PLAN, model: "claude-latest" };
  assert.throws(
    () =>
      approveLivePlan(
        unpriced,
        grant({ fingerprint: fingerprintPlan(unpriced) }),
        NOW,
      ),
    (error: unknown) =>
      error instanceof LiveAgentRefusedError &&
      error.code === "MODEL_NOT_SUPPORTED",
  );
});

test("a ceiling of zero is refused before anything else is read", () => {
  const free: LiveAgentPlan = { ...PLAN, costCeilingCents: 0 };
  assert.throws(
    () =>
      approveLivePlan(free, grant({ fingerprint: fingerprintPlan(free) }), NOW),
    (error: unknown) =>
      error instanceof LiveAgentRefusedError &&
      error.code === "CEILING_NOT_POSITIVE",
  );
});

test("an approval nobody signed is not an approval", () => {
  assert.throws(
    () => approveLivePlan(PLAN, grant({ approvedBy: "  " }), NOW),
    (error: unknown) =>
      error instanceof LiveAgentRefusedError &&
      error.code === "APPROVAL_INCOMPLETE",
  );
});

test("the fingerprint is stable and covers what costs money", () => {
  assert.equal(fingerprintPlan(PLAN), fingerprintPlan({ ...PLAN }));
  for (const changed of [
    { ...PLAN, model: "claude-haiku-4-5" },
    { ...PLAN, costCeilingCents: 501 },
    { ...PLAN, maximumTurns: 9 },
    { ...PLAN, maximumOutputTokens: 8_001 },
    { ...PLAN, effort: "max" as const },
    { ...PLAN, runId: "run_demo_0002" },
    { ...PLAN, companyId: "company_other_01" },
  ]) {
    assert.notEqual(
      fingerprintPlan(changed),
      fingerprintPlan(PLAN),
      `${JSON.stringify(changed)} must not reuse the approval`,
    );
  }
});

test("the live transport refuses to exist without a key", () => {
  // A constructor that succeeds and fails on first use has already told its
  // caller it is wired up.
  assert.throws(
    () =>
      new LiveClaudeTransport({
        approved: approveLivePlan(PLAN, grant(), NOW),
        apiKey: "   ",
      }),
    LiveTransportRefusedError,
  );
});

test("the live transport will not send a model the approval did not name", async () => {
  const asked: unknown[] = [];
  const transport = new LiveClaudeTransport({
    approved: approveLivePlan(PLAN, grant(), NOW),
    apiKey: "test-key-not-real",
    client: {
      messages: {
        async create(body) {
          asked.push(body);
          return {};
        },
      },
    },
  });

  const refused = await transport.send({
    model: "claude-opus-5",
    maxOutputTokens: 100,
    system: "",
    messages: [],
    tools: [],
  });
  assert.deepEqual(refused, {
    kind: "failed",
    code: "PROVIDER_REQUEST_INVALID",
    retryable: false,
  });
  assert.deepEqual(asked, [], "nothing was sent, so nothing was billed");
});

test("a thrown provider error becomes a code and drops its text", async () => {
  // A provider message routinely quotes the request, which means the prompt,
  // and sometimes the credential (INV-008).
  const thrown = Object.assign(
    new Error("invalid x-api-key sk-ant-secret-1234 for model claude-sonnet-5"),
    { status: 401 },
  );
  const classified = classify(thrown);
  assert.deepEqual(classified, {
    code: "PROVIDER_NOT_AUTHORIZED",
    retryable: false,
  });
  assert.ok(!JSON.stringify(classified).includes("sk-ant"));
});

test("failures are read by status, and say which are worth retrying", () => {
  assert.deepEqual(classify({ status: 429 }), {
    code: "PROVIDER_RATE_LIMITED",
    retryable: true,
  });
  assert.deepEqual(classify({ status: 529 }), {
    code: "PROVIDER_OVERLOADED",
    retryable: true,
  });
  assert.deepEqual(classify({ status: 400 }), {
    code: "PROVIDER_REQUEST_INVALID",
    retryable: false,
  });
  assert.deepEqual(classify({ status: 503 }), {
    code: "PROVIDER_UNAVAILABLE",
    retryable: true,
  });
  assert.deepEqual(classify({ name: "AbortError" }), {
    code: "PROVIDER_CANCELLED",
    retryable: false,
  });
});

test("a response shaped in a way this build has not seen does not crash", async () => {
  // The provider is allowed to add block types and stop reasons. A new field
  // on their side must not take a run down on ours (INV-013).
  const transport = new LiveClaudeTransport({
    approved: approveLivePlan(PLAN, grant(), NOW),
    apiKey: "test-key-not-real",
    client: {
      messages: {
        async create() {
          return {
            model: "claude-sonnet-5",
            stop_reason: "quantum_entanglement",
            content: [
              { type: "cheese", flavour: "gouda" },
              { type: "text", text: "hello" },
            ],
            usage: { input_tokens: 12, output_tokens: "many" },
          };
        },
      },
    },
  });

  const result = await transport.send({
    model: "claude-sonnet-5",
    maxOutputTokens: 100,
    system: "",
    messages: [],
    tools: [],
  });
  assert.equal(result.kind, "turn");
  if (result.kind !== "turn") return;
  assert.equal(result.turn.stopReason, "unknown");
  assert.equal(result.turn.text, "hello");
  assert.equal(result.turn.usage.outputTokens, 0, "a bad count is not a count");
});

test("the rate card is dated, and every rate is a whole number of cents", () => {
  // INV-017: prices are verified at implementation time and written down. A
  // price in floating point is a price that eventually disagrees with itself.
  assert.match(RATES_CHECKED, /^\d{4}-\d{2}-\d{2}$/);
  for (const rates of Object.values(MODEL_RATES)) {
    for (const value of [
      rates.inputCentsPerMillion,
      rates.outputCentsPerMillion,
      rates.cacheReadCentsPerMillion,
      rates.cacheWriteCentsPerMillion,
    ]) {
      assert.ok(
        Number.isInteger(value),
        `${rates.model} has a fractional rate`,
      );
    }
  }
});

test("cost rounds up, so a long run cannot drift past its ceiling", () => {
  const sonnet = MODEL_RATES["claude-sonnet-5"];
  assert.ok(sonnet);
  assert.equal(
    costInCents(sonnet, {
      inputTokens: 1,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    }),
    1,
    "a fraction of a cent still costs a cent",
  );
});
