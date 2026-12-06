import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { decodeRuntimeEvent } from "@openceo/contracts";

import type { RunEvent } from "./bridge.ts";
import { RecordedBridge } from "./recorded.ts";
import { BUILT_IN_RECORDINGS } from "./recordings.ts";
import { CompanyService } from "./service.ts";
import { StepTranslation, stepOfTool, type StepEnvelope } from "./steps.ts";
import { CompanyStore } from "./store.ts";

/**
 * Steps (CO-004): the bridge's tool and reasoning events, as `agent.stepped`.
 *
 * Fixed here: each tool lands on the kind of step that names its place; a path
 * survives only relative to the workspace; a thought is a heading and never
 * the paragraph; nothing written by a person or a model survives; every
 * envelope validates; and following a run again gives the same envelopes.
 */

const SECRET = "canary-91c2-do-not-show";
const ROOM = "C:\\Users\\owner\\.openceo\\companies\\c1\\rooms\\sora";

function events(
  list: { readonly kind: string; readonly [key: string]: unknown }[],
): RunEvent[] {
  return list.map((one, index) => ({
    ...one,
    kind: one.kind,
    sequence: index + 1,
    createdAt: new Date(Date.UTC(2026, 9, 5, 9, 0, index)).toISOString(),
  }));
}

function translate(list: RunEvent[]): StepEnvelope[] {
  const steps = new StepTranslation({
    runId: "0f8c2a51-5d2e-4c11-9a3b-7e6d5c4b3a21",
    turnId: "turn-0001",
    employeeId: "e7b1c3d2-0000-4000-8000-000000000001",
    workspace: ROOM,
  });
  return list
    .map((event) => steps.translate(event))
    .filter((one): one is StepEnvelope => one !== null);
}

const payloads = (list: StepEnvelope[]) => list.map((one) => one["payload"]);

const RUN = events([
  { kind: "lifecycle", status: "running", prompt: SECRET },
  { kind: "reasoning_summary", delta: "**Read" },
  {
    kind: "reasoning_summary",
    delta: `ing the brief**\n\nThe owner said ${SECRET}.`,
  },
  {
    kind: "tool_started",
    tool: "Read",
    detail: JSON.stringify({
      file_path: `${ROOM}\\memory\\notes.md`,
    }),
  },
  {
    kind: "tool_started",
    tool: "Read",
    detail: JSON.stringify({ file_path: `${ROOM}\\memory\\notes.md` }),
  },
  {
    kind: "tool_started",
    tool: "Grep",
    detail: JSON.stringify({ path: `C:/Users/owner/${SECRET}` }),
  },
  { kind: "command_started", command: `echo ${SECRET}`, cwd: ROOM },
  { kind: "command_output", chunk: SECRET },
  { kind: "tool_started", tool: "WebSearch", detail: SECRET },
  { kind: "tool_started", tool: "mcp__slack__read_channel", detail: SECRET },
  { kind: "tool_started", tool: "drive.list_files", detail: SECRET },
  { kind: "tool_started", tool: "lighthouse_audit", detail: SECRET },
  { kind: "approval_requested", requestId: "a1", toolName: "Bash" },
  { kind: "message_delta", delta: SECRET },
  { kind: "message_delta", delta: SECRET },
  { kind: "usage_updated", usage: { inputTokens: 3 } },
  { kind: "lifecycle", status: "completed" },
]);

test("each step names the kind of tool, and nothing anybody wrote survives", () => {
  const out = translate(RUN);
  assert.ok(!JSON.stringify(out).includes(SECRET));
  assert.ok(!JSON.stringify(out).includes("owner"));
  const none = { tool: null, server: null, path: null, thought: null };
  assert.deepEqual(payloads(out), [
    { ...none, activity: "thinking" },
    { ...none, activity: "thinking", thought: "Reading the brief" },
    { ...none, activity: "reading", tool: "Read", path: "memory/notes.md" },
    { ...none, activity: "reading", tool: "Grep" },
    { ...none, activity: "running_command" },
    { ...none, activity: "browsing_web", tool: "WebSearch" },
    {
      ...none,
      activity: "using_mcp",
      tool: "mcp__slack__read_channel",
      server: "slack",
    },
    {
      ...none,
      activity: "using_mcp",
      tool: "drive.list_files",
      server: "drive",
    },
    { ...none, activity: "using_tool", tool: "lighthouse_audit" },
    { ...none, activity: "waiting_for_approval", tool: "Bash" },
    { ...none, activity: "responding" },
  ]);
});

test("every step is a valid agent.stepped event, and a replay is identical", () => {
  const first = translate(RUN);
  for (const envelope of first) {
    const decoded = decodeRuntimeEvent(envelope);
    assert.equal(decoded.kind, "event");
    assert.equal(
      decoded.kind === "event" ? decoded.event.eventType : "",
      "agent.stepped",
    );
  }
  assert.deepEqual(
    first.map((one) => one["sequence"]),
    first.map((_, index) => index + 1),
  );
  assert.deepEqual(translate(RUN), first);
  assert.equal(
    first[0]?.["employmentId"],
    "e7b1c3d2-0000-4000-8000-000000000001",
  );
});

test("tool names map to the kind of step that has a place", () => {
  assert.deepEqual(stepOfTool("Glob"), { activity: "reading", server: null });
  assert.deepEqual(stepOfTool("Write"), { activity: "editing", server: null });
  assert.deepEqual(stepOfTool("PowerShell"), {
    activity: "running_command",
    server: null,
  });
  assert.deepEqual(stepOfTool("web_search"), {
    activity: "browsing_web",
    server: null,
  });
  assert.deepEqual(stepOfTool("mcp__plugin_github_github__list_prs"), {
    activity: "using_mcp",
    server: "plugin_github_github",
  });
  assert.deepEqual(stepOfTool("TodoWrite"), {
    activity: "using_tool",
    server: null,
  });
});

test("a thought longer than a bubble is cut, and an edit names its file", () => {
  const out = translate(
    events([
      {
        kind: "reasoning_summary",
        delta: `**${"考えることがとても多い".repeat(8)}**\n`,
      },
      {
        kind: "file_change",
        changes: [{ path: `${ROOM}/notes/today.md` }, { path: "/etc/x" }],
      },
    ]),
  );
  const [thinking, editing] = payloads(out) as Record<string, unknown>[];
  assert.equal([...String(thinking?.["thought"])].length, 40);
  assert.equal(editing?.["path"], "notes/today.md");
  assert.equal(editing?.["activity"], "editing");
});

test("a file named in Japanese or with spaces keeps its name, inside the room only", () => {
  const out = translate(
    events([
      {
        kind: "tool_started",
        tool: "Read",
        detail: JSON.stringify({
          file_path: `${ROOM}\\野菜カード\\ルール メモ.md`,
        }),
      },
      {
        kind: "tool_started",
        tool: "Grep",
        detail: JSON.stringify({ path: "C:/Users/owner/日記/秘密.md" }),
      },
    ]),
  );
  const [inside, outside] = payloads(out) as Record<string, unknown>[];
  assert.equal(inside?.["path"], "野菜カード/ルール メモ.md");
  assert.equal(outside?.["path"], null);
  assert.equal(JSON.stringify(out).includes("日記"), false);
});

test("a command that only reads is shown as reading, at the file's shelf", () => {
  const out = translate(
    events([
      {
        kind: "command_started",
        command: `bash -lc "sed -n '1,80p' memory/notes.md"`,
        cwd: ROOM,
      },
      {
        kind: "command_started",
        command: `cat ${SECRET}.md > copy.md`,
        cwd: ROOM,
      },
      {
        kind: "tool_started",
        tool: "Bash",
        detail: JSON.stringify({ command: "rg -n 'Article' CONSTITUTION.md" }),
      },
    ]),
  );
  const none = { server: null, thought: null };
  assert.deepEqual(payloads(out), [
    { ...none, activity: "reading", tool: "sed", path: "memory/notes.md" },
    { ...none, activity: "running_command", tool: null, path: null },
    { ...none, activity: "reading", tool: "rg", path: "CONSTITUTION.md" },
  ]);
  assert.equal(JSON.stringify(out).includes(SECRET), false);
  assert.equal(JSON.stringify(out).includes("Article"), false);
});

test("while a recorded run plays, the company shows the step it is on, and nothing once it ends", async () => {
  const dir = await mkdtemp(join(tmpdir(), "openceo-steps-"));
  const seen: (string | null)[] = [];
  let service: CompanyService | null = null;
  const bridge = new RecordedBridge({
    recordings: BUILT_IN_RECORDINGS,
    pace: 1,
    // Before each event is played, look at what the office would be shown.
    sleep: async () => {
      const view = await service?.view();
      const doing = view?.employees[0]?.doing ?? null;
      const payload = (doing?.["payload"] ?? null) as Record<
        string,
        unknown
      > | null;
      seen.push(
        payload
          ? `${String(payload["activity"])}:${String(payload["path"] ?? payload["server"] ?? payload["tool"] ?? payload["thought"] ?? "")}`
          : null,
      );
    },
  });
  service = new CompanyService({
    store: new CompanyStore(dir),
    bridge,
    constitution: null,
  });
  try {
    const sora = await service.hire({
      name: "ソラ",
      look: "look-a",
      agency: "anthropic-plan",
      tool: "claude-code",
    });
    const { done } = await service.talk(sora.id, { text: "様子は？" });
    await done;
    const shown = [...new Set(seen.filter((one) => one !== null))];
    assert.deepEqual(shown, [
      "thinking:社長の話を読み直す",
      "reading:CLAUDE.md",
      "reading:CONSTITUTION.md",
      "using_mcp:slack",
      "thinking:返事をまとめる",
      "responding:",
    ]);
    const after = (await service.view()).employees[0];
    assert.equal(after?.doing, null);
    assert.deepEqual(after?.recentSteps, []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the company hands over the run's recent steps in order, ending with the newest", async () => {
  const dir = await mkdtemp(join(tmpdir(), "openceo-steps-"));
  let service: CompanyService | null = null;
  let longest: readonly Readonly<Record<string, unknown>>[] = [];
  const bridge = new RecordedBridge({
    recordings: BUILT_IN_RECORDINGS,
    pace: 1,
    sleep: async () => {
      const one = (await service?.view())?.employees[0];
      if (!one) return;
      if (one.recentSteps.length > 0) {
        assert.equal(one.recentSteps.at(-1), one.doing);
      }
      if (one.recentSteps.length >= longest.length) longest = one.recentSteps;
    },
  });
  service = new CompanyService({
    store: new CompanyStore(dir),
    bridge,
    constitution: null,
  });
  try {
    const sora = await service.hire({
      name: "ソラ",
      look: "look-a",
      agency: "anthropic-plan",
      tool: "claude-code",
    });
    const { done } = await service.talk(sora.id, { text: "様子は？" });
    await done;
    const sequences = longest.map((one) => Number(one["sequence"]));
    assert.ok(sequences.length >= 5, "several steps were handed over at once");
    assert.deepEqual(
      sequences,
      [...sequences].sort((a, b) => a - b),
      "oldest first",
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("real thinking shapes become a bubble: Claude's sentences and Codex's summary parts", () => {
  // Shapes seen from the real bridge on 2026-10-07: Claude streams plain
  // sentences as `delta` with no line break; Codex sends `summary` parts.
  const claude = translate(
    events([
      { kind: "reasoning_summary", delta: "The user wants the first article" },
      {
        kind: "reasoning_summary",
        delta: " of the constitution. I'll read it",
      },
    ]),
  );
  const claudeThoughts = claude
    .map((one) => (one["payload"] as Record<string, unknown>)["thought"])
    .filter((one) => one !== null);
  assert.deepEqual(claudeThoughts, [
    "The user wants the first article of the…",
  ]);

  const codex = translate(
    events([
      { kind: "reasoning_summary", summary: [] },
      {
        kind: "reasoning_summary",
        summary: [{ type: "summary_text", text: "**憲法を確認する**\n\n本文" }],
      },
    ]),
  );
  const codexThoughts = codex
    .map((one) => (one["payload"] as Record<string, unknown>)["thought"])
    .filter((one) => one !== null);
  assert.deepEqual(codexThoughts, ["憲法を確認する"]);
});
