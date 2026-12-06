import assert from "node:assert/strict";
import test from "node:test";

import {
  AGENCIES,
  CANDIDATE_NAMES,
  NO_TOKENS,
  addTokens,
  cleanName,
  drawCandidates,
  isAgencyKind,
  isLocalAgency,
  isToolKind,
  LOCAL_MODEL_SERVERS,
  toolAllowed,
} from "./company.ts";

test("an employee paid by OpenAI does not use Claude Code", () => {
  assert.equal(toolAllowed("openai-plan", "claude-code"), false);
  assert.equal(toolAllowed("openai-api", "claude-code"), false);
  assert.equal(toolAllowed("openai-plan", "codex"), true);
});

test("an employee paid by DeepSeek may use Claude Code", () => {
  assert.equal(toolAllowed("deepseek-api", "claude-code"), true);
  assert.equal(toolAllowed("deepseek-api", "codex"), false);
});

test("a model on this PC is reached through Claude Code, and costs nothing", () => {
  for (const kind of ["local-lmstudio", "local-llamacpp"] as const) {
    assert.equal(toolAllowed(kind, "claude-code"), true);
    assert.equal(toolAllowed(kind, "codex"), false);
    assert.equal(isLocalAgency(kind), true);
    assert.match(
      LOCAL_MODEL_SERVERS[kind] ?? "",
      /^http:\/\/127\.0\.0\.1:\d+$/u,
    );
  }
  assert.equal(isLocalAgency("deepseek-api"), false);
  const local = AGENCIES.filter((one) => one.vendor === "local");
  assert.ok(local.every((one) => one.billing === "none"));
});

test("an Anthropic employee uses Claude Code, by plan or by API", () => {
  assert.equal(toolAllowed("anthropic-plan", "claude-code"), true);
  assert.equal(toolAllowed("anthropic-api", "claude-code"), true);
  assert.equal(toolAllowed("anthropic-plan", "codex"), false);
});

test("every agency names at least one tool, and every tool it names exists", () => {
  for (const agency of AGENCIES) {
    assert.ok(agency.tools.length > 0, agency.kind);
    for (const tool of agency.tools) assert.ok(isToolKind(tool), tool);
    assert.ok(isAgencyKind(agency.kind));
  }
});

test("a name is trimmed, and an empty or overlong one is refused", () => {
  assert.equal(cleanName("  ソラ  "), "ソラ");
  assert.equal(cleanName("ア  イ"), "ア イ");
  assert.equal(cleanName(""), null);
  assert.equal(cleanName("   "), null);
  assert.equal(cleanName("あ".repeat(21)), null);
  assert.equal(cleanName(42), null);
});

test("candidates are distinct, skip names in use, and replay from the same random", () => {
  let seed = 7;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const looks = ["look-a", "look-b", "look-c", "look-d", "look-e"];
  const taken = ["ソラ", "ユイ"];
  const first = drawCandidates({ random, looks, count: 4, taken });
  assert.equal(first.length, 4);
  assert.equal(new Set(first.map((one) => one.name)).size, 4);
  assert.equal(new Set(first.map((one) => one.look)).size, 4);
  for (const one of first) {
    assert.ok(!taken.includes(one.name));
    assert.ok(CANDIDATE_NAMES.includes(one.name));
    assert.ok(looks.includes(one.look));
  }

  seed = 7;
  assert.deepEqual(drawCandidates({ random, looks, count: 4, taken }), first);
});

test("no more candidates are drawn than there are looks to give them", () => {
  const drawn = drawCandidates({
    random: () => 0.5,
    looks: ["look-a", "look-b"],
    count: 6,
  });
  assert.equal(drawn.length, 2);
});

test("token totals keep 'nobody reported it' apart from zero", () => {
  const unknown = addTokens(NO_TOKENS, {
    inputTokens: null,
    outputTokens: null,
    totalTokens: null,
  });
  assert.equal(unknown.runs, 1);
  assert.equal(unknown.totalTokens, null);

  const counted = addTokens(unknown, {
    inputTokens: 100,
    outputTokens: 20,
    totalTokens: 120,
  });
  assert.equal(counted.runs, 2);
  assert.equal(counted.totalTokens, 120);
  assert.equal(counted.inputTokens, 100);
  // The run nobody measured is still counted as one, apart (ADR 0112).
  assert.equal(unknown.unmeasured, 1);
  assert.equal(counted.unmeasured, 1);
  assert.equal(
    addTokens(NO_TOKENS, { inputTokens: 1, outputTokens: 1, totalTokens: 2 })
      .unmeasured,
    undefined,
  );
});
