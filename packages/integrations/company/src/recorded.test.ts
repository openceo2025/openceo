import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  RECORDED_REPLY,
  RECORDING_FORMAT,
  RecordedBridge,
  readRecording,
  recordingFrom,
  type Recording,
} from "./recorded.ts";
import { BUILT_IN_RECORDINGS } from "./recordings.ts";
import { relativeInside, shortThoughts } from "./redact.ts";
import { recordingsFrom } from "./server.ts";
import { CompanyService } from "./service.ts";
import { CompanyStore } from "./store.ts";

/**
 * The recorded bridge (CO-003).
 *
 * What is fixed here: a recording made from a real journal keeps nothing a
 * person or a model wrote; the room can hire and talk with no bridge at all;
 * the company treats a played-back run exactly as it treats a live one —
 * approvals refused, the fallback route stopped, tokens only as reported; and
 * the company says it is playing a recording. No socket is opened (INV-018).
 */

const SECRET = "canary-7f3a-do-not-keep";

function at(seconds: number): string {
  return new Date(Date.UTC(2026, 9, 5, 9, 0, seconds)).toISOString();
}

test("a recording keeps the shape of a run and none of what was written", () => {
  const recording = recordingFrom({
    name: "run 0001/../x",
    provider: "claude",
    route: "claude-stream-json",
    workspace: "C:\\Users\\owner\\.openceo\\rooms\\sora",
    recordedAt: at(0),
    events: [
      {
        kind: "lifecycle",
        status: "running",
        createdAt: at(0),
        prompt: SECRET,
      },
      {
        kind: "reasoning_summary",
        delta: `**Reading the brief**\n\nThe owner asked about ${SECRET}`,
        createdAt: at(1),
      },
      {
        kind: "reasoning_summary",
        delta: " and more of it.\n",
        createdAt: at(2),
      },
      {
        kind: "tool_started",
        tool: "Read",
        detail: JSON.stringify({
          file_path: "C:/Users/owner/.openceo/rooms/sora/docs/CLAUDE.md",
        }),
        createdAt: at(3),
      },
      {
        kind: "tool_started",
        tool: "Read",
        detail: JSON.stringify({ file_path: `C:/Users/owner/${SECRET}.txt` }),
        createdAt: at(4),
      },
      {
        kind: "command_started",
        command: `curl -H "x-api-key: ${SECRET}"`,
        cwd: "C:/work",
        createdAt: at(5),
      },
      { kind: "command_output", chunk: SECRET, createdAt: at(6) },
      {
        kind: "file_change",
        changes: [{ path: `/etc/${SECRET}` }],
        createdAt: at(7),
      },
      { kind: "message_delta", delta: `Here is ${SECRET}`, createdAt: at(8) },
      { kind: "message_delta", delta: "and more", createdAt: at(9) },
      { kind: "message_completed", text: SECRET, createdAt: at(10) },
      {
        kind: "usage_updated",
        usage: { inputTokens: 12, outputTokens: 3, note: SECRET },
        createdAt: at(11),
      },
      {
        kind: "warning",
        code: "route_fallback",
        message: SECRET,
        createdAt: at(12),
      },
      { kind: "diagnostic", text: SECRET, createdAt: at(13) },
    ],
    final: { status: "completed", text: SECRET, error: SECRET },
  });

  assert.ok(!JSON.stringify(recording).includes(SECRET));
  assert.ok(!JSON.stringify(recording).includes("owner"));
  assert.equal(recording.format, RECORDING_FORMAT);
  assert.equal(recording.source, "recorded");
  assert.equal(recording.name, "run-0001-x");
  assert.deepEqual(
    recording.events.map((one) => one.kind),
    [
      "lifecycle",
      "reasoning_summary",
      "tool_started",
      "tool_started",
      "command_started",
      "file_change",
      "message_delta",
      "message_completed",
      "usage_updated",
      "warning",
      "diagnostic",
    ],
  );
  const [, thought, inside, outside, command] = recording.events;
  assert.equal(thought?.["delta"], "**Reading the brief**\n");
  assert.equal(inside?.["detail"], '{"file_path":"docs/CLAUDE.md"}');
  assert.equal(outside?.["detail"], undefined, "a path outside is dropped");
  assert.deepEqual(Object.keys(command ?? {}).sort(), ["atMs", "kind"]);
  assert.deepEqual(
    recording.events.map((one) => one.atMs),
    [0, 1000, 3000, 4000, 5000, 7000, 8000, 10000, 11000, 12000, 13000],
  );
  assert.equal(recording.final.text, RECORDED_REPLY);
  assert.notEqual(recording.final.error, "");
  assert.deepEqual(recording.events[8]?.["usage"], {
    inputTokens: 12,
    outputTokens: 3,
  });
});

test("only paths inside the workspace survive, relative and with forward slashes", () => {
  const room = "C:\\Users\\owner\\rooms\\sora";
  assert.equal(
    relativeInside("c:/users/owner/rooms/sora/a/b.md", room),
    "a/b.md",
  );
  assert.equal(
    relativeInside("C:\\Users\\owner\\rooms\\sora\\x.md", room),
    "x.md",
  );
  assert.equal(relativeInside("C:/Users/owner/rooms/soraX/x.md", room), null);
  assert.equal(relativeInside("C:/Users/owner/other/x.md", room), null);
  assert.equal(relativeInside("/home/owner/x.md", null), null);
  assert.equal(relativeInside("docs/./a.md", null), "docs/a.md");
  assert.equal(relativeInside("docs/../../a.md", null), null);
  assert.equal(relativeInside("資料/メモ.md", null), "資料/メモ.md");
  assert.equal(
    relativeInside(
      "C:\\Users\\owner\\rooms\\sora\\野菜カード\\ルール メモ.md",
      room,
    ),
    "野菜カード/ルール メモ.md",
  );
  assert.equal(relativeInside("a/trailing /x.md", null), null);
  assert.equal(relativeInside("a/b:stream", null), null);
  // A right-to-left override would make the name read as something else.
  assert.equal(
    relativeInside(`a/in${String.fromCharCode(0x202e)}voice.md`, null),
    null,
  );
  assert.equal(relativeInside("a/new\nline.md", null), null);
  assert.equal(relativeInside("~/x.md", room), null);
  assert.equal(relativeInside("", room), null);
});

test("a thought is the short heading, never the paragraph under it", () => {
  assert.deepEqual(
    shortThoughts("**Planning**\n\nI will now read every file.\n**Answering**"),
    ["Planning", "Answering"],
  );
  assert.deepEqual(shortThoughts("No heading here. Second sentence."), [
    "No heading here.",
  ]);
  const long = shortThoughts(`**${"あ".repeat(80)}**`)[0] ?? "";
  assert.equal([...long].length, 40);
  assert.ok(long.endsWith("…"));
  assert.deepEqual(shortThoughts("\n\n"), []);
});

async function rehearsal(
  recordings: readonly Recording[] = BUILT_IN_RECORDINGS,
) {
  const dir = await mkdtemp(join(tmpdir(), "openceo-recorded-"));
  const bridge = new RecordedBridge({ recordings, pace: 0 });
  const service = new CompanyService({
    store: new CompanyStore(dir),
    bridge,
    constitution: null,
  });
  return {
    dir,
    bridge,
    service,
    cleanup: () => rm(dir, { recursive: true, force: true }),
  };
}

test("with the recorded bridge, hiring and talking work and the company says it is a recording", async () => {
  const { dir, bridge, service, cleanup } = await rehearsal();
  try {
    const view = await service.view();
    assert.deepEqual(view.bridge, {
      state: "reachable",
      detail: "",
      mode: "recorded",
    });

    const sora = await service.hire({
      name: "ソラ",
      look: "look-a",
      agency: "anthropic-plan",
      tool: "claude-code",
    });
    assert.equal(sora.reachable, true);
    const { turn, done } = await service.talk(sora.id, {
      text: "調子はどう？",
    });
    assert.equal(turn.status, "running");
    await done;

    const finished = await service.turn(turn.id);
    assert.equal(finished.status, "completed");
    assert.equal(finished.reply, RECORDED_REPLY);
    const after = (await service.view()).employees[0];
    assert.equal(after?.tokens.totalTokens, 1936);
    const memory = await service.memory(sora.id);
    assert.deepEqual(
      memory.entries.map((one) => one.kind),
      ["note", "owner", "self"],
    );
    assert.equal(bridge.started[0]?.provider, "claude");
    assert.equal(bridge.started[0]?.workspace.startsWith(dir), true);

    // The second Claude recording asks to run a command: it waits for the
    // owner, not refused on its own (ADR 0142), and goes with the run.
    const second = await service.talk(sora.id, { text: "もう一度" });
    await second.done;
    assert.deepEqual(bridge.answered, []);
    assert.equal((await service.view()).employees[0]?.approval, null);
    assert.equal((await service.turn(second.turn.id)).status, "completed");
  } finally {
    await cleanup();
  }
});

test("a Codex employee plays a Codex recording and counts its new thread's whole run", async () => {
  const { service, cleanup } = await rehearsal();
  try {
    const kai = await service.hire({
      name: "カイ",
      look: "look-b",
      agency: "openai-plan",
      tool: "codex",
    });
    const { turn, done } = await service.talk(kai.id, { text: "見てきて" });
    await done;
    assert.equal((await service.turn(turn.id)).status, "completed");
    assert.equal((await service.view()).employees[0]?.tokens.totalTokens, 3412);
  } finally {
    await cleanup();
  }
});

test("a recording that reports the fallback route is stopped like a live run", async () => {
  const fellBack: Recording = {
    format: RECORDING_FORMAT,
    name: "codex-falls-back",
    provider: "codex",
    route: "codex-app-server",
    source: "hand-written",
    recordedAt: null,
    events: [
      { atMs: 0, kind: "lifecycle", status: "running" },
      { atMs: 10, kind: "warning", code: "route_fallback" },
      { atMs: 20, kind: "message_delta", delta: "never played" },
    ],
    final: { status: "completed", text: RECORDED_REPLY, error: "" },
  };
  const { bridge, service, cleanup } = await rehearsal([fellBack]);
  try {
    const kai = await service.hire({
      name: "カイ",
      look: "look-b",
      agency: "openai-plan",
      tool: "codex",
    });
    const { turn, done } = await service.talk(kai.id, { text: "やって" });
    await done;
    const ended = await service.turn(turn.id);
    assert.equal(ended.status, "failed");
    assert.equal(ended.reply, "", "nothing after the interrupt is played");
    assert.deepEqual(bridge.interrupted, [turn.runId]);
  } finally {
    await cleanup();
  }
});

test("a tool with no recording cannot be talked to, and says why", async () => {
  const claudeOnly = BUILT_IN_RECORDINGS.filter(
    (one) => one.provider === "claude",
  );
  const { service, cleanup } = await rehearsal(claudeOnly);
  try {
    const kai = await service.hire({
      name: "カイ",
      look: "look-b",
      agency: "openai-plan",
      tool: "codex",
    });
    assert.equal(kai.reachable, false);
    assert.match(kai.reason, /Codex/u);
  } finally {
    await cleanup();
  }
});

test("the hand-written recordings are what a recording would keep, and say they are hand-written", () => {
  assert.ok(BUILT_IN_RECORDINGS.some((one) => one.provider === "claude"));
  assert.ok(BUILT_IN_RECORDINGS.some((one) => one.provider === "codex"));
  for (const recording of BUILT_IN_RECORDINGS) {
    assert.equal(recording.source, "hand-written");
    assert.deepEqual(
      readRecording(JSON.parse(JSON.stringify(recording))),
      recording,
    );
    const again = recordingFrom({
      name: recording.name,
      provider: recording.provider,
      route: recording.route,
      workspace: null,
      events: recording.events.map((one) => ({
        ...one,
        createdAt: new Date(Date.UTC(2026, 9, 5) + one.atMs).toISOString(),
      })),
      final: recording.final,
      recordedAt: "2026-10-05T00:00:00.000Z",
    });
    assert.deepEqual(
      again.events.map(({ atMs, ...rest }) => (void atMs, rest)),
      recording.events.map(({ atMs, ...rest }) => (void atMs, rest)),
      `${recording.name} holds something a recording would drop`,
    );
  }
});

test("saved recordings are played instead of the hand-written ones, and junk is skipped", async () => {
  const dir = await mkdtemp(join(tmpdir(), "openceo-recordings-"));
  try {
    assert.equal(recordingsFrom(dir), BUILT_IN_RECORDINGS);
    assert.equal(recordingsFrom(join(dir, "missing")), BUILT_IN_RECORDINGS);
    const saved = {
      ...BUILT_IN_RECORDINGS[0],
      name: "saved",
      source: "recorded",
    };
    await writeFile(join(dir, "a.json"), JSON.stringify(saved));
    await writeFile(join(dir, "b.json"), "{not json");
    await writeFile(join(dir, "c.json"), JSON.stringify({ format: "other" }));
    await writeFile(join(dir, "d.txt"), JSON.stringify(saved));
    const found = recordingsFrom(dir);
    assert.deepEqual(
      found.map((one) => [one.name, one.source]),
      [["saved", "recorded"]],
    );
    assert.ok((await readFile(join(dir, "a.json"), "utf8")).length > 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
