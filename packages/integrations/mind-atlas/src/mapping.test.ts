import assert from "node:assert/strict";
import { test } from "node:test";

import { decodeRuntimeEvent } from "@openceo/contracts";

import { RunTranslation, employmentOf, readManifest } from "./mapping.ts";
import type { RunManifest, WireEnvelope } from "./mapping.ts";

/**
 * The translation, fixed.
 *
 * Every run here is written by hand in the shape Mind Atlas's bridge uses. The
 * text inside it is deliberately loud — a fake key, a fake prompt — so that a
 * translation which leaked content would fail on a string search rather than
 * pass unnoticed (INV-016).
 */

const RUN_ID = "5581f4f5-245c-45c3-a4db-ad41ff853aa4";
// A canary rather than anything shaped like a real key: the repository refuses
// to hold credential-shaped strings, even fake ones.
const SECRET = "LEAK-CANARY-7f3a9c2e";
const PROMPT = "PRIVATE PROMPT ABOUT A CUSTOMER";

function manifest(overrides: Record<string, unknown> = {}): RunManifest {
  const read = readManifest({
    runId: RUN_ID,
    provider: "claude",
    status: "completed",
    model: "claude-opus-5",
    effort: "max",
    authMode: "subscription",
    requestNodeId: "node-request-1786759182227-08685ef6",
    createdAt: "2026-08-15T01:59:42.559Z",
    completedAt: "2026-08-15T02:00:18.023Z",
    ...overrides,
  });
  assert.ok(read);
  return read;
}

let at = 0;
function event(kind: string, fields: Record<string, unknown> = {}) {
  at += 1;
  return {
    schemaVersion: 1,
    eventId: `ma-evt-${String(at)}`,
    sequence: at,
    runId: RUN_ID,
    provider: "claude",
    route: "claude-stream-json",
    createdAt: new Date(
      Date.parse("2026-08-15T01:59:43.000Z") + at * 100,
    ).toISOString(),
    kind,
    ...fields,
  };
}

function aWholeRun() {
  at = 0;
  return [
    event("lifecycle", { status: "starting" }),
    event("lifecycle", { status: "session", session: { id: "x" } }),
    event("lifecycle", { status: "running" }),
    event("reasoning_summary", { delta: `${PROMPT} thinking` }),
    event("reasoning_summary", { delta: "more thinking" }),
    event("message_delta", { delta: `Here is ${SECRET}` }),
    event("message_delta", { delta: "and more" }),
    event("tool_started", {
      tool: "Read",
      detail: `{"file":"C:/secret/${SECRET}.txt"}`,
    }),
    event("tool_started", { tool: "Read", detail: "{}" }),
    event("file_change", { changes: [{ path: `C:/work/${SECRET}.ts` }] }),
    event("command_started", {
      command: `curl -H "x-api-key: ${SECRET}"`,
      cwd: "C:/work",
    }),
    event("command_output", { chunk: SECRET }),
    event("command_completed", { exitCode: 0, output: SECRET }),
    event("usage_updated", { usage: { costUsd: 0.42 } }),
    event("message_completed", { text: `${PROMPT} final answer` }),
    event("lifecycle", { status: "completed", final: { text: SECRET } }),
    event("message_delta", { delta: "after the end" }),
  ];
}

function translateAll(
  translation: RunTranslation,
  events: readonly Record<string, unknown>[],
): WireEnvelope[] {
  return events
    .map((one) => translation.translate(one))
    .filter((one): one is WireEnvelope => one !== null);
}

test("a whole run translates to what it did, in order", () => {
  const envelopes = translateAll(new RunTranslation(manifest()), aWholeRun());
  const shown = envelopes.map((one) => {
    const payload = one["payload"] as Record<string, unknown>;
    return one["eventType"] === "agent.activity"
      ? `${String(payload["activity"])}${payload["tool"] ? `:${String(payload["tool"])}` : ""}`
      : String(one["eventType"]);
  });
  assert.deepEqual(shown, [
    "starting",
    "reasoning",
    "responding",
    "reading:Read",
    "editing",
    "running_command",
    "responding",
    "run.completed",
  ]);
});

test("every translated envelope is a valid runtime event", () => {
  const envelopes = translateAll(new RunTranslation(manifest()), aWholeRun());
  for (const envelope of envelopes) {
    const decoded = decodeRuntimeEvent(envelope);
    assert.equal(
      decoded.kind,
      "event",
      `${String(envelope["eventType"])} was refused: ${JSON.stringify(decoded)}`,
    );
  }
});

test("sequences are contiguous from one", () => {
  const envelopes = translateAll(new RunTranslation(manifest()), aWholeRun());
  assert.deepEqual(
    envelopes.map((one) => one["sequence"]),
    envelopes.map((_, index) => index + 1),
  );
});

test("nothing anybody wrote survives the translation", () => {
  const envelopes = translateAll(new RunTranslation(manifest()), aWholeRun());
  const everything = JSON.stringify(envelopes);
  assert.ok(!everything.includes(SECRET), "the canary leaked");
  assert.ok(!everything.includes(PROMPT), "prompt text leaked");
  assert.ok(!everything.includes("C:/work"), "a local path leaked");
});

test("nothing is translated after a run has finished", () => {
  const envelopes = translateAll(new RunTranslation(manifest()), aWholeRun());
  assert.equal(envelopes.at(-1)?.["eventType"], "run.completed");
});

test("replaying the same run gives the same identifiers", () => {
  // A reconnection replays; identical identifiers are what let it deduplicate.
  const first = translateAll(new RunTranslation(manifest()), aWholeRun());
  const second = translateAll(new RunTranslation(manifest()), aWholeRun());
  assert.deepEqual(
    first.map((one) => one["eventId"]),
    second.map((one) => one["eventId"]),
  );
});

test("a run read in two halves is the same run read at once", () => {
  const events = aWholeRun();
  const whole = translateAll(new RunTranslation(manifest()), events);
  const split = new RunTranslation(manifest());
  const halves = [
    ...translateAll(split, events.slice(0, 7)),
    // A resumed stream starts after the cursor; anything repeated is ignored.
    ...translateAll(split, events.slice(5)),
  ];
  assert.deepEqual(halves, whole);
});

test("a failed run and an interrupted run say which they were", () => {
  at = 0;
  const failed = translateAll(
    new RunTranslation(manifest({ status: "failed" })),
    [
      event("lifecycle", { status: "running" }),
      event("lifecycle", { status: "failed", message: SECRET }),
    ],
  );
  assert.equal(
    (failed.at(-1)?.["payload"] as Record<string, unknown>)["failureCode"],
    "AGENT_RUN_FAILED",
  );
  assert.ok(!JSON.stringify(failed).includes(SECRET));

  at = 0;
  const stopped = translateAll(
    new RunTranslation(manifest({ status: "interrupted" })),
    [event("lifecycle", { status: "interrupted" })],
  );
  assert.equal(
    (stopped[0]?.["payload"] as Record<string, unknown>)["failureCode"],
    "AGENT_RUN_INTERRUPTED",
  );
});

test("a completed run reports how long it took, from the manifest", () => {
  at = 0;
  const done = translateAll(new RunTranslation(manifest()), [
    event("lifecycle", { status: "completed" }),
  ]);
  const payload = done[0]?.["payload"] as Record<string, unknown>;
  assert.equal(payload["durationMilliseconds"], 35_464);
});

test("waiting on a person is drawn as waiting, never as work", () => {
  at = 0;
  const translation = new RunTranslation(manifest({ status: "running" }));
  const [approval, question, asked] = translateAll(translation, [
    event("approval_requested", { toolName: "Bash", command: SECRET }),
    event("user_input_requested", { question: PROMPT }),
    event("tool_started", { tool: "AskUserQuestion" }),
  ]);
  assert.deepEqual(approval?.["payload"], {
    activity: "waiting_for_approval",
    tool: "Bash",
  });
  assert.deepEqual(question?.["payload"], {
    activity: "waiting_for_input",
    tool: null,
  });
  assert.deepEqual(asked?.["payload"], {
    activity: "waiting_for_input",
    tool: "AskUserQuestion",
  });
});

test("an unfamiliar tool is named, and drawn as using a tool", () => {
  at = 0;
  const [used] = translateAll(
    new RunTranslation(manifest({ status: "running" })),
    [event("tool_started", { tool: "sites.list_sites", detail: SECRET })],
  );
  assert.deepEqual(used?.["payload"], {
    activity: "using_tool",
    tool: "sites.list_sites",
  });
});

test("an employment is a model through a way of paying, never a guessed plan", () => {
  assert.equal(
    employmentOf(manifest()).employmentId,
    "ma.claude.subscription.claude-opus-5",
  );
  // Mind Atlas records no billing for Codex. That stays unrecorded.
  assert.equal(
    employmentOf(
      manifest({ provider: "codex", authMode: "", model: "gpt-5.6-sol" }),
    ).employmentId,
    "ma.codex.unrecorded.gpt-5.6-sol",
  );
});

test("a manifest with an unusable run identifier is not read", () => {
  assert.equal(readManifest({ runId: "../ack" }), null);
  assert.equal(readManifest({ runId: 42 }), null);
});

test("a run Mind Atlas says has ended is finished once, and only then", () => {
  at = 0;
  const translation = new RunTranslation(manifest());
  translateAll(translation, [
    event("lifecycle", { status: "running" }),
    event("command_started", { command: SECRET }),
  ]);
  assert.equal(translation.finish("running"), null, "running is not an ending");
  const ended = translation.finish("completed");
  assert.equal(ended?.["eventType"], "run.completed");
  assert.equal(ended?.["eventId"], `ma:${RUN_ID}:0`);
  assert.equal(decodeRuntimeEvent(ended ?? {}).kind, "event");
  assert.equal(translation.finish("completed"), null, "an ending is said once");
});

test("a run that ended in its journal ignores the closing frame", () => {
  at = 0;
  const translation = new RunTranslation(manifest());
  translateAll(translation, [event("lifecycle", { status: "completed" })]);
  assert.equal(translation.finish("completed"), null);
});
