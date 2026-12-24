import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  readEvents,
  type BridgeCapability,
  type BridgePort,
  type RunDescription,
  type RunEvent,
  type StartRunRequest,
  type AtlasSpace,
  type AtlasSpaceKind,
  type AtlasStatus,
  type BridgeModel,
} from "./bridge.ts";
import type { AgencyKind } from "@openceo/domain";
import type { LocalModelsPort } from "./local-models.ts";
import { CompanyService, ServiceRefusal, ownersOwnTurn } from "./service.ts";
import { budgetsFrom } from "./ledger.ts";
import type { ProviderMetric } from "./usage.ts";
import { CompanyStore, writeJson } from "./store.ts";
import { isSchedule, type Schedule } from "./records.ts";
import type { WorktreePort } from "./handoff.ts";
import type { TurnView } from "./types.ts";
import { attentionCalls } from "./attention.ts";
import { scheduleResultFrom } from "./answer-inbox.ts";
import { LAST_REPLY_REMINDER } from "./brief.ts";
import { MAX_EMPLOYEE_REQUEST } from "./limits.ts";
import { AUTO_MODE_UNCHECKED_NOTE } from "./work.ts";

/**
 * A bridge that plays back a scripted run and records what it was asked.
 *
 * Nothing here opens a socket: the company's behaviour around a run is what
 * is under test, and Mind Atlas is not (INV-018).
 */
class ScriptedBridge implements BridgePort {
  started: StartRunRequest[] = [];
  approvals: { runId: string; requestId: string; decision: string }[] = [];
  interrupted: string[] = [];
  capabilityList: BridgeCapability[] = [
    {
      provider: "codex",
      route: "codex-app-server",
      available: true,
      reason: "",
    },
    {
      provider: "claude",
      route: "claude-stream-json",
      available: true,
      reason: "",
    },
  ];
  events: Omit<RunEvent, "sequence">[] = [];
  final: Partial<RunDescription> = {};
  unreachable = false;

  async capabilities(): Promise<readonly BridgeCapability[]> {
    if (this.unreachable) throw new Error("connect ECONNREFUSED");
    return this.capabilityList;
  }

  async startRun(request: StartRunRequest): Promise<{ runId: string }> {
    this.started.push(request);
    return { runId: `run-${String(this.started.length).padStart(4, "0")}` };
  }

  async follow(
    runId: string,
    onEvent: (event: RunEvent) => Promise<void> | void,
  ): Promise<void> {
    let sequence = 0;
    for (const event of this.events) {
      sequence += 1;
      await onEvent({ ...event, sequence } as RunEvent);
    }
    void runId;
  }

  async describe(runId: string): Promise<RunDescription | null> {
    return {
      runId,
      status: "completed",
      route: "claude-stream-json",
      text: "",
      error: "",
      session: {
        provider: "claude",
        threadId: "",
        sessionId: `session-${runId}`,
      },
      ...this.final,
    };
  }

  async resolveApproval(
    runId: string,
    requestId: string,
    decision: string,
  ): Promise<void> {
    this.approvals.push({ runId, requestId, decision });
  }

  async answerQuestion(): Promise<void> {}

  async interrupt(runId: string): Promise<void> {
    this.interrupted.push(runId);
  }
}

async function company(bridge: ScriptedBridge) {
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  const store = new CompanyStore(dir);
  const service = new CompanyService({
    store,
    bridge,
    constitution: "# OpenCEO 憲法\n第1条 テスト用。\n",
    settleMs: 1,
  });
  return {
    dir,
    store,
    service,
    cleanup: () => rm(dir, { recursive: true, force: true }),
  };
}

/**
 * The child's room (ADR 0091): one employee, hired into its own store the way
 * `scripts/child-setup.mjs` does it, and a service told it is the child's.
 */
async function childCompany(bridge: ScriptedBridge) {
  const dir = await mkdtemp(join(tmpdir(), "openceo-child-"));
  const store = new CompanyStore(dir);
  const profile = await store.hire({
    name: "ロビー",
    look: "look-a",
    agency: "deepseek-api",
    tool: "claude-code",
    model: "deepseek-flash",
    effort: "medium",
  });
  await store.setAccess(profile.id, "trusted");
  await store.setRole(profile.id, {
    title: "Robloxゲーム作り担当",
    mission: "Roblox のゲーム作りだけを手伝う。",
    reportsTo: "社長",
  });
  const service = new CompanyService({
    store,
    bridge,
    constitution: "# この部屋のきまり\n",
    settleMs: 1,
    child: true,
  });
  return {
    dir,
    store,
    service,
    profile,
    cleanup: () => rm(dir, { recursive: true, force: true }),
  };
}

/** A new conversation's memory, which comes before its words (ADR 0113). */
const MEMORY_LEAD = /^# あなたの記憶（最近のやりとり）\n\n(?:[^\n]+\n)*\n/u;

/** The state of what they hold, before that memory (ADR 0129). */
const STATE_LEAD = /^# あなたが持っている仕事の状態[^\n]*\n\n(?:[^\n]+\n)*\n/u;

/** The words a run was told, after the state and memory that go with them. */
function wordsOf(prompt: string | undefined): string {
  return (prompt ?? "").replace(STATE_LEAD, "").replace(MEMORY_LEAD, "");
}

/** Model servers on this PC, as a test sees them (ADR 0121). */
class FakeLocalModels implements LocalModelsPort {
  listed: Partial<Record<AgencyKind, string[]>> = {
    "local-lmstudio": ["unsloth/deepseek-v4.1-flash-1017", "qwen3.6-35b-a3b"],
  };
  serverOf(agency: AgencyKind): string {
    return agency === "local-lmstudio"
      ? "http://127.0.0.1:1234"
      : "http://127.0.0.1:8080";
  }
  async list(agency: AgencyKind): Promise<BridgeModel[]> {
    const ids = this.listed[agency];
    if (!ids) throw new Error("connect ECONNREFUSED");
    return ids.map((id) => ({
      model: id,
      label: id,
      vendor: agency,
      efforts: [],
    }));
  }
}

async function localCompany(locals: LocalModelsPort | null) {
  const bridge = new ScriptedBridge();
  const dir = await mkdtemp(join(tmpdir(), "openceo-local-"));
  const store = new CompanyStore(dir);
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
    localModels: locals,
  });
  return {
    bridge,
    store,
    service,
    cleanup: () => rm(dir, { recursive: true, force: true }),
  };
}

test("a model on this PC is offered from what its server lists, with no default", async () => {
  const { service, cleanup } = await localCompany(new FakeLocalModels());
  try {
    const lmstudio = await service.modelChoices({ agency: "local-lmstudio" });
    assert.deepEqual(
      lmstudio.options.map((one) => one.model),
      ["unsloth/deepseek-v4.1-flash-1017", "qwen3.6-35b-a3b"],
    );
    assert.equal(lmstudio.detail, "");
    // llama-server is not running: nothing to choose, and why.
    const llamacpp = await service.modelChoices({ agency: "local-llamacpp" });
    assert.deepEqual(llamacpp.options, []);
    assert.match(
      llamacpp.detail,
      /llama\.cpp（http:\/\/127\.0\.0\.1:8080）が応えません/u,
    );
  } finally {
    await cleanup();
  }
});

test("hiring from this PC needs a model its server lists", async () => {
  const { service, cleanup } = await localCompany(new FakeLocalModels());
  try {
    const local = { ...hireSora, agency: "local-lmstudio" };
    await assert.rejects(service.hire(local), /既定がありません/u);
    await assert.rejects(
      service.hire({ ...local, model: "not-loaded" }),
      /一覧にありません/u,
    );
    const view = await service.hire({
      ...local,
      model: "unsloth/deepseek-v4.1-flash-1017",
    });
    assert.equal(view.agency, "local-lmstudio");
    assert.equal(view.model, "unsloth/deepseek-v4.1-flash-1017");
  } finally {
    await cleanup();
  }
});

test("a conversation on this PC's model goes to its own server, never with a key", async () => {
  const { bridge, store, service, cleanup } = await localCompany(
    new FakeLocalModels(),
  );
  try {
    const profile = await store.hire({
      name: "ローカル",
      look: "look-a",
      agency: "local-llamacpp",
      tool: "claude-code",
      model: "DeepSeek-V4.1-Flash-1017",
      effort: "",
    });
    bridge.final = { text: "こんにちは" };
    const { done } = await service.talk(profile.id, { text: "こんにちは" });
    await done;
    const request = bridge.started[0];
    assert.ok(request);
    assert.equal(request.provider, "claude");
    assert.equal(request.claudeSettings["authMode"], "api");
    assert.equal(request.claudeSettings["baseUrl"], "http://127.0.0.1:8080");
    assert.equal(request.claudeSettings["model"], "DeepSeek-V4.1-Flash-1017");
    assert.equal(
      JSON.stringify(request.claudeSettings).includes("apiKey"),
      false,
    );
  } finally {
    await cleanup();
  }
});

test("without the servers on this PC, nobody can be hired from it or talk on it", async () => {
  const { store, service, cleanup } = await localCompany(null);
  try {
    const choices = await service.modelChoices({ agency: "local-lmstudio" });
    assert.deepEqual(choices.options, []);
    assert.match(choices.detail, /接続先が決まっていません/u);
    const profile = await store.hire({
      name: "ローカル",
      look: "look-a",
      agency: "local-lmstudio",
      tool: "claude-code",
      model: "x",
      effort: "",
    });
    const { turn } = await service.talk(profile.id, { text: "こんにちは" });
    assert.equal(turn.status, "failed");
    assert.match(turn.error ?? "", /接続先が決まっていません/u);
  } finally {
    await cleanup();
  }
});

const hireSora = {
  name: "ソラ",
  look: "look-a",
  agency: "anthropic-plan",
  tool: "claude-code",
};

test("hiring keeps the name, look, agency and tool, and the new employee starts with a memory", async () => {
  const bridge = new ScriptedBridge();
  const { service, cleanup } = await company(bridge);
  try {
    const hired = await service.hire(hireSora);
    assert.equal(hired.name, "ソラ");
    assert.equal(hired.look, "look-a");
    assert.equal(hired.agency, "anthropic-plan");
    assert.equal(hired.tool, "claude-code");
    assert.equal(hired.memoryCount, 1);
    assert.equal(hired.reachable, true);

    const view = await service.view();
    assert.deepEqual(
      view.employees.map((one) => one.name),
      ["ソラ"],
    );
  } finally {
    await cleanup();
  }
});

test("hiring refuses a tool the agency does not allow", async () => {
  const bridge = new ScriptedBridge();
  const { service, cleanup } = await company(bridge);
  try {
    await assert.rejects(
      service.hire({ ...hireSora, agency: "openai-plan", tool: "claude-code" }),
      ServiceRefusal,
    );
    await assert.rejects(
      service.hire({ ...hireSora, name: "" }),
      ServiceRefusal,
    );
    await assert.rejects(
      service.hire({ ...hireSora, look: "../x" }),
      ServiceRefusal,
    );
  } finally {
    await cleanup();
  }
});

test("a conversation refuses nothing on its own, and records both sides", async () => {
  const bridge = new ScriptedBridge();
  bridge.events = [
    { kind: "message_delta", delta: "はい、" },
    { kind: "approval_requested", requestId: "req-1" },
    { kind: "message_delta", delta: "社長。" },
    {
      kind: "usage_updated",
      usage: {
        scope: "turn",
        inputTokens: 100,
        outputTokens: 20,
        totalTokens: 120,
      },
    },
  ];
  bridge.final = { text: "はい、社長。" };
  const { service, store, cleanup } = await company(bridge);
  try {
    const hired = await service.hire(hireSora);
    const { turn, done } = await service.talk(hired.id, { text: "おはよう" });
    assert.equal(turn.status, "running");
    await done;

    const request = bridge.started[0];
    assert.ok(request);
    assert.equal(request.provider, "claude");
    assert.equal(request.claudeSettings["authMode"], "subscription");
    assert.equal(request.claudeSettings["permissionMode"], "default");
    assert.equal(request.sessionMode, "new");
    assert.equal(request.workspace, store.roomOf(hired.id));
    // A new conversation is told its memory first, then the words.
    assert.match(request.prompt, MEMORY_LEAD);
    assert.match(request.prompt, /迎えられた/u);
    assert.equal(wordsOf(request.prompt), "社長: おはよう");
    // Held for the owner (ADR 0142); the run ended first, so nothing was
    // answered for them.
    assert.deepEqual(bridge.approvals, []);

    const finished = await service.turn(turn.id);
    assert.equal(finished.status, "completed");
    assert.equal(finished.reply, "はい、社長。");

    const memory = await service.memory(hired.id);
    assert.deepEqual(
      memory.entries.map((entry) => [entry.kind, entry.text]),
      [
        ["note", memory.entries[0]?.text ?? ""],
        ["owner", "おはよう"],
        ["self", "はい、社長。"],
      ],
    );

    const view = await service.view();
    assert.equal(view.employees[0]?.tokens.totalTokens, 120);
    assert.equal(view.employees[0]?.tokens.runs, 1);

    const brief = await readFile(
      join(store.roomOf(hired.id), "CLAUDE.md"),
      "utf8",
    );
    assert.match(brief, /あなたは「ソラ」です/u);
    assert.match(brief, /CONSTITUTION\.md/u);
    // Working the PC, ask everything once, before and when stopping (ADR 0102).
    assert.match(brief, /先にまとめて1回で聞いてください/u);
    const agents = await readFile(
      join(store.roomOf(hired.id), "AGENTS.md"),
      "utf8",
    );
    assert.equal(agents, brief);
  } finally {
    await cleanup();
  }
});

test("the next conversation resumes the same provider session, and a contract change starts fresh", async () => {
  const bridge = new ScriptedBridge();
  bridge.final = { text: "了解です。" };
  const { service, store, cleanup } = await company(bridge);
  try {
    const hired = await service.hire(hireSora);
    await (
      await service.talk(hired.id, { text: "一回目" })
    ).done;
    await (
      await service.talk(hired.id, { text: "二回目" })
    ).done;
    assert.equal(bridge.started[1]?.sessionMode, "resume");
    assert.equal(bridge.started[1]?.session?.sessionId, "session-run-0001");

    // The same person, now paid through the API: their memory stays theirs,
    // but the provider conversation opened on the plan is not carried over.
    const session = await store.session(hired.id);
    assert.ok(session);
    await store.saveSession(hired.id, { ...session, agency: "anthropic-api" });
    await (
      await service.talk(hired.id, { text: "三回目" })
    ).done;
    assert.equal(bridge.started[2]?.sessionMode, "new");
  } finally {
    await cleanup();
  }
});

test("a Codex employee runs read-only and never asks, and each run counts what its thread grew by", async () => {
  const bridge = new ScriptedBridge();
  bridge.events = [
    { kind: "approval_requested", requestId: "req-9" },
    {
      kind: "usage_updated",
      usage: {
        scope: "provider_session",
        totalTokens: 9000,
        lastTurnTokens: 450,
      },
    },
  ];
  bridge.final = {
    text: "見ました。",
    session: { provider: "codex", threadId: "thread-1", sessionId: "thread-1" },
  };
  const { service, cleanup } = await company(bridge);
  try {
    const hired = await service.hire({
      ...hireSora,
      name: "カイ",
      agency: "openai-plan",
      tool: "codex",
    });
    await (
      await service.talk(hired.id, { text: "見て" })
    ).done;
    const request = bridge.started[0];
    assert.equal(request?.provider, "codex");
    assert.equal(request?.sandboxMode, "read-only");
    assert.equal(request?.approvalPolicy, "never");
    assert.equal(bridge.approvals[0]?.decision, "decline");
    // A new thread: the whole of it is this run's (ADR 0112).
    let view = await service.view();
    assert.equal(view.employees[0]?.tokens.totalTokens, 9000);

    // The thread continued: only what it grew by, not its total again, and
    // not its last call alone.
    bridge.events = [
      {
        kind: "usage_updated",
        usage: {
          scope: "provider_session",
          totalTokens: 9800,
          inputTokens: 9500,
          outputTokens: 300,
          lastTurnTokens: 450,
        },
      },
    ];
    await (
      await service.talk(hired.id, { text: "もう一度" })
    ).done;
    assert.equal(bridge.started[1]?.sessionMode, "resume");
    view = await service.view();
    assert.equal(view.employees[0]?.tokens.totalTokens, 9800);
    assert.equal(view.employees[0]?.tokens.unmeasured, undefined);
  } finally {
    await cleanup();
  }
});

test("Codex is not started when Mind Atlas cannot use the route that keeps its sandbox", async () => {
  const bridge = new ScriptedBridge();
  bridge.capabilityList = [
    {
      provider: "codex",
      route: "codex-exec",
      available: false,
      reason: "probe failed",
    },
  ];
  const { service, cleanup } = await company(bridge);
  try {
    const hired = await service.hire({
      ...hireSora,
      agency: "openai-plan",
      tool: "codex",
    });
    assert.equal(hired.reachable, false);
    const { turn } = await service.talk(hired.id, { text: "やあ" });
    assert.equal(turn.status, "failed");
    assert.match(turn.error, /安全な経路/u);
    assert.equal(bridge.started.length, 0);
  } finally {
    await cleanup();
  }
});

test("a run that reports the fallback route is stopped and not recorded as an answer", async () => {
  const bridge = new ScriptedBridge();
  bridge.events = [
    { kind: "warning", code: "route_fallback", message: "Using codex-exec" },
  ];
  bridge.final = { text: "（古い経路での返事）" };
  const { service, cleanup } = await company(bridge);
  try {
    const hired = await service.hire({
      ...hireSora,
      agency: "openai-plan",
      tool: "codex",
    });
    const { turn, done } = await service.talk(hired.id, { text: "やあ" });
    await done;
    assert.deepEqual(bridge.interrupted, ["run-0001"]);
    const finished = await service.turn(turn.id);
    assert.equal(finished.status, "failed");
    const memory = await service.memory(hired.id);
    assert.ok(memory.entries.every((entry) => entry.kind !== "self"));
  } finally {
    await cleanup();
  }
});

test("an employee whose contract has no route says why instead of looking idle", async () => {
  const bridge = new ScriptedBridge();
  const { service, cleanup } = await company(bridge);
  try {
    const viaApi = await service.hire({
      ...hireSora,
      name: "レン",
      agency: "openai-api",
      tool: "codex",
    });
    assert.equal(viaApi.reachable, false);
    assert.equal(viaApi.state, "unavailable");
    assert.match(viaApi.reason, /API キー/u);
  } finally {
    await cleanup();
  }
});

test("when the bridge is not running, the office is told so and nobody is started", async () => {
  const bridge = new ScriptedBridge();
  bridge.unreachable = true;
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  try {
    const service = new CompanyService({
      store: new CompanyStore(dir),
      bridge,
      constitution: null,
      capabilityTtlMs: 0,
    });
    const hired = await service.hire(hireSora);
    assert.equal(hired.reachable, false);
    const view = await service.view();
    assert.equal(view.bridge.state, "unreachable");
    const { turn } = await service.talk(hired.id, { text: "いる？" });
    assert.equal(turn.status, "failed");
    assert.equal(bridge.started.length, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("talking again while a reply is still coming keeps the words and says them when free", async () => {
  const bridge = new ScriptedBridge();
  const { service, store, cleanup } = await company(bridge);
  try {
    const hired = await service.hire(hireSora);
    await store.saveTurn({
      id: "11111111-1111-4111-8111-111111111111",
      employeeId: hired.id,
      status: "running",
      said: "前の話",
      reply: "",
      error: "",
      startedAt: new Date().toISOString(),
      finishedAt: null,
      runId: "run-0009",
    });
    const kept = await service.talk(hired.id, { text: "次" });
    assert.equal(kept.turn.queued, true);
    assert.equal(bridge.started.length, 0);
    assert.deepEqual(
      (await store.queue()).map((one) => `${one.from}:${one.text}`),
      ["owner:次"],
    );
  } finally {
    await cleanup();
  }
});

test("a conversation a restarted server left running is picked up and finished", async () => {
  const bridge = new ScriptedBridge();
  bridge.events = [{ kind: "message_completed", text: "続きの返事です。" }];
  bridge.final = { status: "completed", text: "続きの返事です。" };
  const { service, store, cleanup } = await company(bridge);
  try {
    const hired = await service.hire(hireSora);
    const id = "22222222-2222-4222-8222-222222222222";
    await store.saveTurn({
      id,
      employeeId: hired.id,
      status: "running",
      said: "前の話",
      reply: "",
      error: "",
      startedAt: new Date().toISOString(),
      finishedAt: null,
      runId: "run-0042",
    });
    await service.view();
    await service.idle();
    const turn = await store.turn(id);
    assert.equal(turn?.status, "completed");
    assert.equal(turn?.reply, "続きの返事です。");
    const memory = await store.memory(hired.id);
    assert.equal(memory.at(-1)?.text, "続きの返事です。");
  } finally {
    await cleanup();
  }
});

test("a stream whose cancel never settles still ends at the end event", async () => {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(
        encoder.encode(
          'event: run\ndata: {"kind":"lifecycle"}\n\nevent: end\ndata: {}\n\n',
        ),
      );
      // The connection stays open after the end, as a live stream may.
    },
    cancel() {
      return new Promise<void>(() => {});
    },
  });
  const seen: string[] = [];
  await readEvents(body, async (name) => {
    seen.push(name);
    return name === "end" ? "stop" : "continue";
  });
  assert.deepEqual(seen, ["run", "end"]);
});

test("a revoked login is told to the owner as something to fix, not as a crash", async () => {
  const bridge = new ScriptedBridge();
  bridge.events = [
    {
      kind: "message_completed",
      text: "Failed to authenticate. API Error: 401 OAuth access token has been revoked.",
    },
  ];
  bridge.final = {
    status: "failed",
    text: "Failed to authenticate. API Error: 401 OAuth access token has been revoked.",
    error:
      "Failed to authenticate. API Error: 401 OAuth access token has been revoked.",
  };
  const { service, store, cleanup } = await company(bridge);
  try {
    const hired = await service.hire(hireSora);
    const { turn, done } = await service.talk(hired.id, { text: "こんにちは" });
    await done;
    const finished = await store.turn(turn.id);
    assert.equal(finished?.status, "failed");
    assert.match(finished?.error ?? "", /ログインし直してください/u);
    const memory = await store.memory(hired.id);
    assert.ok(
      memory.every((entry) => !entry.text.includes("Failed to authenticate")),
      "an error message is not something the employee said",
    );
  } finally {
    await cleanup();
  }
});

test("a run whose record still says running is taken as the stream ended it", async () => {
  // Seen with the real bridge (2026-10-07): the stream's lifecycle said
  // completed while the run's record, read at once, still said running.
  const bridge = new ScriptedBridge();
  bridge.events = [
    {
      kind: "message_completed",
      text: "第1条は、社長が会社の目的を決めることです。",
    },
    { kind: "lifecycle", status: "completed" },
  ];
  bridge.final = { status: "running", text: "" };
  const { service, store, cleanup } = await company(bridge);
  try {
    const hired = await service.hire(hireSora);
    const { turn, done } = await service.talk(hired.id, { text: "第1条は？" });
    await done;
    const finished = await store.turn(turn.id);
    assert.equal(finished?.status, "completed");
    assert.equal(
      finished?.reply,
      "第1条は、社長が会社の目的を決めることです。",
    );
  } finally {
    await cleanup();
  }
});

test("a record that catches up a moment later is waited for", async () => {
  const bridge = new ScriptedBridge();
  bridge.events = [{ kind: "message_completed", text: "はい。" }];
  let reads = 0;
  const describe = bridge.describe.bind(bridge);
  bridge.describe = async (runId: string) => {
    reads += 1;
    const read = await describe(runId);
    return read && reads < 3 ? { ...read, status: "running" } : read;
  };
  const { service, store, cleanup } = await company(bridge);
  try {
    const hired = await service.hire(hireSora);
    const { turn, done } = await service.talk(hired.id, { text: "やあ" });
    await done;
    assert.equal((await store.turn(turn.id))?.status, "completed");
    assert.ok(reads >= 3);
    // The session is in the record, so the next conversation resumes it.
    assert.ok(await store.session(hired.id));
  } finally {
    await cleanup();
  }
});

test("an employee may read and look things up in their room, and is told not to change anything", async () => {
  const bridge = new ScriptedBridge();
  bridge.events = [{ kind: "message_completed", text: "はい。" }];
  const { service, store, cleanup } = await company(bridge);
  try {
    const hired = await service.hire(hireSora);
    const { done } = await service.talk(hired.id, { text: "やあ" });
    await done;
    const brief = await readFile(
      join(store.roomOf(hired.id), "CLAUDE.md"),
      "utf8",
    );
    assert.match(brief, /許可を取らずにしてかまいません/u);
    assert.match(brief, /書き換えたり/u);
  } finally {
    await cleanup();
  }
});

test("a stream Mind Atlas ends at a finished command is resumed until the run ends", async () => {
  // Seen 2026-10-07: the bridge closed the live stream at command_completed
  // (status "completed") while the run went on to answer.
  class CuttingBridge extends ScriptedBridge {
    readonly asked: number[] = [];
    readonly all: Omit<RunEvent, "sequence">[] = [
      { kind: "message_completed", text: "読みます。" },
      { kind: "command_started", command: "Get-Content CONSTITUTION.md" },
      { kind: "command_completed", status: "completed" },
      { kind: "message_completed", text: "第1条は社長が決めることです。" },
      { kind: "lifecycle", status: "completed" },
    ];
    override async follow(
      runId: string,
      onEvent: (event: RunEvent) => Promise<void> | void,
      since = 0,
    ): Promise<void> {
      void runId;
      this.asked.push(since);
      for (const [index, event] of this.all.entries()) {
        const sequence = index + 1;
        if (sequence <= since) continue;
        await onEvent({ ...event, sequence } as RunEvent);
        if (event["kind"] === "command_completed") return; // the cut
      }
    }
  }
  const bridge = new CuttingBridge();
  bridge.final = { status: "running", text: "" };
  const { service, store, cleanup } = await company(bridge);
  try {
    const hired = await service.hire(hireSora);
    const { turn, done } = await service.talk(hired.id, { text: "第1条は？" });
    await done;
    const finished = await store.turn(turn.id);
    assert.equal(finished?.status, "completed");
    assert.equal(finished?.reply, "第1条は社長が決めることです。");
    assert.deepEqual(bridge.asked, [0, 3]);
  } finally {
    await cleanup();
  }
});

// ------------------------------------------------------------ fallen, woken

/** A bridge whose Claude Code Pro sign-in the test decides. */
class SigningBridge extends ScriptedBridge {
  signedIn = true;
  codes: string[] = [];
  since = "";
  async claudeSignedIn() {
    return { signedIn: this.signedIn, since: this.since };
  }
  async startClaudeLogin() {
    return {
      id: "11111111-2222-4333-8444-555555555555",
      status: "waiting" as const,
      url: "https://claude.com/cai/oauth/authorize?code=true",
      detail: "",
    };
  }
  async sendClaudeLoginCode(loginId: string, code: string) {
    this.codes.push(code);
    const ok = code === "good";
    if (ok) {
      this.signedIn = true;
      this.since = new Date().toISOString();
    }
    return {
      id: loginId,
      status: ok ? ("done" as const) : ("failed" as const),
      url: "",
      detail: ok ? "" : "The login did not complete.",
    };
  }
}

test("a Claude plan employee is fallen while Claude is signed out, and only they are", async () => {
  const bridge = new SigningBridge();
  bridge.signedIn = false;
  const { service, cleanup } = await company(bridge);
  try {
    const sora = await service.hire(hireSora);
    const aoi = await service.hire({
      name: "アオイ",
      look: "look-d",
      agency: "openai-plan",
      tool: "codex",
    });
    const api = await service.hire({
      name: "リク",
      look: "look-b",
      agency: "anthropic-api",
      tool: "claude-code",
    });
    const view = await service.view();
    const fallen = Object.fromEntries(
      view.employees.map((one) => [one.id, one.fallen]),
    );
    assert.deepEqual(fallen, {
      [sora.id]: true,
      [aoi.id]: false,
      [api.id]: false,
    });
    await assert.rejects(
      service.talk(sora.id, { text: "おはよう" }),
      /倒れています/u,
    );
    assert.equal(bridge.started.length, 0);
  } finally {
    await cleanup();
  }
});

test("a conversation that failed for a revoked login leaves them fallen until woken", async () => {
  const bridge = new SigningBridge();
  bridge.events = [{ kind: "lifecycle", status: "failed" }];
  bridge.final = {
    status: "failed",
    text: "",
    error:
      "Failed to authenticate. API Error: 401 OAuth access token has been revoked.",
  };
  const { service, cleanup } = await company(bridge);
  try {
    const sora = await service.hire(hireSora);
    const { done } = await service.talk(sora.id, { text: "おはよう" });
    await done;
    // Claude still reads as signed in; the revoked login shows only in use.
    assert.equal((await service.view()).employees[0]?.fallen, true);

    const wake = await service.wake(sora.id);
    assert.equal(wake.status, "waiting");
    assert.match(wake.url, /^https:\/\/claude\.com\//u);
    const wrong = await service.wakeWithCode(sora.id, {
      loginId: wake.loginId,
      code: "bad",
    });
    assert.equal(wrong.status, "failed");
    assert.equal((await service.view()).employees[0]?.fallen, true);
    const right = await service.wakeWithCode(sora.id, {
      loginId: wake.loginId,
      code: " good ",
    });
    assert.equal(right.status, "done");
    assert.deepEqual(bridge.codes, ["bad", "good"]);
    assert.equal((await service.view()).employees[0]?.fallen, false);
  } finally {
    await cleanup();
  }
});

/** What DeepSeek's endpoint said through Claude Code on 2026-12-16. */
const NO_BALANCE =
  "API Error: 402 Insufficient Balance (request_id: 00000000-0000-0000-0000-000000000000)";

test("an employee whose agency's money ran out is woken by nothing but the owner (ADR 0178)", async () => {
  const bridge = new ScriptedBridge();
  bridge.events = [{ kind: "lifecycle", status: "failed" }];
  bridge.final = { status: "failed", text: "", error: NO_BALANCE };
  const { store, service, cleanup } = await company(bridge);
  try {
    const kohaku = await store.hire({
      name: "コハク",
      look: "look-a",
      agency: "deepseek-api",
      tool: "claude-code",
      model: "deepseek-flash",
      effort: "",
    });
    const first = await service.talk(kohaku.id, { text: "おはよう" });
    await first.done;
    // Said once, in the owner's words; not tried again in a new session.
    assert.equal(bridge.started.length, 1);
    const failed = await service.turn(first.turn.id);
    assert.equal(failed?.status, "failed");
    assert.match(failed?.error ?? "", /^派遣元の残高が切れています（/u);
    assert.match(failed?.error ?? "", /deepseek-flash/u);
    let view = (await service.view()).employees[0];
    assert.equal(view?.outOfCredit, true);
    assert.equal(view?.fallen, false, "not a lost sign-in: no login to offer");
    assert.equal(view?.resting, undefined, "not a limit: time does not end it");

    // A schedule waits, due, instead of failing once more.
    const at = new Date(Date.now() - 60_000).toISOString();
    await store.saveSchedules([
      {
        id: "schedule-credit",
        employeeId: kohaku.id,
        at,
        text: "朝の確認",
        by: "owner",
        createdAt: at,
      },
    ]);
    assert.equal(await service.runDueSchedules(), 0);
    assert.equal(bridge.started.length, 1);
    assert.equal((await store.schedules())[0]?.id, "schedule-credit");

    // The owner's own words go through: the way to try once they have paid.
    bridge.events = [
      { kind: "message_completed", text: "入金を確認しました。" },
    ];
    bridge.final = { text: "入金を確認しました。" };
    const again = await service.talk(kohaku.id, { text: "入金したよ" });
    await again.done;
    assert.equal(bridge.started.length, 2);
    view = (await service.view()).employees[0];
    assert.equal(view?.outOfCredit, undefined);
    // And what waited is said now, once.
    assert.equal(await service.runDueSchedules(), 1);
    for (let tries = 0; tries < 200; tries += 1) {
      const latest = await store.latestTurn(kohaku.id);
      if (latest?.status === "completed" || latest?.status === "failed") break;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.equal(bridge.started.length, 3);
    assert.match(wordsOf(bridge.started[2]?.prompt), /朝の確認/u);
    // What the schedule's turn sets going after it ends is done before the
    // folder goes.
    await service.idle();
  } finally {
    await cleanup();
  }
});

test("out of credit ends when the owner changes the model or the agency (ADR 0178)", async () => {
  const bridge = new ScriptedBridge();
  bridge.events = [{ kind: "lifecycle", status: "failed" }];
  bridge.final = { status: "failed", text: "", error: NO_BALANCE };
  const { store, service, cleanup } = await company(bridge);
  try {
    const kohaku = await store.hire({
      name: "コハク",
      look: "look-a",
      agency: "deepseek-api",
      tool: "claude-code",
      model: "deepseek-flash",
      effort: "",
    });
    const { done } = await service.talk(kohaku.id, { text: "おはよう" });
    await done;
    assert.equal((await service.view()).employees[0]?.outOfCredit, true);
    await store.updateProfile(kohaku.id, { model: "" });
    assert.equal((await service.view()).employees[0]?.outOfCredit, undefined);
  } finally {
    await cleanup();
  }
});

test("a colleague does not wake an employee out of credit; their words are kept (ADR 0178)", async () => {
  const bridge = new ScriptedBridge();
  bridge.events = [{ kind: "lifecycle", status: "failed" }];
  bridge.final = { status: "failed", text: "", error: NO_BALANCE };
  const { store, service, cleanup } = await company(bridge);
  try {
    const kohaku = await store.hire({
      name: "コハク",
      look: "look-a",
      agency: "deepseek-api",
      tool: "claude-code",
      model: "deepseek-flash",
      effort: "",
    });
    const { done } = await service.talk(kohaku.id, { text: "おはよう" });
    await done;
    assert.equal(bridge.started.length, 1);
    // Kept words are not said to them while the money is out.
    await store.saveQueue([
      {
        id: "q-1",
        to: kohaku.id,
        from: "openceo",
        text: "OpenCEO: 預けていた知らせです。",
        at: new Date().toISOString(),
      },
    ]);
    assert.equal(await service.deliverWaiting(), 0);
    assert.equal(bridge.started.length, 1);
    assert.equal((await store.queue()).length, 1);
  } finally {
    await cleanup();
  }
});

test("a run auto mode refused unchecked says so instead of showing Claude's last words (ADR 0159)", async () => {
  const bridge = new ScriptedBridge();
  bridge.events = [{ kind: "lifecycle", status: "failed" }];
  bridge.final = {
    status: "failed",
    text: "テストを走らせられませんでした。",
    error:
      "Claude Code's auto mode could not check 2 action(s) and refused them (Bash, Write; no_verdict).",
  };
  const { service, cleanup } = await company(bridge);
  try {
    const sora = await service.hire(hireSora);
    const { turn, done } = await service.talk(sora.id, { text: "テストして" });
    await done;
    const failed = await service.turn(turn.id);
    assert.match(failed.error, /auto モードの安全チェックが答えを出せず/u);
    assert.match(failed.error, /2件の操作（Bash, Write）/u);
    assert.match(failed.error, /危ないと判断されたのではありません/u);
    assert.match(failed.error, /「慎重」/u);
  } finally {
    await cleanup();
  }
});

test("only a Claude plan employee can be woken", async () => {
  const { service, cleanup } = await company(new SigningBridge());
  try {
    const aoi = await service.hire({
      name: "アオイ",
      look: "look-d",
      agency: "openai-plan",
      tool: "codex",
    });
    await assert.rejects(service.wake(aoi.id), /倒れていません/u);
  } finally {
    await cleanup();
  }
});

test("signing in again in a terminal wakes them too", async () => {
  const bridge = new SigningBridge();
  bridge.events = [{ kind: "lifecycle", status: "failed" }];
  bridge.final = {
    status: "failed",
    text: "",
    error: "401 OAuth access token has been revoked.",
  };
  const { service, cleanup } = await company(bridge);
  try {
    const sora = await service.hire(hireSora);
    const { done } = await service.talk(sora.id, { text: "おはよう" });
    await done;
    assert.equal((await service.view()).employees[0]?.fallen, true);
    bridge.since = new Date(Date.now() + 1000).toISOString();
    // The sign-in is asked again once the cached answer is old.
    (service as unknown as { signIn: unknown }).signIn = null;
    assert.equal((await service.view()).employees[0]?.fallen, false);
  } finally {
    await cleanup();
  }
});

test("an Anthropic API employee's reported cost comes off the owner's budget", async () => {
  const bridge = new ScriptedBridge();
  bridge.events = [
    { kind: "message_completed", text: "はい。" },
    {
      kind: "usage_updated",
      usage: { scope: "provider_session", totalTokens: 100, costUsd: 0.25 },
    },
    { kind: "lifecycle", status: "completed" },
  ];
  bridge.final = { status: "completed", text: "はい。" };
  const { service, store, cleanup } = await company(bridge);
  try {
    await service.setApiBudget({ vendor: "anthropic", usd: "10" });
    const api = await service.hire({
      name: "リク",
      look: "look-b",
      agency: "anthropic-api",
      tool: "claude-code",
    });
    const plan = await service.hire(hireSora);
    for (const one of [api, plan]) {
      const { done } = await service.talk(one.id, { text: "こんにちは" });
      await done;
    }
    const [budget] = budgetsFrom(await store.ledger());
    // Only the API employee's run counts; the plan is not paid per call.
    assert.equal(budget?.spentMicroUsd, 250_000);
    await assert.rejects(
      service.setApiBudget({ vendor: "anthropic", usd: "abc" }),
      /ドル/u,
    );
  } finally {
    await cleanup();
  }
});

test("the owner sets roles, and each brief carries them", async () => {
  const { service, store, cleanup } = await company(new ScriptedBridge());
  try {
    const kei = await service.hire(hireSora);
    const aoi = await service.hire({
      name: "アオイ",
      look: "look-d",
      agency: "openai-plan",
      tool: "codex",
    });
    await service.setRole(kei.id, { text: "開発リーダー\n開発を率いる。" });
    await service.setRole(aoi.id, {
      text: "リサーチ担当\n調べものをする。",
      reportsTo: kei.id,
    });
    await assert.rejects(
      service.setRole(kei.id, { reportsTo: aoi.id }),
      /下にいる/u,
    );
    await assert.rejects(service.setRole(kei.id, { text: "" }), /役職/u);
    const view = await service.view();
    assert.equal(
      view.employees.find((one) => one.id === aoi.id)?.role?.reportsTo,
      kei.id,
    );
    const { done } = await service.talk(aoi.id, { text: "おはよう" });
    await done;
    const brief = await readFile(
      join(store.roomOf(aoi.id), "AGENTS.md"),
      "utf8",
    );
    assert.match(brief, /役職: リサーチ担当/u);
    assert.match(brief, /上司: ソラ/u);
  } finally {
    await cleanup();
  }
});

// ------------------------------------------------------ the conversation

/** A company whose runs get the colleague tools, and a bridge that answers. */
async function talkingCompany() {
  const bridge = new ScriptedBridge();
  bridge.events = [
    { kind: "message_completed", text: "了解です。" },
    { kind: "lifecycle", status: "completed" },
  ];
  bridge.final = { status: "completed", text: "了解です。" };
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  const store = new CompanyStore(dir);
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
    colleagueServer: {
      command: "node",
      args: ["colleague-mcp.js"],
      origin: "http://127.0.0.1:3000",
    },
  });
  return {
    bridge,
    store,
    service,
    cleanup: () => rm(dir, { recursive: true, force: true }),
  };
}

const tokenOf = (request: StartRunRequest | undefined): string =>
  request?.extraMcpServers?.[0]?.env["OPENCEO_RUN_TOKEN"] ?? "";

test("talking to everybody reaches everybody who can answer, and is logged once", async () => {
  const { bridge, store, service, cleanup } = await talkingCompany();
  try {
    const sora = await service.hire(hireSora);
    const aoi = await service.hire({
      name: "アオイ",
      look: "look-d",
      agency: "openai-plan",
      tool: "codex",
    });
    const glm = await service.hire({
      name: "ミナ",
      look: "look-c",
      agency: "glm-api",
      tool: "claude-code",
    });
    const result = await service.broadcast({ text: "今週は品質を優先して" });
    await service.idle();
    assert.deepEqual(result.sent.map((one) => one.name).sort(), [
      "アオイ",
      "ソラ",
    ]);
    assert.deepEqual(
      result.skipped.map((one) => one.name),
      ["ミナ"],
    );
    assert.deepEqual(
      bridge.started.map((one) => wordsOf(one.prompt)),
      [
        "社長（全員へ）: 今週は品質を優先して",
        "社長（全員へ）: 今週は品質を優先して",
      ],
    );
    const log = await store.companyLog();
    assert.equal(log.filter((one) => one.to === "all").length, 1);
    assert.deepEqual(
      log
        .filter((one) => one.to === "owner")
        .map((one) => one.from)
        .sort(),
      [aoi.id, sora.id].sort(),
    );
    const memory = await store.memory(glm.id);
    assert.equal(memory.at(-1)?.text, "（全員へ）今週は品質を優先して");
  } finally {
    await cleanup();
  }
});

test("an employee asks a colleague with the run's token, and waits for the answer", async () => {
  const { bridge, store, service, cleanup } = await talkingCompany();
  try {
    const sora = await service.hire(hireSora);
    const aoi = await service.hire({
      name: "アオイ",
      look: "look-d",
      agency: "openai-plan",
      tool: "codex",
    });
    await service.setRole(aoi.id, { text: "リサーチ担当\n調べものをする。" });
    await service.setRole(sora.id, { text: "開発リーダー\n開発を率いる。" });
    const { done } = await service.talk(sora.id, {
      text: "競合を調べてもらって",
    });
    await done;
    const token = tokenOf(bridge.started[0]);
    assert.ok(token.length >= 20);
    assert.equal(bridge.started[0]?.extraMcpServers?.[0]?.name, "openceo");

    const listed = await service.colleagues(token);
    assert.deepEqual(
      listed.map((one) => `${one.name}:${one.title}:${String(one.available)}`),
      ["アオイ:リサーチ担当:true"],
    );

    const answer = await service.askColleague(token, {
      name: "アオイ",
      message: "競合を3社調べて",
    });
    assert.deepEqual(answer, {
      answered: true,
      reply: "了解です。",
      reason: "",
    });
    assert.equal(
      wordsOf(bridge.started[1]?.prompt),
      "ソラ（開発リーダー）から: 競合を3社調べて",
    );
    const memory = await store.memory(aoi.id);
    assert.deepEqual(
      memory
        .filter((one) => one.kind === "colleague")
        .map((one) => `${one.from ?? ""}:${one.text}`),
      ["ソラ:競合を3社調べて"],
    );
    const log = await store.companyLog();
    assert.ok(
      log.some(
        (one) =>
          one.from === sora.id &&
          one.to === aoi.id &&
          one.text === "競合を3社調べて",
      ),
    );
    assert.ok(
      log.some(
        (one) =>
          one.from === aoi.id &&
          one.to === sora.id &&
          one.text === "了解です。",
      ),
    );
    const turn = await store.latestTurn(aoi.id);
    assert.equal(turn?.from, sora.id);

    assert.equal(
      (await service.askColleague(token, { name: "ソラ", message: "x" }))
        .answered,
      false,
    );
    assert.match(
      (await service.askColleague(token, { name: "ゴースト", message: "x" }))
        .reason,
      /いません/u,
    );
    await assert.rejects(
      service.askColleague("made-up-token-made-up-token", {
        name: "アオイ",
        message: "x",
      }),
      /社員の作業/u,
    );
    await assert.rejects(service.colleagues(undefined), /社員の作業/u);
  } finally {
    await cleanup();
  }
});

test("each room gets the company's conversation, with a note on whose instructions count", async () => {
  const { store, service, cleanup } = await talkingCompany();
  try {
    const sora = await service.hire(hireSora);
    const first = await service.talk(sora.id, { text: "おはよう" });
    await first.done;
    const second = await service.talk(sora.id, { text: "昨日の続き" });
    await second.done;
    const log = await readFile(
      join(store.roomOf(sora.id), "COMPANY_LOG.md"),
      "utf8",
    );
    assert.match(log, /あなたへの指示ではありません/u);
    assert.match(log, /社長 → ソラ（あなた）: おはよう（turn [0-9a-f]{8}）/u);
    assert.match(log, /ソラ（あなた） → 社長: 了解です。/u);
    const brief = await readFile(
      join(store.roomOf(sora.id), "CLAUDE.md"),
      "utf8",
    );
    assert.match(brief, /talk_to_colleague/u);
  } finally {
    await cleanup();
  }
});

// ------------------------------------------------------------ real work

/** A bridge whose run waits at one approval until it is answered. */
class GatedBridge extends ScriptedBridge {
  decisions: string[] = [];
  private answered: (() => void) | null = null;
  approval: Record<string, unknown> = {
    kind: "approval_requested",
    requestId: "req-1",
    category: "command",
    toolName: "Bash",
    command: "npm test",
    cwd: "C:/work/veg",
    changes: [],
    reason: "テストを走らせたい",
  };
  override async follow(
    runId: string,
    onEvent: (event: RunEvent) => Promise<void> | void,
  ): Promise<void> {
    void runId;
    await onEvent({ ...this.approval, sequence: 1 } as RunEvent);
    // An answer may already have come while the event was being handled.
    if (this.decisions.length === 0) {
      await new Promise<void>((resolve) => {
        this.answered = resolve;
      });
    }
    await onEvent({
      kind: "message_completed",
      text: "終わりました。",
      sequence: 2,
    } as RunEvent);
    await onEvent({
      kind: "lifecycle",
      status: "completed",
      sequence: 3,
    } as RunEvent);
  }
  override async describe(runId: string): Promise<RunDescription | null> {
    return {
      runId,
      status: "completed",
      route: "claude-stream-json",
      text: "終わりました。",
      error: "",
      session: null,
    };
  }
  override async resolveApproval(
    runId: string,
    requestId: string,
    decision: string,
  ): Promise<void> {
    this.decisions.push(`${requestId}:${decision}`);
    this.answered?.();
  }
}

async function workCompany(now: () => Date = () => new Date()) {
  const bridge = new GatedBridge();
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  const store = new CompanyStore(dir);
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
    now,
  });
  const folder = await mkdtemp(join(tmpdir(), "openceo-project-"));
  return {
    bridge,
    store,
    service,
    folder,
    cleanup: async () => {
      await rm(dir, { recursive: true, force: true });
      await rm(folder, { recursive: true, force: true });
    },
  };
}

test("in standard work, an action auto mode cannot check waits for the owner, marked as unchecked (ADR 0159)", async () => {
  const { bridge, service, store, folder, cleanup } = await workCompany();
  try {
    const sora = await service.hire(hireSora);
    const project = await store.addProject({
      name: "veg",
      folder,
      atlasCard: "veg",
    });
    bridge.approval = {
      ...bridge.approval,
      command: "rm -rf build",
      reason: "Auto mode could not check this action.",
      autoModeUnchecked: true,
    };
    const working = await service.work(sora.id, {
      projectId: project.id,
      text: "ビルドを片付けて",
    });
    const settings = bridge.started[0]?.claudeSettings ?? {};
    assert.equal(settings["permissionMode"], "auto");
    assert.equal(settings["askWhenAutoModeCannotCheck"], "true");
    let pending = null;
    for (let tries = 0; tries < 50 && !pending; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      pending = (await service.view()).employees[0]?.approval ?? null;
    }
    assert.ok(pending, "the unchecked action waits for the owner");
    assert.deepEqual(bridge.decisions, []);
    assert.ok(pending.reason.startsWith(AUTO_MODE_UNCHECKED_NOTE));
    await service.decide({
      requestId: pending.requestId,
      fingerprint: pending.fingerprint,
      decision: "allow",
    });
    await working.done;
    assert.deepEqual(bridge.decisions, ["req-1:allow"]);
  } finally {
    await cleanup();
  }
});

test("careful and trusted work and every conversation do not ask Claude to bring unchecked actions (ADR 0159)", async () => {
  const { bridge, service, store, folder, cleanup } = await workCompany();
  try {
    const sora = await service.hire(hireSora);
    const project = await store.addProject({
      name: "veg",
      folder,
      atlasCard: "veg",
    });
    bridge.approval = { ...bridge.approval, command: "Get-Content notes.md" };
    const talk = await service.talk(sora.id, { text: "読んで" });
    await talk.done;
    for (const access of ["careful", "trusted"] as const) {
      await store.setAccess(sora.id, access);
      const working = await service.work(sora.id, {
        projectId: project.id,
        text: "読んで",
      });
      await working.done;
    }
    assert.equal(bridge.started.length, 3);
    for (const request of bridge.started) {
      assert.equal(
        request.claudeSettings["askWhenAutoModeCannotCheck"],
        undefined,
      );
    }
    assert.deepEqual(
      bridge.started.map((one) => one.claudeSettings["permissionMode"]),
      ["default", "default", "bypassPermissions"],
    );
  } finally {
    await cleanup();
  }
});

test("work asks the bridge to wait for Claude's background work; a conversation does not (ADR 0160)", async () => {
  const { bridge, service, store, folder, cleanup } = await workCompany();
  try {
    const sora = await service.hire(hireSora);
    const project = await store.addProject({
      name: "veg",
      folder,
      atlasCard: "veg",
    });
    bridge.approval = { ...bridge.approval, command: "Get-Content notes.md" };
    const talk = await service.talk(sora.id, { text: "読んで" });
    await talk.done;
    for (const access of ["careful", "standard", "trusted"] as const) {
      await store.setAccess(sora.id, access);
      const working = await service.work(sora.id, {
        projectId: project.id,
        text: "生成して公開して",
      });
      await working.done;
    }
    assert.deepEqual(
      bridge.started.map((one) => one.claudeSettings["waitForBackground"]),
      [undefined, "true", "true", "true"],
    );
  } finally {
    await cleanup();
  }
});

/** A conversation held open until released; the work after it asks as usual. */
class ConversationThenWorkBridge extends GatedBridge {
  private hold: (() => void) | null = null;
  private holding = true;
  release(): void {
    this.holding = false;
    this.hold?.();
  }
  override async follow(
    runId: string,
    onEvent: (event: RunEvent) => Promise<void> | void,
  ): Promise<void> {
    if (this.started.length === 1 && this.holding) {
      await new Promise<void>((resolve) => {
        this.hold = resolve;
      });
      await onEvent({
        kind: "message_completed",
        text: "進めます。",
        sequence: 1,
      } as RunEvent);
      await onEvent({
        kind: "lifecycle",
        status: "completed",
        sequence: 2,
      } as RunEvent);
      return;
    }
    await super.follow(runId, onEvent);
  }
}

test("the owner asking is the approval: the work goes on in its project without asking again, within the request (ADR 0098)", async () => {
  const bridge = new ConversationThenWorkBridge();
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  const folder = await mkdtemp(join(tmpdir(), "openceo-r10-"));
  const store = new CompanyStore(dir);
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
    colleagueServer: {
      command: "node",
      args: ["colleague-mcp.js"],
      origin: "http://127.0.0.1:3000",
    },
  });
  const latest = async (id: string) => {
    for (let tries = 0; tries < 400; tries += 1) {
      const turn = await store.latestTurn(id);
      if (turn?.projectId && turn.status === "completed") return turn;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    return await store.latestTurn(id);
  };
  try {
    const tsumugi = await service.hire({ ...hireSora, name: "ツムギ" });
    const riku = await service.hire({ ...hireSora, name: "リク" });
    await store.addProject({ name: "r10", folder, atlasCard: "R10" });

    // The owner asks in conversation; ツムギ sends the work to herself.
    const talk = await service.talk(tsumugi.id, {
      text: "今日のにっちを公開して",
    });
    const token = tokenOf(bridge.started[0]);
    const brief = await readFile(
      join(store.roomOf(tsumugi.id), "CLAUDE.md"),
      "utf8",
    );
    assert.match(brief, /それが取りかかる合図で、社長の承認です/u);
    assert.match(
      brief,
      /「この会話ではできない」「控え室は読み取り専用」と返して止まらない/u,
    );
    const assigned = (await service.useTool(token, {
      tool: "assign_work",
      args: {
        name: "ツムギ",
        project: "r10",
        request: "今日のにっちの note を公開する",
      },
    })) as { answered: boolean; reply: string };
    assert.equal(assigned.answered, true);
    assert.match(assigned.reply, /承認済みとして進みます/u);
    // In the work, a command in r10's folder.
    bridge.approval = {
      ...bridge.approval,
      requestId: "req-2",
      command: "python post.py --today",
      cwd: folder,
    };
    bridge.release();
    await talk.done;
    const work = await latest(tsumugi.id);
    assert.equal(work?.granted?.said, "今日のにっちを公開して");
    assert.match(
      bridge.started[1]?.instructions ?? "",
      /社長の言葉:「今日のにっちを公開して」/u,
    );
    assert.match(
      bridge.started[1]?.instructions ?? "",
      /社長の言葉にない公開・送信・支払い/u,
    );
    assert.deepEqual(
      work?.approvals?.map((one) => [one.summary, one.decision, one.because]),
      [["python post.py --today", "allowed", "request"]],
    );

    // What the request covers: its project's folder and the company's rooms
    // (リク's handover, for one); not anywhere else, not unasked work.
    const covered = (turn: unknown, path: string, category = "file") =>
      (
        service as unknown as {
          coveredByRequest: (
            turn: unknown,
            content: unknown,
          ) => Promise<boolean>;
        }
      ).coveredByRequest(turn, {
        category,
        cwd: category === "command" ? path : "",
        changes: category === "command" ? [] : [{ path }],
      });
    assert.equal(
      await covered(
        work,
        join(store.roomOf(riku.id), "note", "progress-100.json"),
      ),
      true,
    );
    assert.equal(await covered(work, join(folder, "x.txt")), true);
    assert.equal(await covered(work, join(tmpdir(), "elsewhere.txt")), false);
    assert.equal(await covered(work, "C:/Windows", "command"), false);
    assert.equal(
      await covered({ ...work, granted: undefined }, join(folder, "x.txt")),
      false,
    );

    // ツムギ notes her duty, and it is in her brief from then on.
    assert.deepEqual(
      await service.useTool(token, {
        tool: "note_my_duty",
        args: {
          duty: "にっちの note 公開（毎日20本まで）",
          project: "r10",
          where: "リクの控え室の note/progress-100.json",
        },
      }),
      { noted: true },
    );
    assert.equal(
      (
        (await service.useTool(token, {
          tool: "note_my_duty",
          args: { duty: "x", project: "ないプロジェクト", where: "y" },
        })) as { noted: boolean }
      ).noted,
      false,
    );
    const again = await service.talk(tsumugi.id, { text: "にっちの投稿して" });
    await again.done;
    const later = await readFile(
      join(store.roomOf(tsumugi.id), "CLAUDE.md"),
      "utf8",
    );
    assert.match(later, /# あなたの担当の仕事/u);
    assert.match(
      later,
      /にっちの note 公開（毎日20本まで）\n {2}- プロジェクト: r10\n {2}- 見るところ: リクの控え室の note\/progress-100\.json/u,
    );
    assert.deepEqual(
      await service.useTool(tokenOf(bridge.started.at(-1)), {
        tool: "forget_my_duty",
        args: { duty: "にっちの note 公開（毎日20本まで）" },
      }),
      { forgotten: true },
    );
  } finally {
    await service.idle().catch(() => undefined);
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
    await rm(folder, { recursive: true, force: true });
  }
});

test("a look between a talk and the work it gave itself says work is starting, never free (11/07)", async () => {
  const bridge = new ConversationThenWorkBridge();
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  const folder = await mkdtemp(join(tmpdir(), "openceo-r10-"));
  const looks: Array<{
    state: string;
    starting: string | null;
    last: string | null;
  }> = [];
  let service: CompanyService | null = null;
  // Looks at the office the moment the talk is kept as finished: the gap
  // the owner saw as 待機中.
  class Looking extends CompanyStore {
    override async saveTurn(turn: TurnView): Promise<void> {
      await super.saveTurn(turn);
      if (service && turn.status === "completed" && !turn.projectId) {
        const one = (await service.view()).employees.find(
          (e) => e.id === turn.employeeId,
        );
        looks.push({
          state: one?.state ?? "",
          starting: one?.startingWork?.what ?? null,
          last: one?.lastTurn?.status ?? null,
        });
      }
    }
  }
  const store = new Looking(dir);
  service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
    colleagueServer: {
      command: "node",
      args: ["colleague-mcp.js"],
      origin: "http://127.0.0.1:3000",
    },
  });
  try {
    const tsumugi = await service.hire({ ...hireSora, name: "ツムギ" });
    await store.addProject({ name: "r10", folder, atlasCard: "R10" });
    const talk = await service.talk(tsumugi.id, {
      text: "今日のにっちを公開して",
    });
    await service.useTool(tokenOf(bridge.started[0]), {
      tool: "assign_work",
      args: {
        name: "ツムギ",
        project: "r10",
        request: "今日のにっちの note を公開する",
      },
    });
    bridge.release();
    await talk.done;
    assert.deepEqual(looks[0], {
      state: "idle",
      starting: "今日のにっちの note を公開する",
      last: "completed",
    });
    // Once the work's turn is kept, it is work, not about to be.
    let work: TurnView | null = null;
    for (let tries = 0; tries < 400 && !work; tries += 1) {
      const latest = await store.latestTurn(tsumugi.id);
      if (latest?.projectId) work = latest;
      else await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.ok(work, "the work started");
    const after = (await service.view()).employees.find(
      (e) => e.id === tsumugi.id,
    );
    assert.equal(after?.startingWork, undefined);
  } finally {
    await rm(dir, { recursive: true, force: true });
    await rm(folder, { recursive: true, force: true });
  }
});

test("turns are read once and kept; a file written since, here or elsewhere, is read again (11/07)", async () => {
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  try {
    const here = new CompanyStore(dir);
    const elsewhere = new CompanyStore(dir);
    const base: TurnView = {
      id: "turn-one",
      employeeId: "employee-one",
      status: "running",
      said: "やって",
      reply: "",
      error: "",
      startedAt: "2026-11-07T01:00:00.000Z",
      finishedAt: null,
      runId: null,
    };
    await here.saveTurn(base);
    assert.equal((await here.latestTurn("employee-one"))?.status, "running");
    // Another process (or store) finishes it: seen, not the kept copy.
    await elsewhere.saveTurn({
      ...base,
      status: "completed",
      reply: "終わりました。長い返事です。",
      finishedAt: "2026-11-07T01:05:00.000Z",
    });
    assert.equal((await here.latestTurn("employee-one"))?.status, "completed");
    await elsewhere.saveTurn({
      ...base,
      id: "turn-two",
      employeeId: "employee-two",
    });
    const all = await here.turnsByEmployee();
    assert.deepEqual([...all.keys()].sort(), ["employee-one", "employee-two"]);
    await rm(join(dir, "companies", "default", "turns", "turn-two.json"));
    assert.equal((await here.turnsByEmployee()).has("employee-two"), false);
    assert.equal(await here.latestTurn("employee-two"), null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("work a colleague asked for, not the owner, still waits for the owner (ADR 0098)", async () => {
  const bridge = new GatedBridge();
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  const folder = await mkdtemp(join(tmpdir(), "openceo-r10-"));
  const store = new CompanyStore(dir);
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
    colleagueServer: {
      command: "node",
      args: ["colleague-mcp.js"],
      origin: "http://127.0.0.1:3000",
    },
  });
  try {
    const kai = await service.hire({ ...hireSora, name: "カイ" });
    await service.hire({ ...hireSora, name: "ツムギ" });
    await service.setSecretary({ employeeId: kai.id });
    await store.addProject({ name: "r10", folder, atlasCard: "R10" });
    // カイ is in a conversation a colleague started, not the owner.
    await store.saveTurn({
      id: "t-from-colleague",
      employeeId: kai.id,
      status: "running",
      said: "公開しておいて",
      reply: "",
      error: "",
      startedAt: new Date().toISOString(),
      finishedAt: null,
      runId: null,
      from: "someone",
    });
    const token = await store.toolToken(kai.id);
    bridge.approval = {
      ...bridge.approval,
      requestId: "req-c",
      command: "python post.py",
      cwd: folder,
    };
    const assigned = (await service.useTool(token, {
      tool: "assign_work",
      args: { name: "ツムギ", project: "r10", request: "公開する" },
    })) as { answered: boolean };
    assert.equal(assigned.answered, true);
    let pending = null;
    for (let tries = 0; tries < 400 && !pending; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      pending =
        (await service.view()).employees.find((one) => one.name === "ツムギ")
          ?.approval ?? null;
    }
    assert.ok(pending, "no request of the owner's: it waits for the owner");
    await service.decide({
      requestId: "req-c",
      fingerprint: pending.fingerprint,
      decision: "deny",
    });
    await service.idle();
  } finally {
    await rm(dir, { recursive: true, force: true });
    await rm(folder, { recursive: true, force: true });
  }
});

test("work the owner asked for, sent on to a colleague, carries the owner's words (ADR 0098)", async () => {
  const bridge = new GatedBridge();
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  const folder = await mkdtemp(join(tmpdir(), "openceo-r10-"));
  const store = new CompanyStore(dir);
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
    colleagueServer: {
      command: "node",
      args: ["colleague-mcp.js"],
      origin: "http://127.0.0.1:3000",
    },
  });
  try {
    const kai = await service.hire({ ...hireSora, name: "カイ" });
    const tsumugi = await service.hire({ ...hireSora, name: "ツムギ" });
    await service.setSecretary({ employeeId: kai.id });
    await store.addProject({ name: "r10", folder, atlasCard: "R10" });
    // The owner asked カイ in conversation.
    await store.saveTurn({
      id: "t-from-owner",
      employeeId: kai.id,
      status: "running",
      said: "ツムギに今日のにっちを公開してもらって",
      reply: "",
      error: "",
      startedAt: new Date().toISOString(),
      finishedAt: null,
      runId: null,
    });
    bridge.approval = {
      ...bridge.approval,
      requestId: "req-o",
      command: "python post.py --today",
      cwd: folder,
    };
    const assigned = (await service.useTool(await store.toolToken(kai.id), {
      tool: "assign_work",
      args: {
        name: "ツムギ",
        project: "r10",
        request: "今日のにっちを公開する",
      },
    })) as { answered: boolean };
    assert.equal(assigned.answered, true);
    let work = null;
    for (let tries = 0; tries < 400; tries += 1) {
      work = await store.latestTurn(tsumugi.id);
      if (work?.status === "completed") break;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.equal(work?.granted?.said, "ツムギに今日のにっちを公開してもらって");
    assert.deepEqual(
      work?.approvals?.map((one) => [one.decision, one.because]),
      [["allowed", "request"]],
    );
    assert.deepEqual(bridge.decisions, ["req-o:allow"]);
  } finally {
    await service.idle().catch(() => undefined);
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
    await rm(folder, { recursive: true, force: true });
  }
});

test("a project is a folder that is there, with its Mind Atlas card", async () => {
  const { service, folder, cleanup } = await workCompany();
  try {
    await assert.rejects(service.addProject({ text: "野菜カード" }), /2行目/u);
    await assert.rejects(
      service.addProject({ text: "野菜カード\nrelative/path" }),
      /最初から/u,
    );
    await assert.rejects(
      service.addProject({ text: `野菜カード\n${folder}-missing` }),
      /見つかりません/u,
    );
    const project = await service.addProject({
      text: `野菜カード\n${folder}\n野菜カードゲーム`,
    });
    assert.equal(project.atlasCard, "野菜カードゲーム");
    assert.deepEqual(
      (await service.view()).projects?.map((one) => one.name),
      ["野菜カード"],
    );
  } finally {
    await cleanup();
  }
});

/** Every run waits until opened, so its colleague tools stay usable. */
class OpenedBridge extends ScriptedBridge {
  private opened = false;
  private waiting: Array<() => void> = [];
  open(): void {
    this.opened = true;
    for (const one of this.waiting) one();
  }
  override async follow(
    runId: string,
    onEvent: (event: RunEvent) => Promise<void> | void,
  ): Promise<void> {
    if (!this.opened)
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    await super.follow(runId, onEvent);
  }
}

test("work states: two writers on one version, one is refused with the other's; reads, history and the work run's brief (ADR 0124)", async () => {
  const bridge = new OpenedBridge();
  bridge.events = [
    { kind: "message_completed", text: "はい。" },
    { kind: "lifecycle", status: "completed" },
  ];
  bridge.final = { status: "completed", text: "はい。" };
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  const folder = await mkdtemp(join(tmpdir(), "openceo-project-"));
  const store = new CompanyStore(dir);
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
    colleagueServer: {
      command: "node",
      args: ["colleague-mcp.js"],
      origin: "http://127.0.0.1:3000",
    },
  });
  const cleanup = async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(folder, { recursive: true, force: true });
  };
  try {
    const nao = await service.hire({ ...hireSora, name: "ナオ" });
    const mitsuki = await service.hire({ ...hireSora, name: "ミツキ" });
    const project = await service.addProject({
      text: `OpenCEO\n${folder}`,
    });
    // Tokens from a talk with each, as a run gets them.
    const tokenFor = async (id: string) => {
      const talk = await service.talk(id, { text: "状態を残して" });
      const token = tokenOf(bridge.started.at(-1));
      return { token, done: talk.done };
    };
    const naoRun = await tokenFor(nao.id);
    const mitsukiRun = await tokenFor(mitsuki.id);
    const opened = await service.useTool(naoRun.token, {
      tool: "write_work_state",
      args: {
        id: "co-104-lag",
        based_on: 0,
        title: "ラグを直す",
        goal: "OpenCEO 全体のラグを解消して",
        next: "計測する",
        where: { worktree: "claude/lag-1107" },
      },
    });
    assert.deepEqual(opened, { written: true, id: "co-104-lag", version: 1 });
    // Both read version 1; ミツキ writes first and hands it to herself.
    const first = (await service.useTool(mitsukiRun.token, {
      tool: "write_work_state",
      args: {
        id: "co-104-lag",
        based_on: 1,
        current: "計測した",
        assignee: "ミツキ",
      },
    })) as Record<string, unknown>;
    assert.equal(first["version"], 2);
    const late = (await service.useTool(naoRun.token, {
      tool: "write_work_state",
      args: { id: "co-104-lag", based_on: 1, current: "まだ計測中" },
    })) as Record<string, unknown>;
    assert.equal(late["written"], false);
    assert.equal(late["conflict"], true);
    assert.match(String(late["reason"]), /version 2、ミツキ/u);
    assert.equal(
      (late["current"] as Record<string, unknown>)["current"],
      "計測した",
    );
    // Two at the same moment on the same version: exactly one is written.
    const both = await Promise.all(
      [naoRun.token, mitsukiRun.token].map((token) =>
        service.useTool(token, {
          tool: "write_work_state",
          args: { id: "co-104-lag", based_on: 2, next: "直す" },
        }),
      ),
    );
    assert.deepEqual(
      both.map((one) => (one as Record<string, unknown>)["written"]).sort(),
      [false, true],
    );
    // Reads: mine is ミツキ's now; all shows it to ナオ too, with names.
    const mine = (await service.useTool(naoRun.token, {
      tool: "read_work_state",
      args: {},
    })) as { states: unknown[] };
    assert.equal(mine.states.length, 0);
    const all = (await service.useTool(naoRun.token, {
      tool: "read_work_state",
      args: { all: true },
    })) as { states: Array<Record<string, unknown>> };
    assert.equal(all.states[0]?.["assignee"], "ミツキ");
    assert.equal(all.states[0]?.["openedBy"], "ナオ");
    assert.equal(all.states[0]?.["version"], 3);
    // Every written version is kept beside them.
    const log = (await readFile(join(store.root, "work-states.jsonl"), "utf8"))
      .trim()
      .split(/\r?\n/u)
      .map((line) => (JSON.parse(line) as { version: number }).version);
    assert.deepEqual(log, [1, 2, 3]);
    // ミツキ's next work run starts from where it stands; ナオ's does not.
    // If ミツキ won the simultaneous write, her talk's own ending leaves that
    // state one version up (ADR 0129); if ナオ won, it stands at 3.
    const mitsukiWon = (both[1] as Record<string, unknown>)["written"] === true;
    const standing = mitsukiWon ? 4 : 3;
    bridge.open();
    await naoRun.done;
    await mitsukiRun.done;
    const work = await service.work(mitsuki.id, {
      projectId: project.id,
      text: "続きをやって",
    });
    const brief = bridge.started.at(-1)?.instructions ?? "";
    assert.match(brief, /# あなたが持っている仕事の状態/u);
    assert.match(
      brief,
      new RegExp(
        `ラグを直す（id: co-104-lag、version ${String(standing)}、running）`,
        "u",
      ),
    );
    assert.match(brief, /次: 直す/u);
    assert.match(brief, /承認ではありません/u);
    await work.done.catch(() => undefined);
  } finally {
    await service.idle();
    await cleanup();
  }
});

test("work runs in the project's folder, and waits for the owner on exactly what was asked", async () => {
  const { bridge, store, service, folder, cleanup } = await workCompany();
  try {
    const sora = await service.hire(hireSora);
    await service.setRole(sora.id, { text: "開発リーダー\n開発を率いる。" });
    const project = await service.addProject({ text: `野菜カード\n${folder}` });
    const { turn, done } = await service.work(sora.id, {
      projectId: project.id,
      text: "テストを直して",
    });
    const request = bridge.started[0];
    assert.equal(request?.workspace, folder);
    assert.equal(request?.sessionMode, "new");
    assert.match(request?.instructions ?? "", /# この仕事/u);
    assert.match(request?.instructions ?? "", /役職: 開発リーダー/u);
    assert.match(request?.instructions ?? "", /答えが出るまで待ちます/u);

    let pending = null;
    for (let tries = 0; tries < 50 && !pending; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      pending = (await service.view()).employees[0]?.approval ?? null;
    }
    assert.ok(pending, "the request must wait for the owner");
    assert.equal(pending.command, "npm test");
    assert.match(pending.fingerprint, /^[0-9a-f]{64}$/u);

    await assert.rejects(
      service.decide({
        requestId: "req-1",
        fingerprint: "0".repeat(64),
        decision: "allow",
      }),
      /違います/u,
    );
    assert.deepEqual(
      await service.decide({
        requestId: "req-1",
        fingerprint: pending.fingerprint,
        decision: "allow",
      }),
      { decided: "allowed" },
    );
    await assert.rejects(
      service.decide({
        requestId: "req-1",
        fingerprint: pending.fingerprint,
        decision: "allow",
      }),
      /もう待っていません/u,
    );
    await done;
    assert.deepEqual(bridge.decisions, ["req-1:allow"]);
    const finished = await store.turn(turn.id);
    assert.equal(finished?.status, "completed");
    assert.deepEqual(
      finished?.approvals?.map((one) => `${one.summary}:${one.decision}`),
      ["npm test:allowed"],
    );
    assert.equal((await service.view()).employees[0]?.approval, null);
  } finally {
    await cleanup();
  }
});

test("a request nobody answers in time is refused", async () => {
  let clock = new Date("2026-10-10T12:00:00.000Z");
  const { bridge, service, folder, cleanup } = await workCompany(() => clock);
  try {
    const aoi = await service.hire({
      name: "アオイ",
      look: "look-d",
      agency: "openai-plan",
      tool: "codex",
    });
    const project = await service.addProject({ text: `野菜カード\n${folder}` });
    const { done } = await service.work(aoi.id, {
      projectId: project.id,
      text: "直して",
    });
    assert.equal(bridge.started[0]?.sandboxMode, "workspace-write");
    assert.equal(bridge.started[0]?.approvalPolicy, "on-request");
    let pending = null;
    for (let tries = 0; tries < 50 && !pending; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      pending = (await service.view()).employees[0]?.approval ?? null;
    }
    assert.ok(pending);
    // Half an hour is not enough to refuse it any more (ADR 0142)...
    clock = new Date(clock.getTime() + 31 * 60_000);
    assert.equal(
      (await service.view()).employees[0]?.approval?.requestId,
      "req-1",
    );
    // ...a day is.
    clock = new Date(clock.getTime() + 24 * 60 * 60_000);
    await assert.rejects(
      service.decide({
        requestId: "req-1",
        fingerprint: pending.fingerprint,
        decision: "allow",
      }),
      /時間切れ/u,
    );
    await done;
    assert.deepEqual(bridge.decisions, ["req-1:decline"]);
  } finally {
    await cleanup();
  }
});

test("a command in a conversation waits for the owner in OpenCEO, and only the owner answers it (ADR 0142)", async () => {
  const { bridge, service, cleanup } = await workCompany();
  try {
    const sora = await service.hire(hireSora);
    const { turn, done } = await service.talk(sora.id, {
      text: "テストを直して",
    });
    let pending = null;
    for (let tries = 0; tries < 50 && !pending; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      pending = (await service.view()).employees[0]?.approval ?? null;
    }
    assert.ok(pending, "the request must wait for the owner, not be refused");
    assert.equal(pending.turnId, turn.id);
    assert.equal(pending.command, "npm test");
    assert.equal(pending.cwd, "C:/work/veg");
    // Nothing was answered for the owner, and it waits a day, not minutes.
    assert.deepEqual(bridge.decisions, []);
    assert.ok(
      Date.parse(pending.expiresAt) - Date.parse(pending.requestedAt) >=
        24 * 60 * 60_000,
    );
    // The employee's own tools cannot answer it: only the owner's decide.
    const token = tokenOf(bridge.started[0]);
    await assert.rejects(
      service.useTool(token, {
        tool: "decide",
        args: {
          requestId: pending.requestId,
          fingerprint: pending.fingerprint,
          decision: "allow",
        },
      }),
    );
    assert.deepEqual(bridge.decisions, []);
    await service.decide({
      requestId: pending.requestId,
      fingerprint: pending.fingerprint,
      decision: "deny",
    });
    await done;
    assert.deepEqual(bridge.decisions, ["req-1:deny"]);
    assert.equal(bridge.started[0]?.instructions, undefined);
    const finished = await service.turn(turn.id);
    assert.deepEqual(
      finished.approvals?.map((one) => `${one.summary}:${one.decision}`),
      ["npm test:denied"],
    );
  } finally {
    await cleanup();
  }
});

test("with the owner's switch on, OpenCEO presses 許可する on what waits and on what comes; off, the owner presses again (ADR 0147)", async () => {
  const { bridge, service, store, cleanup } = await workCompany();
  try {
    assert.equal((await service.view()).autoApprove, undefined);
    const sora = await service.hire(hireSora);
    // The employee's own tools cannot turn it on.
    const first = await service.talk(sora.id, { text: "テストを直して" });
    let pending = null;
    for (let tries = 0; tries < 50 && !pending; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      pending = (await service.view()).employees[0]?.approval ?? null;
    }
    assert.ok(pending);
    await assert.rejects(
      service.useTool(tokenOf(bridge.started[0]), {
        tool: "setAutoApprove",
        args: { on: true },
      }),
    );
    assert.equal((await store.settings()).autoApproveSince, undefined);
    assert.deepEqual(bridge.decisions, []);
    await assert.rejects(service.setAutoApprove({ on: "yes" }));

    // The owner turns it on: what was waiting is allowed for them.
    assert.deepEqual(await service.setAutoApprove({ on: true }), {
      autoApprove: true,
    });
    await first.done;
    assert.deepEqual(bridge.decisions, ["req-1:allow"]);
    assert.equal((await service.view()).autoApprove, true);
    assert.ok((await store.settings()).autoApproveSince);
    const waited = (await service.turn(first.turn.id)).approvals?.[0];
    assert.equal(waited?.decision, "allowed");
    assert.equal(waited?.because, "owner_auto");
    assert.equal(waited?.auto, true);

    // A new request is allowed at once, and kept on the turn.
    bridge.decisions.length = 0;
    const second = await service.talk(sora.id, { text: "もう一度" });
    await second.done;
    assert.deepEqual(bridge.decisions, ["req-1:allow"]);
    assert.equal(
      (await service.turn(second.turn.id)).approvals?.[0]?.because,
      "owner_auto",
    );
    assert.equal((await service.view()).employees[0]?.approval, null);

    // Off: the owner presses again.
    await service.setAutoApprove({ on: false });
    assert.equal((await service.view()).autoApprove, undefined);
    bridge.decisions.length = 0;
    const third = await service.talk(sora.id, { text: "三回目" });
    pending = null;
    for (let tries = 0; tries < 50 && !pending; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      pending = (await service.view()).employees[0]?.approval ?? null;
    }
    assert.ok(pending, "off, the request waits for the owner again");
    assert.deepEqual(bridge.decisions, []);
    await service.decide({
      requestId: pending.requestId,
      fingerprint: pending.fingerprint,
      decision: "deny",
    });
    await third.done;
    const log = (await service.conversation()).map((one) => one.text);
    assert.ok(log.some((text) => text.includes("全部押す")));
    assert.ok(log.some((text) => text.includes("自動押しを止めました")));
  } finally {
    await cleanup();
  }
});

test("trusted Claude conversations let known reads through while a mutation at the end still waits for the owner", async () => {
  const { bridge, service, store, cleanup } = await workCompany();
  try {
    const employee = await service.hire(hireSora);
    await store.setAccess(employee.id, "trusted");
    bridge.approval["command"] =
      "cd 'C:/work/veggie' && sed -n '1,20p' notes.md | head -5";
    const reading = await service.talk(employee.id, { text: "読んで" });
    await reading.done;
    assert.equal(
      bridge.started[0]?.claudeSettings["permissionMode"],
      "default",
    );
    assert.equal(
      (await service.turn(reading.turn.id)).approvals?.[0]?.because,
      "read",
    );

    bridge.decisions.length = 0;
    bridge.approval["command"] = "cat ".padEnd(4000, "a") + " > changed.md";
    const change = await service.talk(employee.id, { text: "確認して" });
    let pending = null;
    for (let tries = 0; tries < 50 && !pending; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      pending = (await service.view()).employees[0]?.approval ?? null;
    }
    assert.ok(pending);
    assert.deepEqual(bridge.decisions, []);
    await service.decide({
      requestId: pending.requestId,
      fingerprint: pending.fingerprint,
      decision: "deny",
    });
    await change.done;
    assert.deepEqual(bridge.decisions, ["req-1:deny"]);
  } finally {
    await cleanup();
  }
});

test("an adult owner's long individual talk and work request are preserved up to the new limit", async () => {
  const { bridge, service, store, cleanup } = await talkingCompany();
  try {
    const employee = await service.hire(hireSora);
    const text = "依".repeat(MAX_EMPLOYEE_REQUEST - 1) + "末";
    const folder = store.roomOf(employee.id);
    const project = await store.addProject({
      name: "OpenCEO",
      folder,
      atlasCard: "OpenCEO",
    });
    const conversation = await service.talk(employee.id, { text });
    await conversation.done;
    assert.equal((await service.turn(conversation.turn.id)).said, text);
    assert.ok(bridge.started[0]?.prompt.includes(text));
    await assert.rejects(
      service.talk(employee.id, { text: text + "超" }),
      /32000文字/u,
    );
    const request = await service.work(employee.id, {
      projectId: project.id,
      text,
    });
    await request.done;
    assert.equal((await service.turn(request.turn.id)).said, text);
    assert.ok(bridge.started[1]?.prompt.includes(text));
    await assert.rejects(
      service.work(employee.id, { projectId: project.id, text: text + "超" }),
      /32000文字/u,
    );
  } finally {
    await cleanup();
  }
});

test("a Codex conversation still runs read-only and is never held", async () => {
  const { bridge, service, cleanup } = await workCompany();
  try {
    const aoi = await service.hire({
      name: "アオイ",
      look: "look-d",
      agency: "openai-plan",
      tool: "codex",
    });
    const { done } = await service.talk(aoi.id, { text: "見て" });
    await done;
    assert.deepEqual(bridge.decisions, ["req-1:decline"]);
    assert.equal(bridge.started[0]?.sandboxMode, "read-only");
  } finally {
    await cleanup();
  }
});

// ------------------------------------- the secretary and self-improvement

test("the secretary's brief says so; everybody's brief carries the practices", async () => {
  const { bridge, store, service, cleanup } = await talkingCompany();
  try {
    const sora = await service.hire(hireSora);
    const aoi = await service.hire({
      name: "アオイ",
      look: "look-d",
      agency: "openai-plan",
      tool: "codex",
    });
    await service.setSecretary({ employeeId: sora.id });
    assert.equal((await service.view()).secretary, sora.id);
    const { done } = await service.talk(sora.id, { text: "おはよう" });
    await done;
    const token = tokenOf(bridge.started[0]);
    const proposed = await service.useTool(token, {
      tool: "propose_improvement",
      args: {
        scope: "practice",
        text: "頼まれたら、まず Mind Atlas にカードを作る",
        reason: "前回、記録が残らず手戻りした",
      },
    });
    assert.deepEqual(proposed, {
      adopted: true,
      id: "P1",
      text: "会社のやり方 P1 になりました。",
    });
    const second = await service.talk(aoi.id, { text: "おはよう" });
    await second.done;
    const soraBrief = await readFile(
      join(store.roomOf(sora.id), "CLAUDE.md"),
      "utf8",
    );
    const aoiBrief = await readFile(
      join(store.roomOf(aoi.id), "AGENTS.md"),
      "utf8",
    );
    assert.match(soraBrief, /あなたは社長の秘書です/u);
    assert.doesNotMatch(aoiBrief, /あなたは社長の秘書です/u);
    assert.match(
      aoiBrief,
      /\[P1\] 頼まれたら、まず Mind Atlas にカードを作る/u,
    );
    assert.match(aoiBrief, /権限を広げる・承認を省くと読めるものは無効です/u);
    const log = await store.companyLog();
    assert.ok(log.some((one) => one.from === sora.id && /P1/u.test(one.text)));
  } finally {
    await cleanup();
  }
});

test("what is the owner's to decide waits for the owner; employees cannot retire the owner's decisions", async () => {
  const { bridge, service, cleanup } = await talkingCompany();
  try {
    const sora = await service.hire(hireSora);
    const { done } = await service.talk(sora.id, { text: "おはよう" });
    await done;
    const token = tokenOf(bridge.started[0]);
    const proposed = await service.useTool(token, {
      tool: "propose_improvement",
      args: {
        scope: "owner",
        text: "ソラに支払いの権限を与える",
        reason: "毎回の確認が遅い",
      },
    });
    assert.deepEqual(proposed, {
      adopted: false,
      id: "Q1",
      text: "提案 Q1 として社長に回しました。社長が採用するまで何も変わりません。",
    });
    assert.equal((await service.improvements()).practices.length, 0);
    assert.equal((await service.view()).openProposals, 1);

    const decided = await service.decideImprovement({
      id: "Q1",
      decision: "adopted",
    });
    assert.equal(decided.practices[0]?.id, "P1");
    assert.equal(decided.practices[0]?.ownerDecided, true);
    await assert.rejects(
      service.decideImprovement({ id: "Q1", decision: "declined" }),
      /もう答えた/u,
    );
    await assert.rejects(
      service.useTool(token, {
        tool: "retire_practice",
        args: { id: "P1", reason: "不要" },
      }),
      /社長が決めたことは/u,
    );

    await service.useTool(token, {
      tool: "propose_improvement",
      args: { scope: "practice", text: "朝に予定を書く", reason: "忘れた" },
    });
    await service.useTool(token, {
      tool: "retire_practice",
      args: { id: "P2", reason: "誰も読まなかった" },
    });
    const view = await service.improvements();
    assert.deepEqual(
      view.practices.map((one) => one.id),
      ["P1"],
    );
    assert.equal(view.retired[0]?.retiredReason, "誰も読まなかった");
    await assert.rejects(
      service.useTool("not-a-token", { tool: "list_practices" }),
      /社員の作業の中からだけ/u,
    );
    await assert.rejects(
      service.useTool(token, {
        tool: "propose_improvement",
        args: { scope: "anything", text: "x", reason: "y" },
      }),
      /scope/u,
    );
  } finally {
    await cleanup();
  }
});

test("the secretary assigns project work to anybody; others only to their own reports", async () => {
  const { bridge, store, service, cleanup } = await talkingCompany();
  const folder = await mkdtemp(join(tmpdir(), "openceo-project-"));
  try {
    const sora = await service.hire(hireSora);
    const aoi = await service.hire({
      name: "アオイ",
      look: "look-d",
      agency: "openai-plan",
      tool: "codex",
    });
    const kei = await service.hire({
      name: "ケイ",
      look: "look-b",
      agency: "anthropic-plan",
      tool: "claude-code",
    });
    await service.setSecretary({ employeeId: sora.id });
    await service.setRole(kei.id, { text: "開発\n作る。", reportsTo: aoi.id });
    await service.addProject({ text: ["野菜カード", folder].join("\n") });
    const { done } = await service.talk(sora.id, { text: "テストを直して" });
    await done;
    const secretaryToken = tokenOf(bridge.started[0]);

    const projects = (await service.useTool(secretaryToken, {
      tool: "list_projects",
    })) as { projects: { name: string }[] };
    assert.deepEqual(
      projects.projects.map((one) => one.name),
      ["野菜カード"],
    );
    const assigned = (await service.useTool(secretaryToken, {
      tool: "assign_work",
      args: {
        name: "アオイ",
        project: "野菜カード",
        request: "テストを直して",
      },
    })) as { answered: boolean };
    assert.equal(assigned.answered, true);
    await service.idle();
    const work = bridge.started[1];
    assert.equal(work?.workspace, folder);
    assert.equal(work?.sandboxMode, "workspace-write");
    assert.equal(work?.approvalPolicy, "on-request");
    assert.equal(work?.prompt, "ソラから: テストを直して");
    assert.equal((await store.latestTurn(aoi.id))?.from, sora.id);

    // ケイ is not the secretary and アオイ does not report to ケイ.
    const keiTalk = await service.talk(kei.id, { text: "やあ" });
    await keiTalk.done;
    const keiToken = tokenOf(bridge.started.at(-1));
    const refused = (await service.useTool(keiToken, {
      tool: "assign_work",
      args: { name: "アオイ", project: "野菜カード", request: "手伝って" },
    })) as { answered: boolean; reason: string };
    assert.equal(refused.answered, false);
    assert.match(
      refused.reason,
      /部下でも、あなたがリーダーのチームのメンバーでもありません/u,
    );

    // アオイ is ケイ's boss.
    const aoiToken = tokenOf(bridge.started[1]);
    const boss = (await service.useTool(aoiToken, {
      tool: "assign_work",
      args: { name: "ケイ", project: "野菜カード", request: "画面を作って" },
    })) as { answered: boolean };
    assert.equal(boss.answered, true);
    await service.idle();
  } finally {
    await cleanup();
    await rm(folder, { recursive: true, force: true });
  }
});

test("every ten owner conversations, the secretary looks back on their own", async () => {
  const { bridge, store, service, cleanup } = await talkingCompany();
  try {
    const sora = await service.hire(hireSora);
    const aoi = await service.hire({
      name: "アオイ",
      look: "look-d",
      agency: "openai-plan",
      tool: "codex",
    });
    await assert.rejects(service.retrospect(), /秘書を決めて/u);
    await service.setSecretary({ employeeId: sora.id });
    for (let index = 0; index < 9; index += 1) {
      const { done } = await service.talk(aoi.id, {
        text: `用事${String(index)}`,
      });
      await done;
    }
    assert.equal((await service.improvements()).sinceRetrospective, 9);
    assert.equal(bridge.started.length, 9);
    const tenth = await service.talk(aoi.id, { text: "用事9" });
    await tenth.done;
    await service.idle();
    const retrospective = bridge.started[10];
    assert.equal(retrospective?.workspace, store.roomOf(sora.id));
    assert.match(
      wordsOf(retrospective?.prompt),
      /^OpenCEO: 社長との会話が 10 回/u,
    );
    const turn = await store.latestTurn(sora.id);
    assert.equal(turn?.retrospective, true);
    const after = await service.improvements();
    assert.equal(after.sinceRetrospective, 0);
    assert.ok(after.lastRetrospectiveAt);
    const log = await store.companyLog();
    assert.ok(log.some((one) => one.from === "openceo" && one.to === sora.id));
    // The retrospective itself does not count toward the next one.
    assert.equal(bridge.started.length, 11);
  } finally {
    await cleanup();
  }
});

// ------------------------------------------- reads pass, and work reports back

test("in work, a command that only reads is allowed without asking, and recorded", async () => {
  const { bridge, store, service, folder, cleanup } = await workCompany();
  bridge.approval = {
    ...bridge.approval,
    command: `"C:\\pwsh.exe" -NoProfile -Command 'git status --short'`,
  };
  try {
    const sora = await service.hire(hireSora);
    const project = await service.addProject({ text: `野菜カード\n${folder}` });
    const { turn, done } = await service.work(sora.id, {
      projectId: project.id,
      text: "状況を見て",
    });
    await done;
    assert.deepEqual(bridge.decisions, ["req-1:allow"]);
    assert.equal((await service.view()).employees[0]?.approval ?? null, null);
    const saved = await store.turn(turn.id);
    assert.equal(saved?.approvals?.[0]?.auto, true);
    assert.equal(saved?.approvals?.[0]?.decision, "allowed");
  } finally {
    await cleanup();
  }
});

test("the work brief says to act, not to ask in words", async () => {
  const { bridge, service, folder, cleanup } = await workCompany();
  bridge.approval = { ...bridge.approval, command: "git status" };
  try {
    const sora = await service.hire(hireSora);
    const project = await service.addProject({ text: `野菜カード\n${folder}` });
    const { done } = await service.work(sora.id, {
      projectId: project.id,
      text: "直して",
    });
    await done;
    const instructions = bridge.started[0]?.instructions ?? "";
    assert.match(instructions, /文章で聞いて止まらないでください/u);
    assert.match(instructions, /そのまま通ります/u);
    assert.match(instructions, /npm test、node --test/u);
    assert.match(instructions, /\{ \} のスクリプト/u);
  } finally {
    await cleanup();
  }
});

test("when assigned work ends, whoever assigned it is told, and answers the owner", async () => {
  const bridge = new GatedBridge();
  bridge.approval = { ...bridge.approval, command: "git status" };
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  const folder = await mkdtemp(join(tmpdir(), "openceo-project-"));
  const store = new CompanyStore(dir);
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
    colleagueServer: {
      command: "node",
      args: ["colleague-mcp.js"],
      origin: "http://127.0.0.1:3000",
    },
  });
  try {
    const sora = await service.hire(hireSora);
    const aoi = await service.hire({
      name: "アオイ",
      look: "look-d",
      agency: "openai-plan",
      tool: "codex",
    });
    await service.setSecretary({ employeeId: sora.id });
    await service.addProject({ text: `野菜カード\n${folder}` });
    const { done } = await service.talk(sora.id, { text: "テストを直して" });
    await done;
    const token = tokenOf(bridge.started[0]);
    const assigned = (await service.useTool(token, {
      tool: "assign_work",
      args: {
        name: "アオイ",
        project: "野菜カード",
        request: "テストを直して",
      },
    })) as { answered: boolean };
    assert.equal(assigned.answered, true);
    for (let tries = 0; tries < 100 && bridge.started.length < 3; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    await service.idle();
    const told = bridge.started[2];
    assert.equal(told?.workspace, store.roomOf(sora.id));
    assert.match(
      wordsOf(told?.prompt),
      /^OpenCEO: アオイに回した「野菜カード」の仕事が終わりました。/u,
    );
    assert.match(told?.prompt ?? "", /アオイの報告: 終わりました。/u);
    const turn = await store.latestTurn(sora.id);
    assert.equal(turn?.system, true);
    const log = await store.companyLog();
    assert.ok(log.some((one) => one.from === "openceo" && one.to === sora.id));
    assert.ok(log.some((one) => one.from === sora.id && one.to === "owner"));
    // Only the owner's own request counts toward a retrospective.
    assert.equal((await service.improvements()).sinceRetrospective, 1);
    assert.ok(aoi.id);
  } finally {
    await rm(dir, { recursive: true, force: true });
    await rm(folder, { recursive: true, force: true });
  }
});

test("an employee's tool token is theirs across runs and survives a restart", async () => {
  const { bridge, store, service, cleanup } = await talkingCompany();
  try {
    const sora = await service.hire(hireSora);
    for (const text of ["一", "二"]) {
      const { done } = await service.talk(sora.id, { text });
      await done;
    }
    const first = tokenOf(bridge.started[0]);
    assert.ok(first.length >= 32);
    assert.equal(tokenOf(bridge.started[1]), first);
    const restarted = new CompanyService({
      store,
      bridge,
      constitution: null,
      settleMs: 1,
      colleagueServer: {
        command: "node",
        args: ["colleague-mcp.js"],
        origin: "http://127.0.0.1:3000",
      },
    });
    const listed = (await restarted.useTool(first, {
      tool: "list_projects",
    })) as { projects: unknown[] };
    assert.deepEqual(listed.projects, []);
    await assert.rejects(
      restarted.useTool("x".repeat(64), { tool: "list_projects" }),
      /社員の作業の中からだけ/u,
    );
  } finally {
    await cleanup();
  }
});

test("a notice the assigner could not take is kept and tried again later", async () => {
  let clock = Date.parse("2026-10-12T12:00:00.000Z");
  const bridge = new GatedBridge();
  bridge.approval = { ...bridge.approval, command: "git status" };
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  const folder = await mkdtemp(join(tmpdir(), "openceo-project-"));
  const store = new CompanyStore(dir);
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
    now: () => new Date(clock),
    colleagueServer: {
      command: "node",
      args: ["colleague-mcp.js"],
      origin: "http://127.0.0.1:3000",
    },
  });
  try {
    const sora = await service.hire(hireSora);
    await service.hire({
      name: "アオイ",
      look: "look-d",
      agency: "openai-plan",
      tool: "codex",
    });
    await service.setSecretary({ employeeId: sora.id });
    await service.addProject({ text: `野菜カード\n${folder}` });
    const { done } = await service.talk(sora.id, { text: "テストを直して" });
    await done;
    await service.useTool(tokenOf(bridge.started[0]), {
      tool: "assign_work",
      args: { name: "アオイ", project: "野菜カード", request: "直して" },
    });
    // The plan runs out before the secretary can be told.
    bridge.unreachable = true;
    for (let tries = 0; tries < 100; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      if ((await store.notices())[0]?.tries === 1) break;
    }
    await service.idle();
    const waiting = await store.notices();
    assert.equal(waiting.length, 1);
    assert.equal(waiting[0]?.tries, 1);
    assert.equal(waiting[0]?.notBefore, "2026-10-12T12:15:00.000Z");
    assert.equal(bridge.started.length, 2);

    // Not yet: nothing is sent before its time, even by a fresh process.
    bridge.unreachable = false;
    const restarted = new CompanyService({
      store,
      bridge,
      constitution: null,
      settleMs: 1,
      now: () => new Date(clock),
    });
    await restarted.deliverNotices();
    assert.equal(bridge.started.length, 2);

    clock += 16 * 60_000;
    await restarted.deliverNotices();
    await restarted.idle();
    assert.equal(bridge.started.length, 3);
    assert.match(
      wordsOf(bridge.started[2]?.prompt),
      /^OpenCEO: アオイに回した/u,
    );
    assert.deepEqual(await store.notices(), []);
  } finally {
    await rm(dir, { recursive: true, force: true });
    await rm(folder, { recursive: true, force: true });
  }
});

test("in work, tests and scripts run in the project's folder without asking, and only there", async () => {
  const { bridge, store, service, folder, cleanup } = await workCompany();
  bridge.approval = {
    ...bridge.approval,
    command: "npm.cmd test",
    cwd: folder,
  };
  try {
    const sora = await service.hire(hireSora);
    const project = await service.addProject({ text: `野菜カード\n${folder}` });
    const first = await service.work(sora.id, {
      projectId: project.id,
      text: "テストして",
    });
    await first.done;
    assert.deepEqual(bridge.decisions, ["req-1:allow"]);
    const saved = await store.turn(first.turn.id);
    assert.equal(saved?.approvals?.[0]?.because, "check");

    // The same command run elsewhere waits for the owner.
    bridge.decisions = [];
    bridge.approval = {
      ...bridge.approval,
      requestId: "req-2",
      cwd: "C:/somewhere/else",
    };
    const second = await service.work(sora.id, {
      projectId: project.id,
      text: "テストして",
    });
    let pending = null;
    for (let tries = 0; tries < 50 && !pending; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      pending = (await service.view()).employees[0]?.approval ?? null;
    }
    assert.equal(pending?.requestId, "req-2");
    await service.decide({
      requestId: "req-2",
      fingerprint: pending?.fingerprint,
      decision: "deny",
    });
    await second.done;
  } finally {
    await cleanup();
  }
});

test("a combined look is accepted at hiring; anything else that is not a look is not", async () => {
  const { service, cleanup } = await company(new ScriptedBridge());
  try {
    const hired = await service.hire({ ...hireSora, look: "look-27351" });
    assert.equal(hired.look, "look-27351");
    for (const look of ["look-123", "look-273510", "look-AB", "face-27351"]) {
      await assert.rejects(service.hire({ ...hireSora, name: "ミナ", look }));
    }
  } finally {
    await cleanup();
  }
});

/** A bridge whose resumed sessions are gone: continuing one fails at once. */
class LostSessionBridge extends ScriptedBridge {
  /** What a failed continuation says: nothing, or the endpoint's refusal. */
  private readonly refusal: string;
  /** Tokens the failed continuation spent anyway. */
  private readonly spent: number;
  constructor(refusal = "", spent = 0) {
    super();
    this.refusal = refusal;
    this.spent = spent;
  }
  private requestOf(runId: string): StartRunRequest | undefined {
    return this.started[Number(runId.slice("run-".length)) - 1];
  }
  override async follow(
    runId: string,
    onEvent: (event: RunEvent) => Promise<void> | void,
  ): Promise<void> {
    const resumed = this.requestOf(runId)?.sessionMode === "resume";
    const events = resumed
      ? [
          ...(this.refusal
            ? [{ kind: "message_completed", text: this.refusal }]
            : []),
          ...(this.spent
            ? [
                {
                  kind: "usage_updated",
                  usage: { scope: "turn", totalTokens: this.spent },
                },
              ]
            : []),
          { kind: "lifecycle", status: "failed" },
        ]
      : [
          { kind: "message_completed", text: "はい。" },
          { kind: "lifecycle", status: "completed" },
        ];
    let sequence = 0;
    for (const event of events) {
      sequence += 1;
      await onEvent({ ...event, sequence } as RunEvent);
    }
  }
  override async describe(runId: string): Promise<RunDescription | null> {
    const resumed = this.requestOf(runId)?.sessionMode === "resume";
    return {
      runId,
      status: resumed ? "failed" : "completed",
      route: "claude-stream-json",
      text: resumed ? this.refusal : "はい。",
      error: resumed ? "error_during_execution" : "",
      session: {
        provider: "claude",
        threadId: "",
        sessionId: `session-${runId}`,
      },
    };
  }
}

test("a session that can no longer be continued is dropped, and the same words go as a new conversation", async () => {
  const bridge = new LostSessionBridge();
  const { service, store, cleanup } = await company(bridge);
  try {
    const sora = await service.hire(hireSora);
    const first = await service.talk(sora.id, { text: "おはよう" });
    await first.done;
    const second = await service.talk(sora.id, { text: "元気？" });
    await second.done;
    assert.deepEqual(
      bridge.started.map((one) => one.sessionMode),
      ["new", "resume", "new"],
    );
    // The continued conversation was told only the words; the new one it
    // became is told them as any new one is, with its memory (ADR 0113).
    assert.equal(bridge.started[1]?.prompt, "社長: 元気？");
    assert.match(
      (bridge.started[2]?.prompt ?? "").replace(STATE_LEAD, ""),
      MEMORY_LEAD,
    );
    assert.match(bridge.started[2]?.prompt ?? "", /社長: おはよう/u);
    assert.equal(wordsOf(bridge.started[2]?.prompt), "社長: 元気？");
    const turn = await store.turn(second.turn.id);
    assert.equal(turn?.status, "completed");
    assert.equal(turn?.reply, "はい。");
    assert.equal(turn?.runId, "run-0003");
  } finally {
    await cleanup();
  }
});

test("a session the endpoint refuses to read is dropped, and the same words go as a new conversation", async () => {
  // As DeepSeek's Anthropic API answered 2026-11-20 (ADR 0141).
  const bridge = new LostSessionBridge(
    "API Error: 422 Failed to deserialize the JSON body into the target type: messages[23].content: unknown variant `tool_definition`, expected `tool_reference` at line 1 column 267117",
  );
  const { service, store, cleanup } = await company(bridge);
  try {
    const sora = await service.hire(hireSora);
    await (
      await service.talk(sora.id, { text: "おはよう" })
    ).done;
    const second = await service.talk(sora.id, { text: "元気？" });
    await second.done;
    assert.deepEqual(
      bridge.started.map((one) => one.sessionMode),
      ["new", "resume", "new"],
    );
    const turn = await store.turn(second.turn.id);
    assert.equal(turn?.status, "completed");
    assert.equal(turn?.reply, "はい。");
    assert.equal((await store.session(sora.id))?.sessionId, "session-run-0003");
  } finally {
    await cleanup();
  }
});

test("a refused request that spent tokens is not taken for a broken session", async () => {
  const bridge = new LostSessionBridge(
    "API Error: 422 Failed to deserialize the JSON body: messages[3]",
    1200,
  );
  const { service, cleanup } = await company(bridge);
  try {
    const sora = await service.hire(hireSora);
    await (
      await service.talk(sora.id, { text: "おはよう" })
    ).done;
    await (
      await service.talk(sora.id, { text: "元気？" })
    ).done;
    assert.deepEqual(
      bridge.started.map((one) => one.sessionMode),
      ["new", "resume"],
    );
  } finally {
    await cleanup();
  }
});

// ------------------------------------------- what the owner's log showed

test("a conversation may read anything, and still changes nothing", async () => {
  const { bridge, cleanup, service } = await workCompany();
  try {
    const sora = await service.hire(hireSora);
    bridge.approval = {
      kind: "approval_requested",
      requestId: "req-read",
      category: "tool",
      toolName: "Read",
      command: "",
      cwd: "C:/Users/me/sato/OpenCEO",
      changes: [],
      reason: "",
    };
    const reading = await service.talk(sora.id, { text: "ソースを見て" });
    await reading.done;
    assert.deepEqual(bridge.decisions, ["req-read:allow"]);

    bridge.decisions = [];
    bridge.approval = {
      ...bridge.approval,
      requestId: "req-write",
      category: "command",
      toolName: "Bash",
      command: "npm install left-pad",
    };
    const acting = await service.talk(sora.id, { text: "入れて" });
    // Not refused on its own: it waits for the owner (ADR 0142).
    let pending = null;
    for (let tries = 0; tries < 50 && !pending; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      pending = (await service.view()).employees[0]?.approval ?? null;
    }
    assert.ok(pending);
    assert.deepEqual(bridge.decisions, []);
    await service.decide({
      requestId: "req-write",
      fingerprint: pending.fingerprint,
      decision: "allow",
    });
    await acting.done;
    assert.deepEqual(bridge.decisions, ["req-write:allow"]);
  } finally {
    await cleanup();
  }
});

test("an employee may give themselves work; it starts when the conversation ends", async () => {
  const { bridge, store, service, cleanup } = await talkingCompany();
  const folder = await mkdtemp(join(tmpdir(), "openceo-project-"));
  try {
    const kei = await service.hire(hireSora);
    await service.addProject({ text: `OpenCEO\n${folder}` });
    const { done } = await service.talk(kei.id, { text: "直して" });
    await done;
    const token = tokenOf(bridge.started[0]);
    const answer = (await service.useTool(token, {
      tool: "assign_work",
      args: { name: "ソラ", project: "OpenCEO", request: "QR を最初から出す" },
    })) as { answered: boolean; reply: string };
    assert.equal(answer.answered, true);
    // The employee is told not to pass the arrangement on to the owner,
    // and the reply itself no longer reads like one (ADR 0145).
    assert.doesNotMatch(answer.reply, /この会話が終わったら/u);
    assert.match(answer.reply, /社長への返事に書かず/u);
    // The next conversation ends; the work begins right after it.
    const next = await service.talk(kei.id, { text: "お願い" });
    await next.done;
    await service.idle();
    const work = bridge.started.at(-1);
    assert.equal(work?.workspace, folder);
    assert.match(work?.prompt ?? "", /QR を最初から出す/u);
    assert.ok((await store.latestTurn(kei.id))?.projectId);
  } finally {
    await cleanup();
    await rm(folder, { recursive: true, force: true });
  }
});

/** A bridge whose Codex plan window is empty until a time. */
class RestingBridge extends ScriptedBridge {
  async providerUsage(): Promise<ProviderMetric[]> {
    return [
      {
        id: "openai-rate-primary",
        available: true,
        value: 0,
        resetAt: "2099-01-01T04:07:00.000Z",
      },
    ];
  }
}

test("somebody whose plan is used up is not started, and colleagues are told so", async () => {
  const bridge = new RestingBridge();
  bridge.events = [
    { kind: "message_completed", text: "はい。" },
    { kind: "lifecycle", status: "completed" },
  ];
  bridge.final = { status: "completed", text: "はい。" };
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  const store = new CompanyStore(dir);
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
    colleagueServer: {
      command: "node",
      args: ["colleague-mcp.js"],
      origin: "http://127.0.0.1:3000",
    },
  });
  try {
    const kei = await service.hire(hireSora);
    const aoi = await service.hire({
      name: "アオイ",
      look: "look-d",
      agency: "openai-plan",
      tool: "codex",
    });
    // The owner's words wait for her, not refused (ADR 0110).
    const kept = await service.talk(aoi.id, { text: "喋れる？" });
    assert.equal(kept.turn.queued, true);
    assert.equal(bridge.started.length, 0);
    const { done } = await service.talk(kei.id, { text: "アオイは？" });
    await done;
    const listed = await service.colleagues(tokenOf(bridge.started[0]));
    const aoiView = listed.find((one) => one.name === "アオイ");
    assert.equal(aoiView?.available, false);
    assert.match(aoiView?.why ?? "", /利用枠を使い切っています/u);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

/** A plan bridge whose windows the test moves, and a clock it moves with. */
class PlanBridge extends ScriptedBridge {
  windows: ProviderMetric[] = [];
  failing = false;

  async providerUsage(): Promise<ProviderMetric[]> {
    if (this.failing) throw new Error("connect ECONNREFUSED");
    return this.windows;
  }
}

async function planCompany(
  bridge: PlanBridge,
  start = "2026-10-19T12:00:00.000Z",
) {
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  const store = new CompanyStore(dir);
  let at = new Date(start);
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
    now: () => at,
  });
  return {
    store,
    service,
    advance: (ms: number) => {
      at = new Date(at.getTime() + ms);
    },
    cleanup: () => rm(dir, { recursive: true, force: true }),
  };
}

const claudeWindows = (weekLeft: number, resetAt = ""): ProviderMetric[] => [
  { id: "claude-plan-five-hour", available: true, value: 100 },
  { id: "claude-plan-seven-day", available: true, value: weekLeft, resetAt },
];

test("a used-up plan is a bed until its reset, and a minute without a figure does not wake them", async () => {
  const bridge = new PlanBridge();
  const until = "2026-10-19T18:00:00.000Z";
  bridge.windows = claudeWindows(0, until);
  const app = await planCompany(bridge);
  try {
    const sora = await app.service.hire(hireSora);
    assert.deepEqual((await app.service.view()).employees[0]?.resting, {
      until,
    });
    // Asleep, the owner's words are kept for when they wake (ADR 0110).
    const kept = await app.service.talk(sora.id, { text: "やあ" });
    assert.equal(kept.turn.queued, true);
    assert.equal(await app.service.deliverWaiting(), 0);
    assert.equal(bridge.started.length, 0);

    // Mind Atlas cannot reach /usage for a minute: no figure, still asleep.
    bridge.failing = true;
    app.advance(61_000);
    assert.deepEqual((await app.service.view()).employees[0]?.resting, {
      until,
    });

    // The bridge answers, but without the Claude windows it could not read:
    // no figure, still asleep.
    bridge.failing = false;
    bridge.windows = [];
    app.advance(61_000);
    assert.deepEqual((await app.service.view()).employees[0]?.resting, {
      until,
    });

    // The window comes back at its time.
    bridge.windows = claudeWindows(100);
    app.advance(6 * 60 * 60_000);
    assert.equal((await app.service.view()).employees[0]?.resting, undefined);
    assert.equal(await app.store.restingNote(sora.id), null);
    // Awake: the kept words reach them, with nobody saying anything.
    assert.equal(await app.service.deliverWaiting(), 1);
    assert.equal(bridge.started.length, 1);
    assert.match(bridge.started[0]?.prompt ?? "", /やあ/u);
    assert.deepEqual(await app.store.queue(), []);
    await settledTurn(app.store, sora.id, (one) => one.status === "completed");
  } finally {
    await app.cleanup();
  }
});

test("a window still empty at its reset time keeps them in bed, not waking on every poll", async () => {
  const bridge = new PlanBridge();
  const until = "2026-10-19T18:00:00.000Z";
  bridge.windows = claudeWindows(0, until);
  const app = await planCompany(bridge);
  try {
    await app.service.hire(hireSora);
    assert.deepEqual((await app.service.view()).employees[0]?.resting, {
      until,
    });

    // The time has come and the window still reads 0%: another look later,
    // not a wake to fail (ADR 0090).
    app.advance(6 * 60 * 60_000 + 1_000);
    const first = (await app.service.view()).employees[0]?.resting;
    assert.ok(first?.until);
    assert.ok(first.until > until);

    // Polls in between neither wake them nor move the time.
    app.advance(10_000);
    assert.deepEqual((await app.service.view()).employees[0]?.resting, first);
    app.advance(5 * 60_000);
    assert.deepEqual((await app.service.view()).employees[0]?.resting, first);

    // Once the window reports room, they get up.
    bridge.windows = claudeWindows(40);
    app.advance(11 * 60_000);
    assert.equal((await app.service.view()).employees[0]?.resting, undefined);
  } finally {
    await app.cleanup();
  }
});

test("if nothing confirms the window for about two hours, they are woken to try", async () => {
  const bridge = new PlanBridge();
  const until = "2026-10-19T18:00:00.000Z";
  bridge.windows = claudeWindows(0, until);
  const app = await planCompany(bridge);
  try {
    await app.service.hire(hireSora);
    app.advance(6 * 60 * 60_000 + 1_000);
    assert.ok((await app.service.view()).employees[0]?.resting);
    let resting = (await app.service.view()).employees[0]?.resting;
    for (let look = 0; look < 8; look += 1) {
      app.advance(15 * 60_000 + 1_000);
      resting = (await app.service.view()).employees[0]?.resting;
    }
    assert.equal(resting, undefined);
  } finally {
    await app.cleanup();
  }
});

const aiPlanEmployee = {
  name: "アオイ",
  look: "look-d",
  agency: "openai-plan",
  tool: "codex",
} as const;

const plusWindows = (until = "2026-12-19T04:00:07.000Z"): ProviderMetric[] => [
  {
    id: "openai-rate-primary",
    available: true,
    value: 100,
    resetAt: "2026-12-14T13:00:00.000Z",
  },
  {
    id: "openai-rate-secondary",
    available: true,
    value: 0,
    resetAt: until,
  },
];

test("a plan change that stops reporting the old window lets another window with room wake them", async () => {
  for (const oldWindow of [
    { id: "openai-rate-secondary", available: false },
    null,
  ]) {
    const bridge = new PlanBridge();
    bridge.windows = plusWindows();
    const app = await planCompany(bridge, "2026-12-14T09:50:00.000Z");
    try {
      const aoi = await app.service.hire(aiPlanEmployee);
      assert.deepEqual((await app.service.view()).employees[0]?.resting, {
        until: "2026-12-19T04:00:07.000Z",
      });

      // The plan moves to Pro: the old weekly window is no longer reported
      // (unavailable or gone), and the window now reported has room left.
      bridge.windows = [
        {
          id: "openai-rate-primary",
          available: true,
          value: 94,
          resetAt: "2026-12-21T12:49:48.000Z",
          detail: "Codex PROLITE plan remaining",
        },
        ...(oldWindow ? [oldWindow] : []),
      ];
      app.advance(61_000);
      assert.equal((await app.service.view()).employees[0]?.resting, undefined);
      assert.equal(await app.store.restingNote(aoi.id), null);
    } finally {
      await app.cleanup();
    }
  }
});

test("an old window gone with no other window reporting room keeps them asleep", async () => {
  const bridge = new PlanBridge();
  bridge.windows = plusWindows();
  const app = await planCompany(bridge, "2026-12-14T09:50:00.000Z");
  try {
    await app.service.hire(aiPlanEmployee);
    // Neither window says how much is left: that is not evidence of room.
    bridge.windows = [{ id: "openai-rate-primary", available: false }];
    app.advance(61_000);
    assert.deepEqual((await app.service.view()).employees[0]?.resting, {
      until: "2026-12-19T04:00:07.000Z",
    });
  } finally {
    await app.cleanup();
  }
});

/**
 * A plan bridge whose run stops on the plan's limit, the window reading empty
 * from then on; and, once told, one whose next run stays open until released.
 */
class LimitBridge extends PlanBridge {
  emptyAfter: ProviderMetric[] | null = null;
  holdNext = false;
  private hold: (() => void) | null = null;

  release(): void {
    this.holdNext = false;
    this.hold?.();
  }

  override async describe(runId: string): Promise<RunDescription | null> {
    if (this.emptyAfter) this.windows = this.emptyAfter;
    return await super.describe(runId);
  }

  override async follow(
    runId: string,
    onEvent: (event: RunEvent) => Promise<void> | void,
  ): Promise<void> {
    if (this.holdNext) {
      await new Promise<void>((resolve) => {
        this.hold = resolve;
      });
    }
    await super.follow(runId, onEvent);
  }
}

/** Their newest turn once it is as wanted, waiting a little for it. */
async function settledTurn(
  store: CompanyStore,
  employeeId: string,
  wanted: (turn: TurnView) => boolean,
): Promise<TurnView | null> {
  for (let tries = 0; tries < 400; tries += 1) {
    const turn = await store.latestTurn(employeeId);
    if (turn && wanted(turn)) return turn;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  return await store.latestTurn(employeeId);
}

const LIMIT_ERROR = "You've hit your session limit · resets 6pm (Asia/Tokyo)";
/** The same with no time to read: nobody knows when it ends. */
const LIMIT_ERROR_NO_TIME = "You've hit your session limit";

async function limitCompany(bridge: LimitBridge) {
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  const folder = await mkdtemp(join(tmpdir(), "openceo-r10-"));
  const store = new CompanyStore(dir);
  let at = new Date("2026-10-19T12:00:00.000Z");
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
    now: () => at,
    colleagueServer: {
      command: "node",
      args: ["colleague-mcp.js"],
      origin: "http://127.0.0.1:3000",
    },
  });
  return {
    store,
    service,
    folder,
    advance: (ms: number) => {
      at = new Date(at.getTime() + ms);
    },
    cleanup: async () => {
      // What a finished turn still writes after it is seen as finished.
      await service.idle();
      await rm(dir, { recursive: true, force: true });
      await rm(folder, { recursive: true, force: true });
    },
  };
}

test("a plan limit the windows do not show still puts them to bed, so queued words do not each fail at once (ADR 0161)", async () => {
  const bridge = new LimitBridge();
  // The 5-hour and weekly windows read room: the limit was one model's.
  bridge.windows = claudeWindows(100);
  bridge.events = [{ kind: "lifecycle", status: "failed" }];
  bridge.final = { status: "failed", text: "", error: LIMIT_ERROR_NO_TIME };
  const app = await limitCompany(bridge);
  try {
    const kai = await app.service.hire({ ...hireSora, name: "カイ" });
    const first = await app.service.talk(kai.id, { text: "調べて" });
    await first.done;
    assert.equal(bridge.started.length, 1);
    const note = await app.store.restingNote(kai.id);
    assert.equal(note?.window, "plan-limit-hit");
    assert.equal(note?.until, "2026-10-19T12:15:00.000Z");
    assert.equal(note?.known, undefined);
    assert.deepEqual((await app.service.view()).employees[0]?.resting, {
      until: "2026-10-19T12:15:00.000Z",
    });

    // The next words wait for them instead of starting a turn that fails.
    const next = await app.service.talk(kai.id, { text: "もう一度" });
    assert.equal(next.turn.queued, true);
    assert.equal(bridge.started.length, 1);

    // After the rest, one more try; nothing could confirm the window anyway.
    app.advance(16 * 60_000);
    assert.equal((await app.service.view()).employees[0]?.resting, undefined);
    assert.equal(await app.store.restingNote(kai.id), null);
  } finally {
    await app.cleanup();
  }
});

/** Runs the resume that is due, and waits for the one its stop keeps. */
async function stopAgain(
  app: Awaited<ReturnType<typeof limitCompany>>,
  employeeId: string,
): Promise<Schedule | undefined> {
  const [due] = await app.store.schedules();
  assert.equal(await app.service.runDueSchedules(), 1);
  await settledTurn(
    app.store,
    employeeId,
    (one) => one.status === "failed" && one.resumes === due?.resume?.tries,
  );
  await app.service.idle();
  const all = await app.store.schedules();
  assert.equal(all.length, 1);
  assert.notEqual(all[0]?.id, due?.id);
  return all[0];
}

test("CO-226 a limit whose notice says when it resets is a rest until then, and waiting for it uses up no try", async () => {
  const bridge = new LimitBridge();
  bridge.windows = claudeWindows(100);
  bridge.events = [{ kind: "lifecycle", status: "failed" }];
  bridge.final = { status: "failed", text: "", error: LIMIT_ERROR };
  const app = await limitCompany(bridge);
  try {
    const kai = await app.service.hire({ ...hireSora, name: "カイ" });
    const first = await app.service.talk(kai.id, { text: "調べて" });
    await first.done;
    const note = await app.store.restingNote(kai.id);
    assert.equal(note?.window, "plan-limit-hit");
    // 6pm in Tokyo has gone by today (it is 9pm): tomorrow's.
    assert.equal(note?.until, "2026-10-20T09:00:00.000Z");
    assert.equal(note?.known, true);
    let [resume] = await app.store.schedules();
    assert.equal(resume?.at, "2026-10-20T09:01:00.000Z");
    assert.equal(resume?.resume?.tries, 1);

    // Not woken after 15 minutes to fail once more.
    app.advance(16 * 60_000);
    assert.deepEqual((await app.service.view()).employees[0]?.resting, {
      until: "2026-10-20T09:00:00.000Z",
    });
    assert.equal(await app.service.runDueSchedules(), 0);
    assert.equal(bridge.started.length, 1);

    // Up once it has passed. The same limit again, day after day, never
    // reaches the number of tries at which it is left to the owner.
    app.advance(20 * 60 * 60_000 + 46 * 60_000);
    assert.equal((await app.service.view()).employees[0]?.resting, undefined);
    for (let day = 21; day <= 27; day += 1) {
      resume = await stopAgain(app, kai.id);
      assert.equal(resume?.at, `2026-10-${String(day)}T09:01:00.000Z`);
      assert.equal(resume?.resume?.tries, 1);
      app.advance(24 * 60 * 60_000);
    }
  } finally {
    await app.cleanup();
  }
});

test("CO-226 a limit with no time to read is guessed at as before, and each guess is a try", async () => {
  const bridge = new LimitBridge();
  bridge.windows = claudeWindows(100);
  bridge.events = [{ kind: "lifecycle", status: "failed" }];
  bridge.final = { status: "failed", text: "", error: LIMIT_ERROR_NO_TIME };
  const app = await limitCompany(bridge);
  try {
    const kai = await app.service.hire({ ...hireSora, name: "カイ" });
    const first = await app.service.talk(kai.id, { text: "調べて" });
    await first.done;
    const [resume] = await app.store.schedules();
    assert.equal(resume?.at, "2026-10-19T12:15:00.000Z");
    assert.equal(resume?.resume?.tries, 1);
    app.advance(16 * 60_000);
    const next = await stopAgain(app, kai.id);
    assert.equal(next?.at, "2026-10-19T12:46:00.000Z");
    assert.equal(next?.resume?.tries, 2);
  } finally {
    await app.cleanup();
  }
});

test("CO-226 the window's own report goes before the time in the notice", async () => {
  const bridge = new LimitBridge();
  bridge.windows = claudeWindows(100);
  bridge.events = [{ kind: "lifecycle", status: "failed" }];
  bridge.final = { status: "failed", text: "", error: LIMIT_ERROR };
  bridge.emptyAfter = claudeWindows(0, "2026-10-19T18:00:00.000Z");
  const app = await limitCompany(bridge);
  try {
    const kai = await app.service.hire({ ...hireSora, name: "カイ" });
    const first = await app.service.talk(kai.id, { text: "調べて" });
    await first.done;
    const note = await app.store.restingNote(kai.id);
    assert.equal(note?.window, "claude-plan-seven-day");
    assert.equal(note?.until, "2026-10-19T18:00:00.000Z");
    assert.equal(note?.known, undefined);
  } finally {
    await app.cleanup();
  }
});

test("CO-226 another model ends a limit's rest at once; a note without a model lasts as before", async () => {
  const bridge = new LimitBridge();
  bridge.windows = claudeWindows(100);
  bridge.events = [{ kind: "lifecycle", status: "failed" }];
  bridge.final = { status: "failed", text: "", error: LIMIT_ERROR };
  const app = await limitCompany(bridge);
  try {
    const kai = await app.service.hire({ ...hireSora, name: "カイ" });
    const first = await app.service.talk(kai.id, { text: "調べて" });
    await first.done;
    const note = await app.store.restingNote(kai.id);
    assert.equal(note?.model, kai.model);
    assert.ok((await app.service.view()).employees[0]?.resting);
    await app.store.updateProfile(kai.id, { model: "another-model" });
    assert.equal((await app.service.view()).employees[0]?.resting, undefined);
    assert.equal(await app.store.restingNote(kai.id), null);

    // One kept before the model was: nothing says it was another's.
    await app.store.saveRestingNote(kai.id, {
      window: "plan-limit-hit",
      until: "2026-10-19T12:15:00.000Z",
      at: "2026-10-19T12:00:00.000Z",
      checks: 0,
    });
    assert.deepEqual((await app.service.view()).employees[0]?.resting, {
      until: "2026-10-19T12:15:00.000Z",
    });
  } finally {
    await app.cleanup();
  }
});

test("the usage the office shows lists each employee's turns and tokens of the last 7 days (ADR 0161)", async () => {
  const bridge = new PlanBridge();
  bridge.windows = claudeWindows(80);
  bridge.events = [
    { kind: "message_completed", text: "はい。" },
    {
      kind: "usage_updated",
      usage: {
        scope: "provider_session",
        inputTokens: 1200,
        outputTokens: 30,
        totalTokens: 1230,
        numTurns: 1,
      },
    },
  ];
  bridge.final = { text: "はい。" };
  const app = await planCompany(bridge);
  try {
    const sora = await app.service.hire(hireSora);
    const { done } = await app.service.talk(sora.id, { text: "おはよう" });
    await done;
    const usage = (await app.service.view()).usage;
    assert.equal(usage?.employeesSince, "2026-10-12T12:00:00.000Z");
    assert.deepEqual(usage?.employees, [
      {
        employeeId: sora.id,
        name: "ソラ",
        agency: "Anthropic（月額プラン）",
        turns: 1,
        inputTokens: 1200,
        outputTokens: 30,
        spentMicroUsd: null,
      },
    ]);
    // One room has nobody to share the plans with (ADR 0179).
    assert.equal(usage && "rooms" in usage, false);

    await app.service.makeRoom({ name: "工房" });
    app.advance(61_000);
    const shared = (await app.service.view()).usage;
    assert.deepEqual(
      shared?.rooms?.map(({ name, day, week }) => [name, day, week]),
      [
        ["オフィス", { turns: 1, tokens: 1230 }, { turns: 1, tokens: 1230 }],
        ["工房", { turns: 0, tokens: 0 }, { turns: 0, tokens: 0 }],
      ],
    );
    // What is left is the company's, as before a room was made.
    assert.deepEqual(shared?.items, usage?.items);
    // Past midnight on the owner's clock, today begins again.
    app.advance(24 * 60 * 60_000);
    const next = (await app.service.view()).usage?.rooms?.[0];
    assert.deepEqual(next?.day, { turns: 0, tokens: 0 });
    assert.deepEqual(next?.week, { turns: 1, tokens: 1230 });
  } finally {
    await app.cleanup();
  }
});

test("an API employee the limit stops is not put to bed by it (ADR 0161)", async () => {
  const bridge = new LimitBridge();
  bridge.events = [{ kind: "lifecycle", status: "failed" }];
  bridge.final = { status: "failed", text: "", error: LIMIT_ERROR };
  const app = await limitCompany(bridge);
  try {
    const nao = await app.service.hire({
      ...hireSora,
      name: "ナオ",
      agency: "anthropic-api",
    });
    const first = await app.service.talk(nao.id, { text: "調べて" });
    await first.done;
    assert.equal(await app.store.restingNote(nao.id), null);
  } finally {
    await app.cleanup();
  }
});

test("a turn the plan's limit stops is carried on by itself when the plan comes back, and nobody is told it stopped (ADR 0110)", async () => {
  const bridge = new LimitBridge();
  const until = "2026-10-19T18:00:00.000Z";
  bridge.windows = claudeWindows(100);
  const app = await limitCompany(bridge);
  try {
    const sora = await app.service.hire(hireSora);
    bridge.events = [{ kind: "lifecycle", status: "failed" }];
    bridge.final = { status: "failed", text: "", error: LIMIT_ERROR };
    bridge.emptyAfter = claudeWindows(0, until);
    const { done } = await app.service.talk(sora.id, {
      text: "記事の下書きを3本書いて",
    });
    await done;

    const stopped = await app.store.latestTurn(sora.id);
    assert.equal(stopped?.status, "failed");
    assert.match(stopped?.error ?? "", /自動で続きを始めます/u);
    // Not news: it is not left as something for the owner to read.
    assert.ok((await app.store.seenTurns()).includes(stopped!.id));
    const [resume] = await app.store.schedules();
    assert.equal(resume?.by, "openceo");
    assert.equal(resume?.resume?.turnId, stopped?.id);
    assert.equal(resume?.resume?.tries, 1);
    // A minute after the window comes back.
    assert.equal(resume?.at, "2026-10-19T18:01:00.000Z");
    assert.match(resume?.text ?? "", /^（OpenCEO から）/u);
    assert.match(resume?.text ?? "", /記事の下書きを3本書いて/u);
    assert.match(resume?.text ?? "", /出し直さない/u);

    // Asleep until then: nothing is said early.
    app.advance(3 * 60 * 60_000);
    assert.equal(await app.service.runDueSchedules(), 0);
    assert.equal(bridge.started.length, 1);

    // The window comes back; at its time the work goes on by itself.
    bridge.emptyAfter = null;
    bridge.windows = claudeWindows(100);
    bridge.events = [
      { kind: "message_completed", text: "続けました。" },
      { kind: "lifecycle", status: "completed" },
    ];
    bridge.final = { status: "completed", text: "続けました。" };
    app.advance(3 * 60 * 60_000 + 2 * 60_000);
    assert.equal(await app.service.runDueSchedules(), 1);
    assert.equal(bridge.started.length, 2);
    assert.match(bridge.started[1]?.prompt ?? "", /^（OpenCEO から）/u);
    // The same conversation goes on, not a new one.
    assert.equal(bridge.started[1]?.sessionMode, "resume");
    const carried = await app.store.latestTurn(sora.id);
    assert.equal(carried?.resumeOf, stopped?.id);
    assert.equal(carried?.resumes, 1);
    assert.equal(carried?.system, true);
    assert.deepEqual(await app.store.schedules(), []);
    await settledTurn(app.store, sora.id, (one) => one.status === "completed");
  } finally {
    await app.cleanup();
  }
});

test("carried on work keeps its project and the owner's words, and a carried on talk acts for the owner's words (ADR 0110)", async () => {
  const bridge = new LimitBridge();
  const until = "2026-10-19T18:00:00.000Z";
  bridge.windows = claudeWindows(100);
  const app = await limitCompany(bridge);
  try {
    const sora = await app.service.hire(hireSora);
    await app.store.addProject({
      name: "r10",
      folder: app.folder,
      atlasCard: "R10",
    });
    const project = (await app.store.projects())[0]!;
    bridge.events = [{ kind: "lifecycle", status: "failed" }];
    bridge.final = { status: "failed", text: "", error: LIMIT_ERROR };
    bridge.emptyAfter = claudeWindows(0, until);

    // Work the owner asked for stops on the limit.
    const work = await app.service.work(sora.id, {
      projectId: project.id,
      text: "今日のにっちを公開して",
    });
    await work.done;
    const [resume] = await app.store.schedules();
    assert.equal(resume?.projectId, project.id);
    assert.equal(resume?.granted?.said, "今日のにっちを公開して");
    assert.equal(resume?.granted?.turnId, work.turn.id);

    bridge.emptyAfter = null;
    bridge.windows = claudeWindows(100);
    bridge.events = [
      { kind: "message_completed", text: "続けました。" },
      { kind: "lifecycle", status: "completed" },
    ];
    bridge.final = { status: "completed", text: "続けました。" };
    app.advance(6 * 60 * 60_000 + 2 * 60_000);
    assert.equal(await app.service.runDueSchedules(), 1);
    // In the project's folder, with the owner's words as its approval.
    assert.equal(bridge.started[1]?.workspace, app.folder);
    assert.match(
      bridge.started[1]?.instructions ?? "",
      /今日のにっちを公開して/u,
    );
    const carriedWork = await settledTurn(
      app.store,
      sora.id,
      (one) => one.status === "completed",
    );
    assert.equal(carriedWork?.projectId, project.id);
    assert.equal(carriedWork?.granted?.said, "今日のにっちを公開して");

    // A talk the owner started stops on the limit, and is carried on while
    // its run is still open: it may hand out work as the owner's words
    // allowed.
    bridge.events = [{ kind: "lifecycle", status: "failed" }];
    bridge.final = { status: "failed", text: "", error: LIMIT_ERROR };
    bridge.emptyAfter = claudeWindows(0, "2026-10-20T03:00:00.000Z");
    const talk = await app.service.talk(sora.id, {
      text: "r10 で明日の分も準備して",
    });
    await talk.done;
    bridge.emptyAfter = null;
    bridge.windows = claudeWindows(100);
    bridge.events = [
      { kind: "message_completed", text: "回しました。" },
      { kind: "lifecycle", status: "completed" },
    ];
    bridge.final = { status: "completed", text: "回しました。" };
    bridge.holdNext = true;
    app.advance(9 * 60 * 60_000);
    assert.equal(await app.service.runDueSchedules(), 1);
    const token = tokenOf(bridge.started.at(-1));
    const assigned = (await app.service.useTool(token, {
      tool: "assign_work",
      args: { name: "ソラ", project: "r10", request: "明日の分を準備する" },
    })) as { answered: boolean; reply: string };
    assert.equal(assigned.answered, true);
    assert.match(assigned.reply, /承認済みとして進みます/u);
    // A minute on, so the handed work is the newest turn on the test's clock.
    app.advance(60_000);
    bridge.release();
    // The work it handed itself starts once the talk ends, granted as well.
    const handed = await settledTurn(
      app.store,
      sora.id,
      (one) =>
        one.projectId === project.id &&
        one.said === "明日の分を準備する" &&
        one.status === "completed",
    );
    assert.equal(handed?.granted?.said, "r10 で明日の分も準備して");
  } finally {
    await app.cleanup();
  }
});

/** Each run as its own script, in the order the runs start. */
class TurnByTurnBridge extends LimitBridge {
  scripts: {
    events: Omit<RunEvent, "sequence">[];
    final: Partial<RunDescription>;
  }[] = [];

  private script(runId: string) {
    const n = Number(runId.replace(/\D/gu, "")) - 1;
    return (
      this.scripts[n] ?? {
        events: [{ kind: "lifecycle", status: "completed" }],
        final: { status: "completed", text: "はい。" },
      }
    );
  }

  private waiting: (() => void) | null = null;

  override release(): void {
    this.holdNext = false;
    this.waiting?.();
    this.waiting = null;
  }

  override async follow(
    runId: string,
    onEvent: (event: RunEvent) => Promise<void> | void,
  ): Promise<void> {
    if (this.holdNext) {
      // Only the next run is held.
      this.holdNext = false;
      await new Promise<void>((resolve) => {
        this.waiting = resolve;
      });
    }
    let sequence = 0;
    for (const event of this.script(runId).events) {
      sequence += 1;
      await onEvent({ ...event, sequence } as RunEvent);
    }
  }

  override async describe(runId: string): Promise<RunDescription | null> {
    const base = await super.describe(runId);
    return base ? { ...base, ...this.script(runId).final } : base;
  }
}

/** Git as a test sees it: one own worktree, one shared checkout. */
class FakeWorktrees implements WorktreePort {
  commits: { root: string; message: string }[] = [];
  async find(path: string) {
    return path.startsWith("C:\\shared")
      ? { root: "C:\\shared", linked: false, branch: "main" }
      : { root: "C:\\wt\\sora", linked: true, branch: "sora/notes" };
  }
  async changed() {
    return 2;
  }
  async commitWip(root: string, message: string) {
    this.commits.push({ root, message });
    return "abc1234";
  }
  isMerged: boolean | null = false;
  async merged() {
    return this.isMerged;
  }
}

test("at a plan's limit OpenCEO keeps the employee's own worktree, writes a card and tells the leader; taking it on cancels the resume (ADR 0153)", async () => {
  const bridge = new TurnByTurnBridge();
  bridge.windows = claudeWindows(100);
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  const folder = await mkdtemp(join(tmpdir(), "openceo-project-"));
  const store = new CompanyStore(dir);
  const worktrees = new FakeWorktrees();
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
    now: () => new Date("2026-10-19T12:00:00.000Z"),
    worktrees,
    colleagueServer: {
      command: "node",
      args: ["colleague-mcp.js"],
      origin: "http://127.0.0.1:3000",
    },
  });
  try {
    const sora = await service.hire(hireSora);
    const hire = (
      name: string,
      agency: AgencyKind,
      tool: "claude-code" | "codex",
    ) =>
      store.hire({ name, look: "look-a", agency, tool, model: "", effort: "" });
    const ken = await hire("ケン", "deepseek-api", "claude-code");
    const yuki = await hire("ユキ", "openai-plan", "codex");
    const hana = await hire("ハナ", "anthropic-plan", "claude-code");
    await service.saveTeams({
      basedOn: "",
      teams: [
        {
          name: "記事チーム",
          members: [sora.id, ken.id, yuki.id, hana.id],
          leaders: [ken.id],
        },
      ],
    });
    await store.addProject({ name: "記事", folder, atlasCard: "記事" });
    const project = (await store.projects())[0]!;
    bridge.emptyAfter = claudeWindows(0, "2026-10-19T18:00:00.000Z");
    bridge.scripts = [
      {
        events: [
          {
            kind: "tool_started",
            tool: "Write",
            detail: JSON.stringify({ file_path: "C:\\wt\\sora\\draft.md" }),
          },
          {
            kind: "tool_started",
            tool: "Edit",
            detail: { file_path: "C:\\shared\\notes.md" },
          },
          { kind: "message_completed", text: "2本目まで書きました。" },
          { kind: "lifecycle", status: "failed" },
        ],
        final: { status: "failed", text: "", error: LIMIT_ERROR },
      },
    ];
    const work = await service.work(sora.id, {
      projectId: project.id,
      text: "記事の下書きを3本書いて",
    });
    await work.done;

    // Kept as wip in Sora's own worktree; the shared checkout only named.
    assert.equal(worktrees.commits.length, 1);
    assert.equal(worktrees.commits[0]?.root, "C:\\wt\\sora");
    assert.match(
      worktrees.commits[0]?.message ?? "",
      /^wip\(ソラ\): 利用枠で止まりました/u,
    );
    const kept = (await store.companyRecord("handoffs")) as {
      handoffs: { id: string; turnId: string; left: { why: string }[] }[];
    };
    const card = kept.handoffs[0]!;
    assert.equal(card.turnId, work.turn.id);
    assert.deepEqual(
      card.left.map((one) => one.why),
      ["shared"],
    );
    const [resume] = await store.schedules();
    assert.equal(resume?.resume?.turnId, work.turn.id);
    assert.doesNotMatch(
      (await store.turn(work.turn.id))?.error ?? "",
      /\d{1,2}:\d{2}/u,
      "no time is written into the stop",
    );

    // The leader hears of it, with somebody awake on another provider. Their
    // talk is held open while they hand it over.
    bridge.holdNext = true;
    const delivering = service.deliverNotices();
    for (let i = 0; i < 400 && bridge.started.length < 2; i += 1)
      await new Promise((resolve) => setTimeout(resolve, 5));
    const told = bridge.started.at(-1);
    assert.match(told?.prompt ?? "", /OpenCEO: ソラ（/u);
    assert.match(told?.prompt ?? "", /ユキ（Codex/u);
    assert.doesNotMatch(
      told?.prompt ?? "",
      /ハナ（/u,
      "Hana is on Sora's provider",
    );
    assert.match(told?.prompt ?? "", new RegExp(`handoff: "${card.id}"`, "u"));

    // Ken hands it to Yuki: the work starts from the card, once.
    const answer = (await service.useTool(tokenOf(told), {
      tool: "assign_work",
      args: { name: "ユキ", request: "続きをお願いします", handoff: card.id },
    })) as { answered: boolean };
    assert.equal(answer.answered, true);
    const handed = bridge.started.at(-1);
    assert.match(
      handed?.prompt ?? "",
      /（OpenCEO から・引き継ぎ）ソラが利用枠で止まった仕事です/u,
    );
    assert.match(handed?.prompt ?? "", /ブランチ sora\/notes（abc1234）/u);
    assert.deepEqual(await store.schedules(), [], "Sora's resume is cancelled");
    const taken = (await store.companyRecord("handoffs")) as {
      handoffs: { takenBy?: string }[];
    };
    assert.equal(taken.handoffs[0]?.takenBy, yuki.id);
    // A second hand-over of the same card is refused.
    const again = (await service.useTool(tokenOf(told), {
      tool: "assign_work",
      args: { name: "ユキ", request: "もう一度", handoff: card.id },
    })) as { answered: boolean; reason: string };
    assert.equal(again.answered, false);
    bridge.release();
    await delivering;
  } finally {
    bridge.release();
    await service.idle().catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
    await rm(folder, { recursive: true, force: true });
  }
});

test("a resume moves with its employee's plan, so one time is shown everywhere (ADR 0153)", async () => {
  const bridge = new LimitBridge();
  bridge.windows = claudeWindows(100);
  const app = await limitCompany(bridge);
  try {
    const sora = await app.service.hire(hireSora);
    bridge.events = [{ kind: "lifecycle", status: "failed" }];
    bridge.final = { status: "failed", text: "", error: LIMIT_ERROR };
    // Nobody says when the plan comes back yet.
    bridge.emptyAfter = claudeWindows(0);
    await (
      await app.service.talk(sora.id, { text: "調べて" })
    ).done;
    const [first] = await app.store.schedules();
    assert.equal(first?.at, "2026-10-19T12:15:00.000Z");
    // Then it is known: the resume follows it, and only one is kept.
    bridge.windows = claudeWindows(0, "2026-10-19T18:00:00.000Z");
    bridge.emptyAfter = null;
    app.advance(61_000);
    await app.service.runRoutines();
    const after = await app.store.schedules();
    assert.equal(after.length, 1);
    assert.equal(after[0]?.at, "2026-10-19T18:01:00.000Z");
  } finally {
    await app.cleanup();
  }
});

test("a decision is a card the owner answers with one press; a default comes as OpenCEO's words, and checkable waits clear themselves (ADR 0153)", async () => {
  const bridge = new LimitBridge();
  bridge.windows = claudeWindows(100);
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  const folder = await mkdtemp(join(tmpdir(), "openceo-project-"));
  const store = new CompanyStore(dir);
  const worktrees = new FakeWorktrees();
  let at = new Date("2026-10-19T12:00:00.000Z");
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
    now: () => at,
    worktrees,
    colleagueServer: {
      command: "node",
      args: ["colleague-mcp.js"],
      origin: "http://127.0.0.1:3000",
    },
  });
  const sora = await service.hire(hireSora);
  // What the next runs answer.
  const answers = (text: string): void => {
    bridge.events = [
      { kind: "message_completed", text },
      { kind: "lifecycle", status: "completed" },
    ];
    bridge.final = { status: "completed", text };
  };
  // A talk held open while the employee uses their tools.
  const held = async (text: string) => {
    answers("判断を社長に出しました。");
    bridge.holdNext = true;
    const before = bridge.started.length;
    const talk = await service.talk(sora.id, { text });
    for (let i = 0; i < 400 && bridge.started.length === before; i += 1)
      await new Promise((resolve) => setTimeout(resolve, 5));
    return { talk, token: tokenOf(bridge.started.at(-1)) };
  };
  try {
    await store.addProject({ name: "記事", folder, atlasCard: "記事" });
    const first = await held("X はどうする？");
    const refused = (await service.useTool(first.token, {
      tool: "ask_owner",
      args: { question: "q", options: ["a"], default: "a" },
    })) as { asked: boolean };
    assert.equal(refused.asked, false);
    const asked = (await service.useTool(first.token, {
      tool: "ask_owner",
      args: {
        question: "X の投稿を再開しますか？",
        options: ["再開する", "待つ"],
        default: "待つ",
        deadline_minutes: 60,
        project: "記事",
        background:
          "X の投稿が確認待ちで止まっています。確認が通り、再開するかどうかを決める必要があります。",
        effects: [
          "今日から X の投稿を再開します",
          "X は止めたまま、ほかの記事だけ進めます",
        ],
        recommend: "再開する",
        recommend_reason: "止まっていた理由がなくなったため",
        no_image_reason: "進め方だけの判断で、画面の見た目には関係しないため",
        needs_owner_approval: false,
      },
    })) as { asked: boolean; id: string };
    assert.equal(asked.asked, true);
    const waited = (await service.useTool(first.token, {
      tool: "note_my_wait",
      args: {
        what: "社長の判断待ち",
        owner_action: true,
        done_when: "decision",
        decision: asked.id,
      },
    })) as { noted: boolean };
    assert.equal(waited.noted, true);
    bridge.release();
    await first.talk.done;

    const view = await service.view();
    assert.deepEqual(
      view.decisions?.map((one) => one.question),
      ["X の投稿を再開しますか？"],
    );
    assert.ok(attentionCalls(view).some((one) => one.kind === "decision"));

    // The owner presses: the owner's own words reach Sora.
    await service.answerDecision(asked.id, { option: 0 });
    const answered = await settledTurn(
      store,
      sora.id,
      (one) => one.said.startsWith("社長の答え") && one.status === "completed",
    );
    assert.ok(answered && ownersOwnTurn(answered));
    // Pressed again (ADR 0171): no error, the first answer stands, and the
    // employee is not told twice.
    await service.answerDecision(asked.id, { option: 1 });
    assert.equal(
      (await store.turnsOf(sora.id)).filter((one) =>
        one.said.startsWith("社長の答え"),
      ).length,
      1,
    );
    assert.deepEqual((await service.view()).decisions, []);
    // The wait that waited for it clears itself.
    await service.runRoutines();
    assert.deepEqual(await store.waitNotes(), {});

    // Asked again and not answered: at the deadline, the default arrives as
    // OpenCEO's words, never the owner's.
    const second = await held("note は？");
    await service.useTool(second.token, {
      tool: "ask_owner",
      args: {
        question: "note も止めますか？",
        options: ["止める", "続ける"],
        default: "続ける",
        deadline_minutes: 10,
        project: "記事",
        background:
          "X の投稿を止めたのに合わせて、note の公開も止めるかどうかを決める必要があります。",
        effects: ["note の公開も止めます", "note の公開はそのまま続けます"],
        recommend: "続ける",
        recommend_reason: "note は止める理由がないため",
        no_image_reason: "進め方だけの判断で、画面の見た目には関係しないため",
        needs_owner_approval: false,
      },
    });
    // A wait on a branch, which OpenCEO checks with git.
    await service.useTool(second.token, {
      tool: "note_my_wait",
      args: {
        what: "ブランチが main に入るのを待つ",
        done_when: "merged",
        project: "記事",
        branch: "sora/notes",
      },
    });
    bridge.release();
    await second.talk.done;
    at = new Date(at.getTime() + 11 * 60_000);
    answers("続けます。");
    await service.runRoutines();
    const fallback = await settledTurn(
      store,
      sora.id,
      (one) =>
        one.said.startsWith("（OpenCEO から）社長は期限") &&
        one.status === "completed",
    );
    assert.ok(fallback);
    assert.equal(ownersOwnTurn(fallback), false);
    assert.equal(fallback.system, true);
    assert.match(fallback.said, /既定の「続ける」/u);
    // Told once.
    await service.runRoutines();
    assert.equal(
      (await store.turnsOf(sora.id)).filter((one) =>
        one.said.startsWith("（OpenCEO から）社長は期限"),
      ).length,
      1,
    );
    // Not merged yet: the wait stays; merged: it goes.
    at = new Date(at.getTime() + 6 * 60_000);
    await service.runRoutines();
    assert.ok((await store.waitNotes())[sora.id]);
    worktrees.isMerged = true;
    at = new Date(at.getTime() + 6 * 60_000);
    await service.runRoutines();
    assert.deepEqual(await store.waitNotes(), {});
  } finally {
    bridge.release();
    await service.idle().catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
    await rm(folder, { recursive: true, force: true });
  }
});

test("past its deadline a small decision takes its default and is listed; one that leads outside, or does not say, waits for the owner, said once (ADR 0175)", async () => {
  const bridge = new LimitBridge();
  bridge.windows = claudeWindows(100);
  bridge.events = [
    { kind: "message_completed", text: "分かりました。" },
    { kind: "lifecycle", status: "completed" },
  ];
  bridge.final = { status: "completed", text: "分かりました。" };
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  const store = new CompanyStore(dir);
  let at = new Date("2026-10-19T03:00:00.000Z");
  const start = (): CompanyService =>
    new CompanyService({
      store,
      bridge,
      constitution: null,
      settleMs: 1,
      now: () => at,
      timeZone: "Asia/Tokyo",
    });
  let service = start();
  try {
    const sora = await service.hire(hireSora);
    const nao = await service.hire({ ...hireSora, name: "ナオ" });
    const base = {
      turnId: "t0",
      options: ["はい", "いいえ"],
      defaultOption: 1,
      at: "2026-10-19T01:00:00.000Z",
      deadline: "2026-10-19T02:00:00.000Z",
      status: "open",
      project: "記事",
    };
    await store.saveCompanyRecord("decisions", {
      decisions: [
        {
          ...base,
          id: "small",
          employeeId: sora.id,
          question: "題は案Aにしますか？",
          outward: false,
          triage: "passed",
          passedAt: "2026-10-19T01:30:00.000Z",
        },
        {
          ...base,
          id: "publish",
          employeeId: sora.id,
          question: "記事を公開してよいですか？",
          outward: true,
          triage: "passed",
        },
        // Kept from before the record said whether it leads outside.
        {
          ...base,
          id: "unsaid",
          employeeId: nao.id,
          question: "続けてよいですか？",
        },
      ],
    });
    const before = await service.view();
    assert.deepEqual(
      before.decisions?.map((one) => [one.id, one.waits, one.since]),
      [
        ["small", false, "2026-10-19T01:30:00.000Z"],
        ["publish", true, "2026-10-19T01:00:00.000Z"],
        ["unsaid", true, "2026-10-19T01:00:00.000Z"],
      ],
    );
    assert.deepEqual(before.defaulted, []);

    // Each employee is told one thing at a time, when they are free.
    for (let round = 0; round < 5; round += 1) {
      await service.runRoutines();
      await service.idle();
    }
    // Started again, nothing is told twice.
    service = start();
    at = new Date(at.getTime() + 26 * 3600_000);
    for (let round = 0; round < 3; round += 1) {
      await service.runRoutines();
      await service.idle();
    }
    const told = async (id: string, text: string): Promise<number> =>
      (await store.turnsOf(id)).filter((one) => one.said.includes(text)).length;
    assert.equal(await told(sora.id, "既定の「いいえ」で進めてください"), 1);
    assert.equal(await told(sora.id, "社長の答えがあるまで待ちます"), 1);
    assert.equal(await told(nao.id, "社長の答えがあるまで待ちます"), 1);
    assert.equal(await told(nao.id, "既定の"), 0);

    const after = await service.view();
    assert.deepEqual(
      after.decisions?.map((one) => one.id),
      ["publish", "unsaid"],
    );
    assert.deepEqual(after.defaulted, [
      {
        id: "small",
        name: sora.name,
        project: "記事",
        question: "題は案Aにしますか？",
        answer: "いいえ",
        at: "2026-10-19T03:00:00.000Z",
      },
    ]);
    const page = String((await service.reportPage("publish", "")).body);
    assert.match(page, /過ぎても、答えがあるまで止めて待ちます/u);
    assert.doesNotMatch(page, /答えがなければ、これで進みます/u);
    assert.match(
      String((await service.reportPage("small", "")).body),
      /既定の「いいえ」で進んでいます/u,
    );

    // The owner answers long after the deadline: it arrives as their words.
    await service.answerDecision("publish", { option: 0 });
    const answered = await settledTurn(
      store,
      sora.id,
      (one) => one.said.startsWith("社長の答え") && one.status === "completed",
    );
    assert.match(
      answered?.said ?? "",
      /記事を公開してよいですか？」に）: はい/u,
    );
    assert.ok(answered && ownersOwnTurn(answered));
    assert.deepEqual(
      (await service.view()).decisions?.map((one) => one.id),
      ["unsaid"],
    );
  } finally {
    await service.idle().catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
  }
});

test("CO-223 the owner answers a decision in their own words: said once as the owner's words, kept on the record, shown on the page (ADR 0209)", async () => {
  const bridge = new LimitBridge();
  bridge.windows = claudeWindows(100);
  bridge.events = [
    { kind: "message_completed", text: "分かりました。" },
    { kind: "lifecycle", status: "completed" },
  ];
  bridge.final = { status: "completed", text: "分かりました。" };
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  const store = new CompanyStore(dir);
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
    now: () => new Date("2026-10-19T01:10:00.000Z"),
    timeZone: "Asia/Tokyo",
  });
  try {
    const sora = await service.hire(hireSora);
    const nao = await service.hire({ ...hireSora, name: "ナオ" });
    const base = {
      turnId: "t0",
      options: ["はい", "いいえ"],
      defaultOption: 1,
      at: "2026-10-19T01:00:00.000Z",
      deadline: "2026-10-19T02:00:00.000Z",
      status: "open",
      project: "記事",
      triage: "passed",
    };
    await store.saveCompanyRecord("decisions", {
      decisions: [
        {
          ...base,
          id: "publish",
          employeeId: sora.id,
          question: "記事を公開してよいですか？",
          outward: true,
        },
        {
          ...base,
          id: "title",
          employeeId: nao.id,
          question: "題は案Aにしますか？",
          outward: false,
        },
        {
          ...base,
          id: "pressed",
          employeeId: nao.id,
          question: "図を足しますか？",
          outward: false,
        },
      ],
    });
    const kept = async (id: string): Promise<Record<string, unknown>> => {
      const record = (await store.companyRecord("decisions")) as {
        decisions: Record<string, unknown>[];
      };
      return record.decisions.find((one) => one["id"] === id) ?? {};
    };
    const said = async (id: string): Promise<string[]> =>
      (await store.turnsOf(id))
        .map((one) => one.said)
        .filter((text) => text.startsWith("社長の答え"));

    // The open page has the field under the buttons, for each open decision.
    const open = String((await service.reportPage("publish", "")).body);
    assert.match(open, /data-openceo-decision="publish"/u);
    assert.match(open, /<textarea data-free-text rows="3" maxlength="2000"/u);
    assert.match(open, /data-free-answer="publish">この文章で答える/u);
    assert.match(open, /querySelectorAll\("\[data-free-answer\]"\)/u);

    // Nothing written, or too much: refused, and the decision stays open.
    await assert.rejects(
      service.answerDecision("publish", { text: " \n\t " }),
      /答えを書いてください/u,
    );
    await assert.rejects(
      service.answerDecision("publish", { text: "字".repeat(2001) }),
      /答えは2000字までです/u,
    );
    assert.equal((await kept("publish"))["status"], "open");
    assert.deepEqual(await said(sora.id), []);

    // Written on a decision that leads to publishing: it reaches the employee
    // as the owner's own words, as written, with what they do and do not
    // approve.
    const written =
      "公開は来週の月曜にして。\r\n\r\n\r\nそれまでは下書きのまま";
    await service.answerDecision("publish", { text: written, option: 0 });
    const answered = await settledTurn(
      store,
      sora.id,
      (one) => one.said.startsWith("社長の答え") && one.status === "completed",
    );
    assert.ok(answered && ownersOwnTurn(answered));
    assert.match(
      answered.said,
      /^社長の答え（あなたの質問「記事を公開してよいですか？」に、選択肢ではなく自分の言葉で）: 公開は来週の月曜にして。\n\nそれまでは下書きのまま\n/u,
    );
    assert.match(answered.said, /選択肢のどれかに当てはめ直さないでください/u);
    assert.match(answered.said, /この言葉がはっきり頼んでいる範囲だけです/u);
    assert.match(answered.said, /この問いは .+ に出したものです/u);
    const record = await kept("publish");
    assert.equal(record["status"], "answered");
    assert.equal(
      record["answerText"],
      "公開は来週の月曜にして。\n\nそれまでは下書きのまま",
    );
    assert.equal("answer" in record, false, "the words are not an option");
    assert.equal(record["answeredAt"], "2026-10-19T01:10:00.000Z");
    assert.deepEqual(
      (await service.view()).decisions?.map((one) => one.id),
      ["title", "pressed"],
    );

    // Sent again, or a button pressed after: one answer, said once.
    await service.answerDecision("publish", { text: written });
    await service.answerDecision("publish", { option: 0 });
    await service.idle();
    assert.equal((await said(sora.id)).length, 1);
    // Other words to a settled decision would be lost: refused, saying so.
    await assert.rejects(
      service.answerDecision("publish", { text: "やっぱり今日出して" }),
      (error: unknown) =>
        error instanceof ServiceRefusal &&
        error.status === 409 &&
        /もう「公開は来週の月曜にして。/u.test(error.message) &&
        /書いた文章は届いていません/u.test(error.message),
    );
    assert.equal((await said(sora.id)).length, 1);
    assert.equal(
      (await kept("publish"))["answerText"],
      "公開は来週の月曜にして。\n\nそれまでは下書きのまま",
    );

    // The settled page shows the words as text, and no field.
    const settled = String((await service.reportPage("publish", "")).body);
    assert.match(
      settled,
      /<p class="done">自分の言葉で答えました: 公開は来週の月曜にして。/u,
    );
    assert.doesNotMatch(settled, /data-free-answer="publish"/u);

    // What the owner wrote is never markup on the page.
    await service.answerDecision("title", { text: "<b>案B</b>で" });
    assert.match(
      String((await service.reportPage("title", "")).body),
      /自分の言葉で答えました: &lt;b&gt;案B&lt;\/b&gt;で/u,
    );

    // A pressed answer is as it was.
    await service.idle();
    await service.answerDecision("pressed", { option: 0 });
    await settledTurn(
      store,
      nao.id,
      (one) =>
        one.said.includes("図を足しますか？") && one.status === "completed",
    );
    await service.idle();
    const heard = await said(nao.id);
    assert.equal(heard.length, 2);
    const press = heard.find((text) => text.includes("図を足しますか？")) ?? "";
    assert.match(
      press,
      /^社長の答え（あなたの質問「図を足しますか？」に）: はい\n/u,
    );
    assert.doesNotMatch(press, /自分の言葉/u);
    const pressed = await kept("pressed");
    assert.equal(pressed["answer"], 0);
    assert.equal("answerText" in pressed, false);
    assert.match(
      String((await service.reportPage("pressed", "")).body),
      /「はい」で決めました。/u,
    );
    const view = await service.view();
    assert.deepEqual(view.decisions, []);
    assert.deepEqual(view.defaulted, []);
  } finally {
    await service.idle().catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
  }
});

/** A company on the owner's clock in Tokyo, at noon, with a clock to move. */
async function autonomyCompany(start = "2026-10-19T03:00:00.000Z") {
  const bridge = new LimitBridge();
  bridge.windows = claudeWindows(100);
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  const store = new CompanyStore(dir);
  let at = new Date(start);
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
    now: () => at,
    timeZone: "Asia/Tokyo",
  });
  return {
    bridge,
    store,
    service,
    advance: (minutes: number) => {
      at = new Date(at.getTime() + minutes * 60_000);
    },
    /** What the next runs answer, and what they are measured to cost. */
    answers: (text: string, totalTokens = 0): void => {
      bridge.events = [
        { kind: "message_completed", text },
        ...(totalTokens
          ? [
              {
                kind: "usage_updated" as const,
                usage: { scope: "turn" as const, totalTokens },
              },
            ]
          : []),
        { kind: "lifecycle", status: "completed" },
      ];
      bridge.final = { status: "completed", text };
    },
    /** How many turns OpenCEO began by waking somebody. */
    wakes: async (employeeId: string) =>
      (await store.turnsOf(employeeId)).filter((one) =>
        one.said.startsWith("（OpenCEO からの知らせ：自律の時間です"),
      ),
    /** The routines, then every run they began, to its end. */
    routines: async () => {
      await service.runRoutines();
      await service.idle();
    },
    cleanup: async () => {
      bridge.release();
      await service.idle().catch(() => undefined);
      await rm(dir, { recursive: true, force: true });
    },
  };
}

test("a waiting employee is never woken; an autonomous one is woken at its interval with OpenCEO's words, and its first line reaches the report (ADR 0153)", async () => {
  const app = await autonomyCompany();
  const { service, store, bridge } = app;
  try {
    const sora = await service.hire(hireSora);
    const riku = await service.hire({ ...hireSora, name: "リク" });
    await store.setRole(sora.id, {
      title: "記事担当",
      mission: "週に3本の記事を出す",
      reportsTo: "社長",
    });
    // Everybody waits until the owner says otherwise.
    await app.routines();
    assert.equal(bridge.started.length, 0);
    assert.equal((await service.view()).employees[0]?.autonomy, undefined);
    app.advance(1);

    await assert.rejects(
      service.setAutonomy(sora.id, { on: true, everyMinutes: 5 }),
      /15 分から/u,
    );
    const set = await service.setAutonomy(sora.id, {
      on: true,
      everyMinutes: 60,
      doneWhen: "下書きが3本そろう",
    });
    assert.equal(set.autonomy?.on, true);
    assert.equal(set.autonomy?.everyMinutes, 60);

    // Woken: OpenCEO's words, with the role and the done condition.
    app.answers(
      "記事の下書きを1本進めました。\nくわしくは Mind Atlas に。",
      120,
    );
    await app.routines();
    const [woke] = await app.wakes(sora.id);
    assert.ok(woke);
    assert.equal(woke.status, "completed");
    assert.equal(woke.system, true);
    assert.equal(ownersOwnTurn(woke), false);
    assert.match(woke.said, /使命: 記事担当（週に3本の記事を出す）/u);
    assert.match(woke.said, /完了の条件: 下書きが3本そろう/u);
    assert.deepEqual(await app.wakes(riku.id), []);
    // Its first line is kept for the report; the reply itself calls nobody.
    const after = await service.view();
    const soraNow = after.employees.find((one) => one.id === sora.id);
    assert.equal(
      soraNow?.autonomy?.lastLine?.line,
      "記事の下書きを1本進めました。",
    );
    assert.equal(soraNow?.autonomy?.spentToday, 120);
    assert.ok((await store.seenTurns()).includes(woke.id));
    assert.deepEqual(
      attentionCalls(after).filter((one) => one.kind === "reply"),
      [],
    );

    // Not again before the interval.
    app.advance(30);
    await app.routines();
    assert.equal((await app.wakes(sora.id)).length, 1);
    // At the interval, nothing to move: no line, and the next wait doubles.
    app.advance(31);
    app.answers("進めることなし");
    await app.routines();
    assert.equal((await app.wakes(sora.id)).length, 2);
    assert.equal(
      (await service.view()).employees.find((one) => one.id === sora.id)
        ?.autonomy?.lastLine?.line,
      "記事の下書きを1本進めました。",
    );
    app.advance(61);
    await app.routines();
    assert.equal((await app.wakes(sora.id)).length, 2);
    // Done: back to a waiting employee, and it is said in the company's log.
    app.advance(60);
    app.answers("完了：下書きが3本そろいました。");
    await app.routines();
    assert.equal((await app.wakes(sora.id)).length, 3);
    const done = (await service.view()).employees.find(
      (one) => one.id === sora.id,
    );
    assert.equal(done?.autonomy?.on, false);
    assert.equal(
      done?.autonomy?.lastLine?.line,
      "完了：下書きが3本そろいました。",
    );
    app.advance(300);
    await app.routines();
    assert.equal((await app.wakes(sora.id)).length, 3);

    // The evening report says what they moved, in their own first lines.
    app.advance(60);
    await app.routines();
    const report = (await service.view()).digest;
    assert.equal(report?.title, "夜の報告（10/19 21:00）");
    assert.match(
      report?.lines[0] ?? "",
      /^進んだこと: 自律2件（ソラ「記事の下書きを1本進めました。」、ソラ「完了：下書きが3本そろいました。」）$/u,
    );
    assert.deepEqual(report?.counts, [2, 0, 0]);
  } finally {
    await app.cleanup();
  }
});

test("an autonomous employee is not woken while busy, on leave, asleep on a used-up plan, in the quiet hours or past the day's tokens (ADR 0153)", async () => {
  const app = await autonomyCompany();
  const { service, bridge } = app;
  try {
    const sora = await service.hire(hireSora);
    await service.setAutonomy(sora.id, {
      on: true,
      everyMinutes: 60,
      dailyTokens: 10_000,
    });
    const count = async () => (await app.wakes(sora.id)).length;

    // Busy with the owner's words: not woken until they are free.
    app.answers("はい。");
    bridge.holdNext = true;
    const talk = await service.talk(sora.id, { text: "おはよう" });
    for (let i = 0; i < 400 && bridge.started.length === 0; i += 1)
      await new Promise((resolve) => setTimeout(resolve, 5));
    await service.runRoutines();
    assert.equal(await count(), 0);
    bridge.release();
    await talk.done;

    // On leave: not woken; back: woken.
    await service.setLeave(sora.id, { onLeave: true });
    await app.routines();
    assert.equal(await count(), 0);
    await service.setLeave(sora.id, { onLeave: false });
    app.answers("下書きを進めました。", 12_000);
    await app.routines();
    assert.equal(await count(), 1);

    // Past the day's tokens: not woken again that day, whatever the clock.
    app.advance(61);
    await app.routines();
    assert.equal(await count(), 1);
    assert.equal(
      (await service.view()).employees[0]?.autonomy?.spentToday,
      12_000,
    );

    // The quiet hours (22:00 to 7:00): not woken at 1:00 the next day,
    // though the tokens are a new day's.
    app.advance(12 * 60);
    await app.routines();
    assert.equal(await count(), 1);
    // 8:01: a new day, awake hours.
    app.advance(7 * 60);
    app.answers("進めることなし");
    await app.routines();
    assert.equal(await count(), 2);

    // Asleep on a used-up plan: not woken until it is back.
    app.advance(121);
    bridge.windows = claudeWindows(0, "2026-10-20T09:00:00.000Z");
    await app.routines();
    assert.equal(await count(), 2);
    // The plan's windows are read again after a minute.
    bridge.windows = claudeWindows(100);
    app.advance(2);
    await app.routines();
    assert.equal(await count(), 3);

    // Mind Atlas gone: nothing would run, so nothing is started, and it
    // is tried again once it is back.
    app.advance(8 * 60);
    bridge.unreachable = true;
    await app.routines();
    assert.equal(await count(), 3);
    assert.equal((await app.store.turnsOf(sora.id)).length, 4);
    bridge.unreachable = false;
    app.advance(2);
    await app.routines();
    assert.equal(await count(), 4);

    // Let go, their waking goes with them.
    await service.dismiss(sora.id, { confirm: true });
    assert.deepEqual(
      ((await app.store.companyRecord("autonomy")) as { settings: object })
        .settings,
      {},
    );
  } finally {
    await app.cleanup();
  }
});

test("a signed-out autonomous employee is not woken until they are signed in again (ADR 0153)", async () => {
  const bridge = new SigningBridge();
  bridge.events = [{ kind: "lifecycle", status: "failed" }];
  bridge.final = {
    status: "failed",
    text: "",
    error:
      "Failed to authenticate. API Error: 401 OAuth access token has been revoked.",
  };
  const { service, store, cleanup } = await company(bridge);
  const wakes = async (employeeId: string) =>
    (await store.turnsOf(employeeId)).filter((one) => one.system === true)
      .length;
  try {
    const sora = await service.hire(hireSora);
    // No quiet hours: this test runs on the real clock.
    await service.setAutonomy(sora.id, { on: true, quiet: null });
    await (
      await service.talk(sora.id, { text: "おはよう" })
    ).done;
    assert.equal((await service.view()).employees[0]?.fallen, true);
    // Nothing they start would run, so nothing is started.
    await service.runRoutines();
    await service.idle();
    assert.equal(await wakes(sora.id), 0);

    const wake = await service.wake(sora.id);
    await service.wakeWithCode(sora.id, {
      loginId: wake.loginId,
      code: "good",
    });
    bridge.events = [
      { kind: "message_completed", text: "進めることなし" },
      { kind: "lifecycle", status: "completed" },
    ];
    bridge.final = { status: "completed", text: "進めることなし" };
    await service.runRoutines();
    await service.idle();
    assert.equal(await wakes(sora.id), 1);
  } finally {
    await service.idle().catch(() => undefined);
    await cleanup();
  }
});

test("at 8:00 and 21:00 OpenCEO writes three lines from its own records, once; a report with nothing to say calls nobody, and one read is gone (ADR 0153)", async () => {
  const app = await autonomyCompany();
  const { service, store, bridge } = app;
  const kept = async () =>
    (
      (await store.companyRecord("digests")) as {
        digests: { id: string; readAt?: string; lines: string[] }[];
      }
    ).digests;
  try {
    const sora = await service.hire(hireSora);
    // Noon, nothing happened: the morning's report is kept, and not shown.
    await app.routines();
    assert.equal((await kept()).length, 1);
    assert.ok((await kept())[0]?.readAt);
    assert.equal((await service.view()).digest, undefined);
    assert.equal(bridge.started.length, 0);
    app.advance(1);

    // The owner asks for something, and it is done.
    app.answers("書きました。");
    const talk = await service.talk(sora.id, { text: "記事を書いて" });
    await talk.done;
    // Still the morning's time: nothing new.
    app.advance(60);
    await app.routines();
    assert.equal((await kept()).length, 1);

    // 21:05: the evening's report.
    app.advance(8 * 60 + 4);
    await app.routines();
    await app.routines();
    assert.equal((await kept()).length, 2);
    const view = await service.view();
    assert.equal(view.digest?.title, "夜の報告（10/19 21:00）");
    assert.deepEqual(view.digest?.lines, [
      "進んだこと: 依頼1件（ソラ「記事を書いて」）",
      "止まっていること: なし",
      "社長に要ること: なし",
    ]);
    // It calls the owner once, with numbers only: no name, no words.
    const call = attentionCalls(view).find((one) => one.kind === "digest");
    assert.ok(call);
    assert.deepEqual(call.counts, [1, 0, 0]);
    assert.equal(call.key, `digest:openceo:${view.digest?.id ?? ""}`);
    assert.doesNotMatch(call.key.slice("digest:openceo:".length), /[-:.]/u);

    // Read: gone from the room, kept in the record.
    await assert.rejects(service.readDigest("nope"), /見つかりません/u);
    assert.deepEqual(await service.readDigest(view.digest?.id ?? ""), {
      read: true,
    });
    assert.equal((await service.view()).digest, undefined);
    assert.equal((await kept()).length, 2);

    // The next morning, with Sora asleep on a used-up plan that does not
    // say when it comes back.
    bridge.windows = claudeWindows(0);
    app.advance(11 * 60);
    await app.routines();
    const morning = (await service.view()).digest;
    assert.equal(morning?.title, "朝の報告（10/20 08:00）");
    assert.equal(morning?.lines[1], "止まっていること: ソラ（利用枠）");
    assert.deepEqual(morning?.counts, [0, 1, 0]);
    // That evening the plan says when: midnight on the owner's clock.
    bridge.windows = claudeWindows(0, "2026-10-20T15:00:00.000Z");
    app.advance(13 * 60);
    await app.routines();
    const evening = (await service.view()).digest;
    assert.equal(evening?.title, "夜の報告（10/20 21:00）");
    assert.equal(
      evening?.lines[1],
      "止まっていること: ソラ（利用枠・10/21 00:00に戻る）",
    );
  } finally {
    await app.cleanup();
  }
});

test("schedule changes made at once all land, one after another", async () => {
  // A store slow to write: changes that each read the list before another
  // wrote it would keep only the last one, as a due schedule moving on once
  // dropped the resume a stopped turn had just kept.
  class SlowSchedules extends CompanyStore {
    override async saveSchedules(list: readonly Schedule[]): Promise<void> {
      await new Promise((resolve) => setTimeout(resolve, 20));
      await super.saveSchedules(list);
    }
  }
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  const store = new SlowSchedules(dir);
  const service = new CompanyService({
    store,
    bridge: new ScriptedBridge(),
    constitution: null,
    settleMs: 1,
  });
  try {
    const sora = await service.hire(hireSora);
    const made = await Promise.all(
      ["朝の確認", "昼の確認", "夜の確認"].map((text) =>
        service.createSchedule({
          employeeId: sora.id,
          text,
          after_minutes: 30,
        }),
      ),
    );
    assert.deepEqual(
      (await store.schedules()).map((one) => one.id).sort(),
      made.map((one) => one.id).sort(),
    );
  } finally {
    await service.idle();
    await rm(dir, { recursive: true, force: true });
  }
});

test("after RESUME_TRIES stops in a row, it is left to the owner (ADR 0110)", async () => {
  const bridge = new LimitBridge();
  bridge.windows = claudeWindows(100);
  const app = await limitCompany(bridge);
  try {
    const sora = await app.service.hire(hireSora);
    bridge.events = [{ kind: "lifecycle", status: "failed" }];
    bridge.final = { status: "failed", text: "", error: LIMIT_ERROR_NO_TIME };
    // Nobody says when the window comes back.
    const first = await app.service.talk(sora.id, { text: "調べて" });
    await first.done;
    for (let tries = 1; tries <= 5; tries += 1) {
      const [resume] = await app.store.schedules();
      assert.equal(resume?.resume?.tries, tries);
      app.advance(tries * 15 * 60_000 + 1_000);
      assert.equal(await app.service.runDueSchedules(), 1);
      await settledTurn(
        app.store,
        sora.id,
        (one) => one.status === "failed" && one.resumes === tries,
      );
      // The next one is kept just after the stop is.
      for (let wait = 0; wait < 100; wait += 1) {
        if (tries === 5 || (await app.store.schedules()).length === 1) break;
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.deepEqual(await app.store.schedules(), []);
    const last = await app.store.latestTurn(sora.id);
    assert.equal(last?.resumes, 5);
    assert.match(last?.error ?? "", /利用枠の上限/u);
    assert.ok(!(await app.store.seenTurns()).includes(last!.id));
    // Always the first request, never one inside another.
    assert.equal(
      wordsOf(bridge.started.at(-1)?.prompt).split("頼まれていたこと").length,
      2,
    );
  } finally {
    await app.cleanup();
  }
});

test("a session grown heavy is not continued; the next conversation starts anew", async () => {
  const bridge = new ScriptedBridge();
  bridge.events = [
    { kind: "message_completed", text: "はい。" },
    {
      kind: "usage_updated",
      usage: {
        scope: "provider_session",
        inputTokens: 900_000,
        cachedInputTokens: 0,
        cacheWriteInputTokens: 0,
        numTurns: 3,
      },
    },
    { kind: "lifecycle", status: "completed" },
  ];
  bridge.final = { status: "completed", text: "はい。" };
  const { service, cleanup } = await company(bridge);
  try {
    const sora = await service.hire(hireSora);
    for (const text of ["一", "二"]) {
      const { done } = await service.talk(sora.id, { text });
      await done;
    }
    assert.deepEqual(
      bridge.started.map((one) => one.sessionMode),
      ["new", "new"],
    );
  } finally {
    await cleanup();
  }
});
test("the brief says to talk first and ask before working", async () => {
  const { store, service, cleanup } = await company(new ScriptedBridge());
  try {
    const sora = await service.hire(hireSora);
    const { done } = await service.talk(sora.id, { text: "やあ" });
    await done;
    const brief = await readFile(
      join(store.roomOf(sora.id), "CLAUDE.md"),
      "utf8",
    );
    assert.match(brief, /まず会話で答えてください/u);
    // Mind Atlas is the space's tree, used as context, not one card each.
    assert.match(brief, /スペースは宇宙のような1本の木/u);
    assert.match(brief, /get_branch/u);
    assert.doesNotMatch(brief, /カード/u);
    assert.match(brief, /進めていいですか/u);
    assert.match(brief, /assign_work で自分/u);
    // Handing work on is not news to the owner (ADR 0145).
    assert.match(brief, /社長への返事に書かないでください/u);
  } finally {
    await cleanup();
  }
});

/** A bridge whose runs stay open until released, so a tool is called mid-run. */
class HeldBridge extends ScriptedBridge {
  private releases: (() => void)[] = [];
  /**
   * A release that found no run waiting, kept for the next run that starts
   * to wait. Under load a run may begin to wait only after the test let it
   * go, and then waited forever (the gate hung on this). One, not a count:
   * releases that keep finding nobody do not let later runs through.
   */
  private early = false;
  release(): void {
    const waiting = this.releases.splice(0);
    if (waiting.length === 0) this.early = true;
    for (const one of waiting) one();
  }
  override async follow(
    runId: string,
    onEvent: (event: RunEvent) => Promise<void> | void,
  ): Promise<void> {
    void runId;
    if (this.early) this.early = false;
    else await new Promise<void>((resolve) => this.releases.push(resolve));
    await onEvent({
      kind: "message_completed",
      text: "足しました。",
      sequence: 1,
    } as RunEvent);
    await onEvent({
      kind: "lifecycle",
      status: "completed",
      sequence: 2,
    } as RunEvent);
  }
}

test("an employee adds a project when the owner asks in conversation, and only then", async () => {
  const bridge = new HeldBridge();
  bridge.final = { status: "completed", text: "足しました。" };
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  const folder = await mkdtemp(join(tmpdir(), "openceo-repo-"));
  const store = new CompanyStore(dir);
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
    colleagueServer: {
      command: "node",
      args: ["colleague-mcp.js"],
      origin: "http://127.0.0.1:3000",
    },
  });
  try {
    const kei = await service.hire(hireSora);
    // The owner asks, and the conversation is still going.
    const asked = await service.talk(kei.id, {
      text: "OpenCEO をプロジェクトに足して",
    });
    const token = tokenOf(bridge.started[0]);
    const missing = (await service.useTool(token, {
      tool: "add_project",
      args: { name: "なし", folder: `${folder}-missing` },
    })) as { added: boolean; reason?: string };
    assert.equal(missing.added, false);
    assert.match(missing.reason ?? "", /見つかりません/u);
    const added = (await service.useTool(token, {
      tool: "add_project",
      args: { name: "OpenCEO", folder },
    })) as { added: boolean; project?: { name: string; atlasCard: string } };
    assert.equal(added.added, true);
    assert.equal(added.project?.atlasCard, "OpenCEO");
    assert.deepEqual(
      (await store.projects()).map((one) => one.name),
      ["OpenCEO"],
    );
    const log = await store.companyLog();
    assert.ok(
      log.some((one) => one.from === kei.id && /OpenCEO/u.test(one.text)),
    );
    bridge.release();
    await asked.done;

    // Not in a conversation the owner is having: refused.
    const after = (await service.useTool(token, {
      tool: "add_project",
      args: { name: "ほか", folder },
    })) as { added: boolean; reason?: string };
    assert.equal(after.added, false);
    assert.match(after.reason ?? "", /社長がこの会話で頼んだときだけ/u);
  } finally {
    bridge.release();
    await rm(dir, { recursive: true, force: true });
    await rm(folder, { recursive: true, force: true });
  }
});

// ------------------------------------------- the owner's list (ADR 0078)

test("the owner renames somebody; the name is unique and they are told", async () => {
  const { service, store, cleanup } = await company(new ScriptedBridge());
  try {
    const sora = await service.hire(hireSora);
    await service.hire({ ...hireSora, name: "ミナ" });
    const renamed = await service.rename(sora.id, { name: "ソラリス" });
    assert.equal(renamed.name, "ソラリス");
    assert.equal((await store.employee(sora.id))?.name, "ソラリス");
    await assert.rejects(
      service.rename(sora.id, { name: "ミナ" }),
      /もういます/u,
    );
    await assert.rejects(service.rename(sora.id, { name: " " }), /1〜20文字/u);
    const memory = await store.memory(sora.id);
    assert.match(memory.at(-1)?.text ?? "", /ソラリス/u);
  } finally {
    await cleanup();
  }
});

test("how much somebody may do without asking is set per employee", async () => {
  const { bridge, service, folder, cleanup } = await workCompany();
  bridge.approval = { ...bridge.approval, command: "git status" };
  try {
    const sora = await service.hire({
      ...hireSora,
      agency: "openai-plan",
      tool: "codex",
    });
    const project = await service.addProject({ text: `野菜カード\n${folder}` });
    const modes: string[] = [];
    for (const level of ["careful", "standard", "trusted"] as const) {
      await service.setAccess(sora.id, { level });
      const { done } = await service.work(sora.id, {
        projectId: project.id,
        text: "直して",
      });
      await done;
      const run = bridge.started.at(-1);
      modes.push(`${run?.sandboxMode}/${run?.approvalPolicy}`);
    }
    assert.deepEqual(modes, [
      "workspace-write/untrusted",
      "workspace-write/on-request",
      "danger-full-access/never",
    ]);
    await assert.rejects(service.setAccess(sora.id, { level: "god" }), /慎重/u);
    assert.equal((await service.view()).employees[0]?.access, "trusted");
    // A conversation is read-only whatever the level.
    const talk = await service.talk(sora.id, { text: "やあ" });
    await talk.done;
    assert.equal(bridge.started.at(-1)?.sandboxMode, "read-only");
  } finally {
    await cleanup();
  }
});

test("words for somebody busy are said when they are free, the owner's and a colleague's", async () => {
  const bridge = new HeldBridge();
  bridge.final = { status: "completed", text: "足しました。" };
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  const store = new CompanyStore(dir);
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
    colleagueServer: {
      command: "node",
      args: ["colleague-mcp.js"],
      origin: "http://127.0.0.1:3000",
    },
  });
  try {
    const kei = await service.hire(hireSora);
    const aoi = await service.hire({ ...hireSora, name: "アオイ" });
    const first = await service.talk(aoi.id, { text: "調べて" });
    const keiTalk = await service.talk(kei.id, { text: "アオイに聞いて" });
    const keiToken = tokenOf(bridge.started[1]);
    const asked = await service.askColleague(keiToken, {
      name: "アオイ",
      message: "結果はどう？",
    });
    assert.equal(asked.answered, false);
    assert.match(asked.reason, /預かった/u);
    const owner = await service.talk(aoi.id, { text: "あとでこれも" });
    assert.equal(owner.turn.queued, true);
    assert.equal(bridge.started.length, 2);

    // アオイ finishes: the colleague's words come first, then the owner's.
    bridge.release();
    await first.done;
    await keiTalk.done;
    for (let tries = 0; tries < 100 && bridge.started.length < 3; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.match(bridge.started[2]?.prompt ?? "", /結果はどう？/u);
    bridge.release();
    for (let tries = 0; tries < 100 && bridge.started.length < 4; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      bridge.release();
    }
    assert.match(bridge.started[3]?.prompt ?? "", /^社長: あとでこれも/u);
    // The last run may not be waiting yet when released once; release until
    // the company is idle (the test hung under load in the gate).
    let idle = false;
    const settled = service.idle().then(() => {
      idle = true;
    });
    while (!idle) {
      bridge.release();
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    await settled;
    assert.deepEqual(await store.queue(), []);
  } finally {
    bridge.release();
    await rm(dir, { recursive: true, force: true });
  }
});

/** A bridge with a Mind Atlas whose open notebook can be changed. */
class AtlasBridge extends ScriptedBridge {
  status: AtlasStatus = {
    browserOnline: true,
    copy: { rootId: "root-a", title: "仕事", nodeCount: 40, updatedAt: "" },
  };
  async atlasStatus(): Promise<AtlasStatus> {
    return this.status;
  }
}

test("another or a much smaller notebook in Mind Atlas stops nobody and asks nobody (ADR 0096)", async () => {
  const bridge = new AtlasBridge();
  bridge.events = [
    { kind: "message_completed", text: "はい。" },
    { kind: "lifecycle", status: "completed" },
  ];
  bridge.final = { status: "completed", text: "はい。" };
  const { service, store, cleanup } = await company(bridge);
  try {
    const sora = await service.hire(hireSora);
    assert.equal((await service.view()).health?.atlas, "ok");
    // Much smaller than before (Mind Atlas kept the larger one aside).
    bridge.status = {
      browserOnline: true,
      copy: { rootId: "root-a", title: "仕事", nodeCount: 3, updatedAt: "" },
    };
    (service as unknown as { health: unknown }).health = null;
    assert.equal((await service.view()).health?.atlas, "ok");
    assert.equal((await store.atlasBaseline())?.nodeCount, 3);
    // Another notebook altogether.
    bridge.status = {
      browserOnline: true,
      copy: {
        rootId: "root-b",
        title: "新しい宇宙",
        nodeCount: 1,
        updatedAt: "",
      },
    };
    (service as unknown as { health: unknown }).health = null;
    assert.equal((await service.view()).health?.atlas, "ok");
    const { done } = await service.talk(sora.id, { text: "やあ" });
    await done;

    // Closed: a warning, not a pause.
    bridge.status = { browserOnline: false, copy: bridge.status.copy };
    (service as unknown as { health: unknown }).health = null;
    assert.equal((await service.view()).health?.atlas, "closed");

    // Closed, but Mind Atlas writes the notes itself meanwhile: nothing to
    // warn of (10/21).
    bridge.status = {
      browserOnline: false,
      writesWithoutBrowser: true,
      copy: bridge.status.copy,
    };
    (service as unknown as { health: unknown }).health = null;
    assert.equal((await service.view()).health?.atlas, "ok");
  } finally {
    await cleanup();
  }
});

/** A Mind Atlas that keeps spaces (ADR 0089). */
class SpaceBridge extends AtlasBridge {
  spaces: AtlasSpace[] = [
    { id: "atlas-root", title: "openceoの開発メモ", kind: "owner" },
  ];
  async listSpaces(): Promise<AtlasSpace[]> {
    return this.spaces;
  }
  async createSpace(title: string, kind: AtlasSpaceKind): Promise<AtlasSpace> {
    const space = {
      id: `space-root-${String(this.spaces.length)}`,
      title,
      kind,
    };
    this.spaces.push(space);
    return space;
  }
}

test("each employee and each project gets a Mind Atlas space, named in their briefs", async () => {
  const bridge = new SpaceBridge();
  bridge.events = [
    { kind: "message_completed", text: "はい。" },
    { kind: "lifecycle", status: "completed" },
  ];
  bridge.final = { status: "completed", text: "はい。" };
  const { service, store, cleanup } = await company(bridge);
  const folder = await mkdtemp(join(tmpdir(), "openceo-project-"));
  try {
    const sora = await service.hire(hireSora);
    assert.ok(
      bridge.spaces.some(
        (one) => one.title === "ソラのスペース" && one.kind === "employee",
      ),
    );
    const { done } = await service.talk(sora.id, { text: "やあ" });
    await done;
    const brief = await readFile(
      join(store.roomOf(sora.id), "CLAUDE.md"),
      "utf8",
    );
    assert.match(brief, /あなたのスペースは「ソラのスペース」です/u);
    assert.match(brief, /move_to_space/u);

    const project = await service.addProject({ text: `野菜カード\n${folder}` });
    assert.ok(
      bridge.spaces.some(
        (one) => one.title === "野菜カード" && one.kind === "project",
      ),
    );
    const work = await service.work(sora.id, {
      projectId: project.id,
      text: "直して",
    });
    await work.done;
    assert.match(
      bridge.started.at(-1)?.instructions ?? "",
      /プロジェクトのスペースは Mind Atlas の「野菜カード」です/u,
    );
    // Made once: asking again finds what is kept.
    assert.equal(bridge.spaces.length, 3);

    // A space made before is found by its title, not made twice.
    await rm(join(store.root, "spaces.json"), { force: true });
    await service.hire({ ...hireSora, name: "ソラ" }).catch(() => undefined);
    assert.equal(
      bridge.spaces.filter((one) => one.title === "ソラのスペース").length,
      1,
    );

    // The owner opening another space is not a lost notebook.
    bridge.status = {
      browserOnline: true,
      openIsSpace: true,
      copy: {
        rootId: "space-root-1",
        title: "ソラのスペース",
        nodeCount: 1,
        updatedAt: "",
      },
    };
    (service as unknown as { health: unknown }).health = null;
    assert.equal((await service.view()).health?.atlas, "ok");
  } finally {
    await cleanup();
    await rm(folder, { recursive: true, force: true });
  }
});

test("without spaces in Mind Atlas, work goes on as before", async () => {
  const bridge = new ScriptedBridge();
  bridge.events = [{ kind: "lifecycle", status: "completed" }];
  bridge.final = { status: "completed", text: "" };
  const { service, cleanup } = await company(bridge);
  const folder = await mkdtemp(join(tmpdir(), "openceo-project-"));
  try {
    const sora = await service.hire(hireSora);
    const project = await service.addProject({
      text: `野菜カード\n${folder}\n野菜カードゲーム`,
    });
    const work = await service.work(sora.id, {
      projectId: project.id,
      text: "直して",
    });
    await work.done;
    assert.match(
      bridge.started.at(-1)?.instructions ?? "",
      /「野菜カードゲーム」の枝にあります/u,
    );
  } finally {
    await cleanup();
    await rm(folder, { recursive: true, force: true });
  }
});

test("the owner can turn the automatic retrospective off", async () => {
  const { service, cleanup } = await talkingCompany();
  try {
    const sora = await service.hire(hireSora);
    const aoi = await service.hire({ ...hireSora, name: "アオイ" });
    await service.setSecretary({ employeeId: sora.id });
    assert.equal(
      (await service.setRetrospectiveAuto({ auto: false })).auto,
      false,
    );
    for (let index = 0; index < 11; index += 1) {
      const { done } = await service.talk(aoi.id, {
        text: `用事${String(index)}`,
      });
      await done;
    }
    await service.idle();
    const view = await service.improvements();
    assert.equal(view.lastRetrospectiveAt, null);
    assert.equal(view.auto, false);
    assert.equal((await service.view()).retrospectiveAuto, false);
    assert.equal(
      (await service.setRetrospectiveAuto({ auto: true })).auto,
      true,
    );
  } finally {
    await cleanup();
  }
});

test("an employee changes their own effort; the model they ran on is shown", async () => {
  const bridge = new ScriptedBridge();
  bridge.events = [
    {
      kind: "lifecycle",
      status: "session",
      session: { provider: "claude", model: "claude-sonnet-4-6" },
    },
    { kind: "message_completed", text: "はい。" },
    { kind: "lifecycle", status: "completed" },
  ];
  bridge.final = { status: "completed", text: "はい。" };
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  const store = new CompanyStore(dir);
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
    colleagueServer: {
      command: "node",
      args: ["colleague-mcp.js"],
      origin: "http://127.0.0.1:3000",
    },
  });
  try {
    const sora = await service.hire(hireSora);
    const { done } = await service.talk(sora.id, { text: "やあ" });
    await done;
    const token = tokenOf(bridge.started[0]);
    assert.deepEqual(
      await service.useTool(token, {
        tool: "set_my_effort",
        args: { effort: "high" },
      }),
      { effort: "high" },
    );
    // max is one of the levels; one the model does not list is refused,
    // naming the ones it does (ADR 0162).
    assert.deepEqual(
      await service.useTool(token, {
        tool: "set_my_effort",
        args: { effort: "max" },
      }),
      { effort: "max" },
    );
    await assert.rejects(
      service.useTool(token, {
        tool: "set_my_effort",
        args: { effort: "ultra" },
      }),
      /low、medium、high、xhigh、max のどれか/u,
    );
    await service.useTool(token, {
      tool: "set_my_effort",
      args: { effort: "high" },
    });
    const view = (await service.view()).employees[0];
    assert.equal(view?.effort, "high");
    assert.equal(view?.modelInUse, "claude-sonnet-4-6");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a Codex employee and the hiring take the levels their model lists, ultra included (ADR 0162)", async () => {
  const bridge = new ModelBridge();
  bridge.events = [{ kind: "message_completed", text: "はい。" }];
  bridge.final = { status: "completed", text: "はい。" };
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  const store = new CompanyStore(dir);
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
    colleagueServer: {
      command: "node",
      args: ["colleague-mcp.js"],
      origin: "http://127.0.0.1:3000",
    },
  });
  try {
    const aoi = await service.hire({
      name: "アオイ",
      look: "look-d",
      agency: "openai-plan",
      tool: "codex",
      model: "gpt-6.2-sol",
      effort: "ultra",
    });
    assert.equal(aoi.effort, "ultra");
    await assert.rejects(
      service.hire({
        name: "ユイ",
        look: "look-e",
        agency: "openai-plan",
        tool: "codex",
        model: "gpt-6.2-sol",
        effort: "persistent",
      }),
      /low・medium・high・xhigh・max・ultra のどれか/u,
    );
    const { done } = await service.talk(aoi.id, { text: "やあ" });
    await done;
    const token = tokenOf(bridge.started[0]);
    assert.deepEqual(
      await service.useTool(token, {
        tool: "set_my_effort",
        args: { effort: "max" },
      }),
      { effort: "max" },
    );
    await assert.rejects(
      service.useTool(token, {
        tool: "set_my_effort",
        args: { effort: "persistent" },
      }),
      /low、medium、high、xhigh、max、ultra のどれか/u,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the owner's furniture stays where it was moved, and only inside the room", async () => {
  const { service, cleanup } = await company(new ScriptedBridge());
  try {
    await service.moveFurniture({ key: "shelf-docs", x: 6, y: 12 });
    await service.moveFurniture({ key: "bed#2", x: 3, y: 16 });
    assert.deepEqual((await service.view()).layout, {
      "shelf-docs": { x: 6, y: 12 },
      "bed#2": { x: 3, y: 16 },
    });
    await assert.rejects(
      service.moveFurniture({ key: "shelf-docs", x: 0, y: 12 }),
      /動かせません/u,
    );
    await assert.rejects(
      service.moveFurniture({ key: "../x", x: 3, y: 3 }),
      /動かせません/u,
    );
    await service.moveFurniture({ key: "shelf-docs", x: null, y: null });
    assert.deepEqual((await service.view()).layout, {
      "bed#2": { x: 3, y: 16 },
    });
  } finally {
    await cleanup();
  }
});

test("the organization table starts from the role tree, and only a table based on the saved one is kept (ADR 0108)", async () => {
  const { store, service, cleanup } = await company(new ScriptedBridge());
  try {
    const sora = await service.hire(hireSora);
    await store.setRole(sora.id, {
      title: "にっち担当",
      mission: "にっちの発信をする。",
      reportsTo: "owner",
    });
    await store.saveDuties(sora.id, [
      {
        duty: "にっちの note を毎日最大20本公開する",
        project: "openceo-publisher",
        where: "README",
        updatedAt: "2026-11-02T00:00:00.000Z",
      },
    ]);
    const first = await service.orgTable();
    assert.equal(first.seeded, true);
    assert.equal(first.table.updatedAt, "");
    const words = Object.values(first.table.cells).map((cell) => cell.text);
    assert.ok(words.includes("ソラ"));
    assert.ok(words.includes("にっちの note を毎日最大20本公開する"));

    const saved = await service.saveOrgTable({
      table: first.table,
      basedOn: "",
    });
    assert.equal(saved.seeded, false);
    assert.notEqual(saved.table.updatedAt, "");
    const file = JSON.parse(
      await readFile(join(store.root, "org-table.json"), "utf8"),
    ) as { updatedAt: string };
    assert.equal(file.updatedAt, saved.table.updatedAt);
    assert.deepEqual((await service.orgTable()).table, saved.table);

    // A screen still showing the seeded table does not write over the saved one.
    await assert.rejects(
      service.saveOrgTable({ table: first.table, basedOn: "" }),
      (error: unknown) =>
        error instanceof ServiceRefusal && error.status === 409,
    );
    await assert.rejects(
      service.saveOrgTable({
        table: { ...first.table, columns: [] },
        basedOn: saved.table.updatedAt,
      }),
      /列は/u,
    );
  } finally {
    await cleanup();
  }
});

test("the child's room has no organization table to read or write (ADR 0091, 0108)", async () => {
  const { service, cleanup } = await childCompany(new ScriptedBridge());
  try {
    await assert.rejects(service.orgTable(), /この部屋では/u);
    await assert.rejects(service.linkOrgRows({}), /この部屋では/u);
    await assert.rejects(
      service.saveOrgTable({ table: {}, basedOn: "" }),
      /この部屋では/u,
    );
    for (const tool of ["read_org_table", "edit_org_table"]) {
      await assert.rejects(
        service.useTool("x".repeat(64), { tool, args: {} }),
        /この部屋では/u,
      );
    }
  } finally {
    await cleanup();
  }
});

test("each brief carries the organization table as the owner wrote it, with a clue to their place (CO-084)", async () => {
  const { service, store, cleanup } = await company(new ScriptedBridge());
  try {
    const sora = await service.hire(hireSora);
    await service.setRole(sora.id, { text: "開発リーダー\n開発を率いる。" });
    const first = await service.talk(sora.id, { text: "おはよう" });
    await first.done;
    const seeded = await readFile(
      join(store.roomOf(sora.id), "CLAUDE.md"),
      "utf8",
    );
    assert.match(seeded, /^# 組織表/mu);
    assert.match(seeded, /\| 1 \| OpenCEO 組織表 \|/u);
    assert.match(seeded, /「ソラ」が書かれたセルは B3 です/u);
    assert.match(
      seeded,
      /開発を率いる。/u,
      "the role's words are in the table",
    );
    // Not a secretary or a leader: not told how to edit it (CO-139).
    assert.doesNotMatch(seeded, /まだ社長が保存していない/u);
    assert.match(seeded, /秘書かチームのリーダー/u);
    assert.doesNotMatch(seeded, /^# 組織$/mu, "the role tree is not described");

    // The owner lays it out their own way: the brief follows, as written.
    const saved = await service.saveOrgTable({
      basedOn: "",
      table: {
        columns: [{ width: 100 }, { width: 100 }],
        rows: [{}, {}, {}],
        header: 0,
        cells: {
          "0,0": { text: "仕事" },
          "0,1": { text: "ソラ" },
          "1,0": { text: "ゲーム" },
          "1,1": { text: "毎週金曜に遊べる版" },
          "2,0": { text: "マンガ" },
        },
        merges: [{ r: 1, c: 0, rows: 2, cols: 1 }],
      },
    });
    const second = await service.talk(sora.id, { text: "表を変えたよ" });
    await second.done;
    const written = await readFile(
      join(store.roomOf(sora.id), "CLAUDE.md"),
      "utf8",
    );
    assert.match(written, /\| 1 \| 仕事 \| ソラ \|/u);
    assert.match(written, /セルは B1 です/u);
    // Only the header and their own rows (CO-139): the rest is read_org_table.
    assert.doesNotMatch(written, /毎週金曜に遊べる版/u);
    assert.match(written, /read_org_table で読めます/u);
    assert.ok(
      !written.includes(saved.table.updatedAt),
      "no version to edit from without the tool",
    );
    assert.match(written, /承認ではありません/u);
  } finally {
    await cleanup();
  }
});

test("an employee reads the organization table, and changes it only while the owner's request runs (CO-084)", async () => {
  const bridge = new HeldBridge();
  bridge.final = { status: "completed", text: "直しました。" };
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  const store = new CompanyStore(dir);
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
    colleagueServer: {
      command: "node",
      args: ["colleague-mcp.js"],
      origin: "http://127.0.0.1:3000",
    },
  });
  try {
    const sora = await service.hire(hireSora);
    const aoi = await service.hire({ ...hireSora, name: "アオイ" });
    await service.setRole(aoi.id, { text: "リサーチ担当\n調べものをする。" });
    const asked = await service.talk(sora.id, {
      text: "組織表のアオイの行に、毎朝の競合調査を足して",
    });
    const token = tokenOf(bridge.started[0]);

    const read = (await service.useTool(token, {
      tool: "read_org_table",
      args: {},
    })) as { text: string };
    assert.match(read.text, /\| 4 \| ↑ \| アオイ \| リサーチ担当 \|/u);
    assert.match(read.text, /based_on は ""/u);

    const listed = await service.colleagues(token);
    assert.deepEqual(listed[0]?.inOrgTable, ["B4"], "where the colleague is");

    const done = (await service.useTool(token, {
      tool: "edit_org_table",
      args: {
        based_on: "",
        // Inside the merged group, so the new row is in it.
        insert_rows_after: 3,
        cells: { B4: "アオイ", E4: "競合を調べる", G4: "毎朝" },
      },
    })) as { done: boolean; version?: string };
    assert.equal(done.done, true);
    const kept = (await service.orgTable()).table;
    assert.equal(kept.updatedAt, done.version);
    assert.equal(kept.cells["3,4"]?.text, "競合を調べる");
    assert.ok(
      kept.merges.some((one) => one.r === 2 && one.c === 0 && one.rows === 3),
      "the new row joined its merged group",
    );
    const log = await store.companyLog();
    assert.match(
      log.at(-1)?.text ?? "",
      /組織表を書き換えました（社長の依頼で）: 3 行目の下に 1 行を足し、B4・E4・G4 を書きました。/u,
    );

    const stale = (await service.useTool(token, {
      tool: "edit_org_table",
      args: { based_on: "", cells: { E5: "x" } },
    })) as { done: boolean; reason?: string };
    assert.equal(stale.done, false);
    assert.match(stale.reason ?? "", /読み直して/u);
    const covered = (await service.useTool(token, {
      tool: "edit_org_table",
      args: { based_on: kept.updatedAt, cells: { A4: "x" } },
    })) as { done: boolean; reason?: string };
    assert.match(covered.reason ?? "", /A3:A5 の結合の中/u);
    // The owner's screen still showing the first table does not write over it.
    await assert.rejects(
      service.saveOrgTable({ table: kept, basedOn: "" }),
      (error: unknown) =>
        error instanceof ServiceRefusal && error.status === 409,
    );

    bridge.release();
    await asked.done;
    // The owner's request is over: the table is the owner's again.
    const after = (await service.useTool(token, {
      tool: "edit_org_table",
      args: { based_on: kept.updatedAt, cells: { E5: "x" } },
    })) as { done: boolean; reason?: string };
    assert.equal(after.done, false);
    assert.match(after.reason ?? "", /社長がこの会話で頼んだときだけ/u);
    assert.equal(
      (await service.orgTable()).table.cells["3,4"]?.text,
      "競合を調べる",
    );
    await service.idle();
  } finally {
    bridge.release();
    await rm(dir, { recursive: true, force: true });
  }
});

test("the owner forms teams; a leader hands work to their own team's members only (ADR 0111)", async () => {
  const { bridge, store, service, cleanup } = await talkingCompany();
  const folder = await mkdtemp(join(tmpdir(), "openceo-project-"));
  try {
    const nao = await service.hire({ ...hireSora, name: "ナオ" });
    const mitsuki = await service.hire({ ...hireSora, name: "ミツキ" });
    const ren = await service.hire({ ...hireSora, name: "レン" });
    const tsumugi = await service.hire({ ...hireSora, name: "ツムギ" });
    await service.addProject({ text: ["発信", folder].join("\n") });

    const empty = await service.teams();
    assert.deepEqual(empty.teams.teams, []);
    assert.equal(empty.teams.updatedAt, "");
    assert.deepEqual((await service.view()).teams, []);
    assert.deepEqual(
      empty.employees.map((one) => one.name),
      ["ナオ", "ミツキ", "レン", "ツムギ"],
    );
    await assert.rejects(
      service.saveTeams({
        basedOn: "",
        teams: [{ name: "x", members: ["somebody-else"] }],
      }),
      /会社にいない/u,
    );
    const saved = await service.saveTeams({
      basedOn: "",
      teams: [
        {
          name: "発信チーム",
          about: "OpenCEO の発信を止めずに回す。",
          members: [mitsuki.id, ren.id],
          leaders: [nao.id, mitsuki.id],
        },
        {
          name: "にっち",
          members: [nao.id, tsumugi.id],
          leaders: [tsumugi.id],
        },
      ],
    });
    assert.ok(saved.teams.updatedAt);
    const shown = (await service.view()).teams!;
    assert.equal(shown.length, 2);
    assert.deepEqual(shown[0]?.members, saved.teams.teams[0]?.members);
    assert.equal(shown[0]?.name, "発信チーム");
    assert.notEqual(shown[0]?.colour, shown[1]?.colour);
    const renamed = await service.saveTeams({
      basedOn: saved.teams.updatedAt,
      teams: saved.teams.teams
        .map((one, i) => ({
          ...one,
          name: i === 0 ? "改名した発信" : one.name,
        }))
        .reverse(),
    });
    const after = (await service.view()).teams!;
    for (const one of shown) {
      const same = after.find((team) => team.id === one.id)!;
      assert.equal(same.colour, one.colour);
      assert.equal(same.mark, one.mark);
    }
    // Restore the ordinary order for the remaining team authority assertions.
    await service.saveTeams({
      basedOn: renamed.teams.updatedAt,
      teams: saved.teams.teams,
    });
    assert.deepEqual(saved.teams.teams[0]?.members, [
      mitsuki.id,
      ren.id,
      nao.id,
    ]);
    const kept = JSON.parse(
      await readFile(join(store.root, "teams.json"), "utf8"),
    ) as { teams: { name: string }[] };
    assert.deepEqual(
      kept.teams.map((one) => one.name),
      ["発信チーム", "にっち"],
    );
    // A screen still showing the empty teams does not write over them.
    await assert.rejects(
      service.saveTeams({ basedOn: "", teams: [] }),
      (error: unknown) =>
        error instanceof ServiceRefusal && error.status === 409,
    );

    const talk = await service.talk(nao.id, { text: "やあ" });
    await talk.done;
    const brief = await readFile(
      join(store.roomOf(nao.id), "CLAUDE.md"),
      "utf8",
    );
    assert.match(brief, /^# チーム$/mu);
    assert.match(
      brief,
      /「発信チーム」（リーダー）、「にっち」に入っています/u,
    );
    assert.match(brief, /^## チームリーダーとして$/mu);
    const naoToken = tokenOf(bridge.started.at(-1));

    const listed = await service.colleagues(naoToken);
    const byName = (name: string) => listed.find((one) => one.name === name);
    assert.deepEqual(byName("ミツキ")?.teams, [
      { name: "発信チーム", leader: true },
    ]);
    assert.equal(byName("レン")?.mayAssign, true);
    assert.equal(byName("ツムギ")?.mayAssign, false);

    // ナオ leads 発信チーム, where レン is.
    const handed = (await service.useTool(naoToken, {
      tool: "assign_work",
      args: { name: "レン", project: "発信", request: "画面を確かめて" },
    })) as { answered: boolean };
    assert.equal(handed.answered, true);
    await service.idle();
    assert.equal((await store.latestTurn(ren.id))?.from, nao.id);
    // ナオ is only a member of にっち: ツムギ leads it.
    const refused = (await service.useTool(naoToken, {
      tool: "assign_work",
      args: { name: "ツムギ", project: "発信", request: "手伝って" },
    })) as { answered: boolean; reason: string };
    assert.equal(refused.answered, false);
    assert.match(refused.reason, /チームのリーダーだけです/u);
  } finally {
    await cleanup();
    await rm(folder, { recursive: true, force: true });
  }
});

test("an employee arranges teams only while the owner's request runs (ADR 0111)", async () => {
  const bridge = new HeldBridge();
  bridge.final = { status: "completed", text: "組みました。" };
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  const store = new CompanyStore(dir);
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
    colleagueServer: {
      command: "node",
      args: ["colleague-mcp.js"],
      origin: "http://127.0.0.1:3000",
    },
  });
  try {
    const sora = await service.hire(hireSora);
    await service.hire({ ...hireSora, name: "アオイ" });
    const asked = await service.talk(sora.id, {
      text: "ソラがリーダーで、アオイと調査チームを組んで",
    });
    const token = tokenOf(bridge.started[0]);
    const formed = (await service.useTool(token, {
      tool: "set_team",
      args: {
        team: "調査チーム",
        about: "競合を調べる。",
        members: ["アオイ"],
        leaders: ["ソラ"],
      },
    })) as { done: boolean; team?: { leaders: string[]; members: string[] } };
    assert.equal(formed.done, true);
    assert.deepEqual(formed.team?.leaders, ["ソラ"]);
    assert.deepEqual(formed.team?.members, ["アオイ", "ソラ"]);
    assert.match(
      (await store.companyLog()).at(-1)?.text ?? "",
      /チーム「調査チーム」を作りました（社長の依頼で）: リーダー ソラ、メンバー アオイ、ソラ/u,
    );
    // Left out stays as it is.
    const renamed = (await service.useTool(token, {
      tool: "set_team",
      args: { team: "調査チーム", rename: "リサーチ" },
    })) as { done: boolean };
    assert.equal(renamed.done, true);
    const now = (await service.teams()).teams.teams;
    assert.equal(now.length, 1);
    assert.equal(now[0]?.name, "リサーチ");
    assert.equal(now[0]?.about, "競合を調べる。");
    const stranger = (await service.useTool(token, {
      tool: "set_team",
      args: { team: "x", members: ["だれか"] },
    })) as { done: boolean; reason?: string };
    assert.match(stranger.reason ?? "", /という社員はいません/u);

    bridge.release();
    await asked.done;
    const after = (await service.useTool(token, {
      tool: "set_team",
      args: { team: "リサーチ", remove: true },
    })) as { done: boolean; reason?: string };
    assert.equal(after.done, false);
    assert.match(after.reason ?? "", /社長がこの会話で頼んだときだけ/u);
    assert.equal((await service.teams()).teams.teams.length, 1);
    await service.idle();
  } finally {
    bridge.release();
    await rm(dir, { recursive: true, force: true });
  }
});

test("the child's room has no teams (ADR 0091, 0111)", async () => {
  const { service, cleanup } = await childCompany(new ScriptedBridge());
  try {
    assert.equal((await service.view()).teams, undefined);
    await assert.rejects(service.teams(), /この部屋では/u);
    await assert.rejects(
      service.saveTeams({ teams: [], basedOn: "" }),
      /この部屋では/u,
    );
    await assert.rejects(
      service.useTool("x".repeat(64), { tool: "set_team", args: {} }),
      /この部屋では/u,
    );
  } finally {
    await cleanup();
  }
});

test("many writes of one file at once all land, as on Windows two requests at once do", async () => {
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  try {
    const file = join(dir, "same.json");
    await Promise.all(
      Array.from({ length: 40 }, (_, index) => writeJson(file, { index })),
    );
    const stored = JSON.parse(await readFile(file, "utf8")) as {
      index: number;
    };
    assert.equal(typeof stored.index, "number");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// --------------------------------------------- models and access (ADR 0079)

/** A bridge that lists the models Mind Atlas found. */
class ModelBridge extends ScriptedBridge {
  async modelOptions() {
    return {
      codex: [
        ...["gpt-6.2-sol", "gpt-6.2-astra"].map((model) => ({
          model,
          label: model,
          vendor: "openai",
          efforts: ["low", "medium", "high", "xhigh", "max", "ultra"],
        })),
        {
          model: "gpt-6.1-sol",
          label: "GPT-6.1-Sol",
          vendor: "openai",
          efforts: ["low", "high", "ultra"],
        },
        {
          model: "gpt-5.5",
          label: "GPT-5.5",
          vendor: "openai",
          efforts: ["low", "medium"],
        },
      ],
      codexDefault: "gpt-6.1-sol",
      claudePlan: [
        {
          model: "",
          label: "Claude account default",
          vendor: "anthropic",
          efforts: [],
        },
        {
          model: "claude-opus-5-5",
          label: "Claude Opus 5.5",
          vendor: "anthropic",
          efforts: [],
        },
      ],
      claudeApi: [
        {
          model: "claude-haiku-5-5",
          label: "Claude Haiku 5.5",
          vendor: "anthropic",
          efforts: [],
        },
        {
          model: "deepseek-v4",
          label: "DeepSeek V4",
          vendor: "deepseek",
          efforts: [],
        },
      ],
    };
  }
}

test("each agency is offered the default and the models its tool listed", async () => {
  const { service, cleanup } = await company(new ModelBridge());
  try {
    const labels = async (agency: string) =>
      (await service.modelChoices({ agency })).options.map((one) => one.model);
    assert.deepEqual(await labels("openai-plan"), [
      "",
      "gpt-6.2-sol",
      "gpt-6.2-astra",
      "gpt-6.1-sol",
      "gpt-5.5",
    ]);
    assert.equal(
      (await service.modelChoices({ agency: "openai-plan" })).options[0]?.label,
      "既定（gpt-6.1-sol）",
    );
    assert.deepEqual(await labels("anthropic-plan"), ["", "claude-opus-5-5"]);
    assert.deepEqual(await labels("anthropic-api"), ["", "claude-haiku-5-5"]);
    assert.deepEqual(await labels("deepseek-api"), ["", "deepseek-v4"]);
    await assert.rejects(service.modelChoices({ agency: "nobody" }), /派遣元/u);
  } finally {
    await cleanup();
  }
});

// ------------------------------- hiring on the owner's words (ADR 0173)

/** Runs that stay open, with the models Mind Atlas found. */
class HeldModelBridge extends HeldBridge {
  async modelOptions() {
    return await new ModelBridge().modelOptions();
  }
}

async function hiringCompany() {
  const bridge = new HeldModelBridge();
  bridge.final = { status: "completed", text: "迎えました。" };
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  const store = new CompanyStore(dir);
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
    colleagueServer: {
      command: "node",
      args: ["colleague-mcp.js"],
      origin: "http://127.0.0.1:3000",
    },
  });
  return {
    bridge,
    store,
    service,
    cleanup: async () => {
      bridge.release();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

interface HireAnswer {
  hired: boolean;
  reason?: string;
  employee?: {
    name: string;
    model: string;
    effort: string;
    access: string;
    posting: string;
    team?: string;
  };
  asked?: number;
  hired_on_these_words?: number;
  remaining?: number;
  owner_requests?: { owner_request: string; people: number }[];
}

test("an employee hires on the owner's words, as many as they said and no more (ADR 0173)", async () => {
  const { bridge, store, service, cleanup } = await hiringCompany();
  try {
    const sora = await service.hire(hireSora);
    await service.saveTeams({
      basedOn: "",
      teams: [{ name: "調査チーム", members: [sora.id], leaders: [sora.id] }],
    });
    const asked = await service.talk(sora.id, {
      text: "調査チームに２人追加して。モデルは Opus 5.5、本気度は high で",
    });
    const token = tokenOf(bridge.started[0]);
    const hire = async (args: Record<string, unknown>) =>
      (await service.useTool(token, {
        tool: "hire_colleague",
        args,
      })) as HireAnswer;
    const opus = {
      agency: "anthropic-plan",
      model: "claude-opus-5-5",
      effort: "high",
    };

    for (const agency of ["chatgpt-dot", "claude-duet"]) {
      for (const tool of ["outside", "claude-code"]) {
        assert.match(
          (await hire({ agency, tool, model: "example" })).reason ?? "",
          /社長だけ/u,
        );
      }
    }
    // What cannot be hired says why, and hires nobody.
    assert.match(
      (await hire({ agency: "anthropic-plan" })).reason ?? "",
      /model（モデル）を、社長の言葉どおりに/u,
    );
    assert.match(
      (await hire({ ...opus, agency: "somebody" })).reason ?? "",
      /agency（派遣元）は/u,
    );
    assert.match(
      (await hire({ ...opus, model: "claude-nobody-9" })).reason ?? "",
      /モデルの一覧にありません/u,
    );
    assert.match(
      (await hire({ ...opus, effort: "frantic" })).reason ?? "",
      /考える深さは/u,
    );
    assert.match(
      (await hire({ ...opus, team: "ないチーム" })).reason ?? "",
      /というチームはありません/u,
    );
    assert.match(
      (await hire({ ...opus, name: "ソラ" })).reason ?? "",
      /もういます/u,
    );
    assert.equal((await store.employees()).length, 1);

    // The first: a free candidate name, a free look, into the team.
    const first = await hire({ ...opus, team: "調査チーム" });
    assert.equal(first.hired, true);
    assert.deepEqual(first.employee, {
      name: "ユイ",
      agency: "anthropic-plan",
      tool: "claude-code",
      model: "claude-opus-5-5",
      effort: "high",
      access: "careful",
      posting: "forbidden",
      team: "調査チーム",
    });
    assert.deepEqual(
      [first.asked, first.hired_on_these_words, first.remaining],
      [2, 1, 1],
    );
    const yui = (await store.employees()).find((one) => one.name === "ユイ");
    assert.ok(yui);
    assert.match(yui.look, /^look-\d{5}$/u);
    // The least without asking, and no posting: only the owner's screen widens.
    assert.equal((await store.access())[yui.id], "careful");
    const row = (await service.permissionsView()).employees.find(
      (one) => one.id === yui.id,
    );
    assert.equal(row?.access, "careful");
    assert.equal(row?.postingLevel, "forbidden");
    const team = (await service.teams()).teams.teams[0];
    assert.deepEqual(team?.members, [sora.id, yui.id]);
    assert.deepEqual(team?.leaders, [sora.id]);
    assert.match(
      (await store.companyLog()).at(-1)?.text ?? "",
      /^ユイ を迎えました（社長の依頼で）: .*モデル claude-opus-5-5、本気度 high、チーム「調査チーム」。作業中の確認は「慎重」、外への発信は「禁止」.*社長の言葉（.* UTC）: 「調査チームに２人追加して。.*（この言葉の 2 人のうち 1 人目）$/u,
    );

    // The second, by name; then the owner's number is used up.
    const second = await hire({ ...opus, name: "ミナト" });
    assert.equal(second.hired, true);
    assert.equal(second.employee?.name, "ミナト");
    assert.equal(second.employee?.team, undefined);
    assert.equal(second.remaining, 0);
    assert.notEqual(
      (await store.employees()).find((one) => one.name === "ミナト")?.look,
      yui.look,
    );
    const third = await hire(opus);
    assert.equal(third.hired, false);
    assert.match(third.reason ?? "", /2 人までで、もう 2 人を迎えています/u);
    assert.equal((await store.employees()).length, 3);

    // Once the owner's request has ended, nobody is hired.
    bridge.release();
    await asked.done;
    const after = await hire(opus);
    assert.equal(after.hired, false);
    assert.match(after.reason ?? "", /社長がこの会話で/u);
    assert.equal((await store.employees()).length, 3);
    await service.idle();
  } finally {
    await cleanup();
  }
});

test("words that name no number hire nobody; an earlier request of the owner's to them can be named (ADR 0173)", async () => {
  const { bridge, store, service, cleanup } = await hiringCompany();
  try {
    const sora = await service.hire(hireSora);
    const aoi = await service.hire({ ...hireSora, name: "アオイ" });
    const opus = { agency: "anthropic-plan", model: "claude-opus-5-5" };

    const earlier = await service.talk(sora.id, {
      text: "秘書をもうひとり迎えて。Opus 5.5 で",
    });
    bridge.release();
    await earlier.done;

    // A later conversation whose words ask for nobody.
    const later = await service.talk(sora.id, { text: "再起動していいよ" });
    const token = tokenOf(bridge.started[1]);
    const hire = async (as: string, args: Record<string, unknown>) =>
      (await service.useTool(as, {
        tool: "hire_colleague",
        args,
      })) as HireAnswer;
    const none = await hire(token, opus);
    assert.equal(none.hired, false);
    assert.match(none.reason ?? "", /迎える人数.*がそろっていません/u);
    assert.deepEqual(
      none.owner_requests?.map((one) => [one.owner_request, one.people]),
      [
        [later.turn.id, 0],
        [earlier.turn.id, 1],
      ],
    );
    assert.equal((await store.employees()).length, 2);

    // Somebody else cannot hire on the owner's words to ソラ.
    const other = await service.talk(aoi.id, { text: "やあ" });
    const aoiToken = tokenOf(bridge.started[2]);
    const stolen = await hire(aoiToken, {
      ...opus,
      owner_request: earlier.turn.id,
    });
    assert.equal(stolen.hired, false);
    assert.match(stolen.reason ?? "", /頼んだ言葉が見つかりません/u);
    assert.match(
      (await hire(token, { ...opus, owner_request: "no-such-turn" })).reason ??
        "",
      /頼んだ言葉が見つかりません/u,
    );
    assert.equal((await store.employees()).length, 2);

    // Named, the earlier words hire the one they asked for, once.
    const hired = await hire(token, {
      ...opus,
      owner_request: earlier.turn.id,
    });
    assert.equal(hired.hired, true);
    assert.equal(hired.employee?.effort, "");
    assert.deepEqual([hired.asked, hired.remaining], [1, 0]);
    const again = await hire(token, {
      ...opus,
      owner_request: earlier.turn.id,
    });
    assert.match(again.reason ?? "", /1 人までで、もう 1 人を迎えています/u);
    assert.equal((await store.employees()).length, 3);

    bridge.release();
    await later.done;
    await other.done;
    await service.idle();
  } finally {
    await cleanup();
  }
});

test("the child's room hires nobody (ADR 0091, 0173)", async () => {
  const { service, cleanup } = await childCompany(new ScriptedBridge());
  try {
    await assert.rejects(
      service.useTool("x".repeat(64), { tool: "hire_colleague", args: {} }),
      /この部屋では/u,
    );
  } finally {
    await cleanup();
  }
});

test("6.2 Sol and Astra can be hired, saved and passed unchanged to the CLI route", async () => {
  const bridge = new ModelBridge();
  bridge.events = [{ kind: "lifecycle", status: "completed" }];
  bridge.final = { status: "completed", text: "done" };
  const { service, store, cleanup } = await company(bridge);
  try {
    const existing = await service.hire({
      ...hireSora,
      agency: "openai-plan",
      tool: "codex",
      model: "gpt-6.1-sol",
      effort: "high",
    });
    const before = await store.employees();
    await service.modelChoices({ agency: "openai-plan" });
    assert.deepEqual(await store.employees(), before);
    const hired = await service.hire({
      ...hireSora,
      name: "アオイ",
      agency: "openai-plan",
      tool: "codex",
      model: "gpt-6.2-sol",
      effort: "high",
    });
    assert.equal(hired.model, "gpt-6.2-sol");
    for (const model of ["gpt-6.2-sol", "gpt-6.2-astra"]) {
      await service.setModel(hired.id, { model });
      assert.equal(
        (await store.employees()).find((one) => one.id === hired.id)?.model,
        model,
      );
      const { done } = await service.talk(hired.id, { text: "hello" });
      await done;
      assert.equal(bridge.started.at(-1)?.model, model);
    }
    assert.deepEqual(
      (await store.employees()).find((one) => one.id === existing.id),
      before[0],
    );
    await assert.rejects(
      service.setModel(hired.id, { model: "codex-auto-review" }),
      /一覧にありません/u,
    );
  } finally {
    await cleanup();
  }
});

test("without the bridge only the default is offered, and why", async () => {
  const { service, cleanup } = await company(new ScriptedBridge());
  try {
    const choices = await service.modelChoices({ agency: "openai-plan" });
    assert.deepEqual(choices.options, [{ model: "", label: "既定のモデル" }]);
    assert.match(choices.detail, /ブリッジ/u);
  } finally {
    await cleanup();
  }
});

test("the 図鑑 gets every agency's list at once, read from the bridge once (ADR 0158)", async () => {
  class CountingBridge extends ModelBridge {
    reads = 0;
    override async modelOptions() {
      this.reads += 1;
      return await super.modelOptions();
    }
  }
  const bridge = new CountingBridge();
  const { service, cleanup } = await company(bridge);
  try {
    const catalogue = await service.modelCatalogue();
    assert.equal(bridge.reads, 1, "one bridge read for all agencies");
    const of = (agency: string) =>
      catalogue.agencies.find((one) => one.agency === agency);
    for (const agency of [
      "anthropic-plan",
      "anthropic-api",
      "openai-plan",
      "deepseek-api",
    ]) {
      // Each one is exactly what that agency's model picker offers.
      assert.deepEqual(
        of(agency),
        await service.modelChoices({ agency }),
        `${agency} differs from its picker`,
      );
    }
    assert.deepEqual(
      of("anthropic-api")?.options.map((one) => one.model),
      ["", "claude-haiku-5-5"],
    );
    // A model on this PC with no server set says so, and has no models.
    assert.equal(of("local-lmstudio")?.options.length, 0);
    assert.ok(of("local-lmstudio")?.detail);
  } finally {
    await cleanup();
  }
});

test("without the bridge the 図鑑 gets no model names, and why", async () => {
  const { service, cleanup } = await company(new ScriptedBridge());
  try {
    const catalogue = await service.modelCatalogue();
    assert.ok(catalogue.agencies.length > 0);
    for (const one of catalogue.agencies) {
      assert.deepEqual(
        one.options.filter((option) => option.model !== ""),
        [],
        `${one.agency} named a model without the bridge`,
      );
      assert.ok(one.detail, `${one.agency} does not say why`);
    }
  } finally {
    await cleanup();
  }
});

test("the model and the access level are chosen when hiring", async () => {
  const bridge = new ModelBridge();
  const { service, store, cleanup } = await company(bridge);
  try {
    const sora = await service.hire({
      ...hireSora,
      agency: "openai-plan",
      tool: "codex",
      model: "gpt-5.5",
      access: "trusted",
    });
    assert.equal(sora.model, "gpt-5.5");
    assert.equal(sora.access, "trusted");
    await assert.rejects(
      service.hire({ ...hireSora, name: "ミナ", model: "gpt-9" }),
      /一覧にありません/u,
    );
    await assert.rejects(
      service.hire({ ...hireSora, name: "ミナ", access: "god" }),
      /慎重・標準・任せる/u,
    );
    assert.equal((await store.employees()).length, 1);
  } finally {
    await cleanup();
  }
});

test("the owner changes the model any time; the next run uses it", async () => {
  const bridge = new ModelBridge();
  bridge.events = [
    { kind: "message_completed", text: "はい。" },
    { kind: "lifecycle", status: "completed" },
  ];
  bridge.final = { status: "completed", text: "はい。" };
  const { service, store, cleanup } = await company(bridge);
  try {
    const sora = await service.hire({
      ...hireSora,
      agency: "openai-plan",
      tool: "codex",
      effort: "high",
    });
    await store.saveModelInUse(sora.id, "gpt-6.1-sol");
    const changed = await service.setModel(sora.id, { model: "gpt-5.5" });
    assert.equal(changed.model, "gpt-5.5");
    // gpt-5.5 does not take "high" here: the effort goes back to the default.
    assert.equal(changed.effort, "");
    assert.equal(changed.modelInUse ?? "", "");
    await assert.rejects(
      service.setModel(sora.id, { model: "gpt-9" }),
      /一覧にありません/u,
    );
    const { done } = await service.talk(sora.id, { text: "やあ" });
    await done;
    assert.equal(bridge.started.at(-1)?.model, "gpt-5.5");
    assert.match((await store.memory(sora.id)).at(-3)?.text ?? "", /gpt-5\.5/u);
    // Back to the default.
    assert.equal((await service.setModel(sora.id, { model: "" })).model, "");
  } finally {
    await cleanup();
  }
});

test("the owner deletes one item of the retrospective, or all of it", async () => {
  const { service, store, cleanup } = await company(new ScriptedBridge());
  try {
    await store.saveImprovements({
      practices: [
        {
          id: "P1",
          text: "a",
          reason: "r",
          by: "ソラ",
          adoptedAt: "2026-10-14T00:00:00.000Z",
          ownerDecided: true,
          retiredAt: null,
          retiredReason: "",
        },
        {
          id: "P2",
          text: "b",
          reason: "r",
          by: "ソラ",
          adoptedAt: "2026-10-14T00:00:00.000Z",
          ownerDecided: true,
          retiredAt: null,
          retiredReason: "",
        },
      ],
      proposals: [
        {
          id: "Q1",
          text: "c",
          reason: "r",
          by: "ソラ",
          at: "2026-10-14T00:00:00.000Z",
          decision: null,
          decidedAt: null,
        },
      ],
      sinceRetrospective: 4,
      lastRetrospectiveAt: "2026-10-14T00:00:00.000Z",
      auto: false,
    });
    const one = await service.deleteImprovement({ id: "P1" });
    assert.deepEqual(
      one.practices.map((p) => p.id),
      ["P2"],
    );
    await assert.rejects(
      service.deleteImprovement({ id: "P9" }),
      /見つかりません/u,
    );
    const all = await service.deleteImprovement({ all: true });
    assert.deepEqual(
      [all.practices, all.proposals, all.sinceRetrospective],
      [[], [], 0],
    );
    assert.equal(all.lastRetrospectiveAt, null);
    // Whether it looks back on its own is not part of the record.
    assert.equal(all.auto, false);
  } finally {
    await cleanup();
  }
});

// --------------------------------- effort, assignments, leave, dismissal (ADR 0080)

test("the owner sets how hard somebody thinks, within what the model takes", async () => {
  const { service, cleanup } = await company(new ModelBridge());
  try {
    const sora = await service.hire({
      ...hireSora,
      agency: "openai-plan",
      tool: "codex",
      model: "gpt-6.1-sol",
    });
    assert.equal(
      (await service.setEffort(sora.id, { effort: "ultra" })).effort,
      "ultra",
    );
    await assert.rejects(
      service.setEffort(sora.id, { effort: "medium" }),
      /low・high・ultra/u,
    );
    assert.equal((await service.setEffort(sora.id, { effort: "" })).effort, "");
  } finally {
    await cleanup();
  }
});

test("the owner puts people on projects, many to many", async () => {
  const { service, cleanup, folder } = await workCompany();
  try {
    const sora = await service.hire(hireSora);
    const aoi = await service.hire({ ...hireSora, name: "アオイ" });
    const a = await service.addProject({ text: `野菜カード\n${folder}` });
    const other = await mkdtemp(join(tmpdir(), "openceo-other-"));
    const b = await service.addProject({ text: `果物カード\n${other}` });
    await service.setAssignment({ projectId: a.id, employeeId: sora.id });
    await service.setAssignment({ projectId: a.id, employeeId: aoi.id });
    await service.setAssignment({ projectId: b.id, employeeId: sora.id });
    await service.setAssignment({
      projectId: a.id,
      employeeId: aoi.id,
      assigned: false,
    });
    const pairs = (await service.view()).assignments ?? [];
    assert.deepEqual(
      pairs
        .map(
          (one) =>
            `${one.projectId === a.id ? "a" : "b"}:${one.employeeId === sora.id ? "sora" : "aoi"}`,
        )
        .sort(),
      ["a:sora", "b:sora"],
    );
    await assert.rejects(
      service.setAssignment({ projectId: "nope", employeeId: sora.id }),
      /見つかりません/u,
    );
  } finally {
    await cleanup();
  }
});

test("a shared foundation has nobody in charge, and anybody may work in it without asking (ADR 0095)", async () => {
  const bridge = new HeldBridge();
  bridge.final = { status: "completed", text: "はい。" };
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  const store = new CompanyStore(dir);
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
    colleagueServer: {
      command: "node",
      args: ["colleague-mcp.js"],
      origin: "http://127.0.0.1:3000",
    },
  });
  try {
    const tsumugi = await service.hire({ ...hireSora, name: "ツムギ" });
    const riku = await service.hire({ ...hireSora, name: "リク" });
    const r10 = await store.addProject({
      name: "r10",
      folder: dir,
      atlasCard: "R10",
    });
    await service.setAssignment({ projectId: r10.id, employeeId: riku.id });
    const shared = await service.setProjectShared({
      projectId: r10.id,
      shared: true,
    });
    assert.equal(shared.shared, true);
    const view = await service.view();
    assert.equal(view.projects?.[0]?.shared, true);
    // Nobody is in charge of it any more.
    assert.deepEqual(view.assignments, []);
    assert.ok(
      (await store.companyLog()).some((one) =>
        /共有の基盤にしました/u.test(one.text),
      ),
    );

    // ツムギ, asked by nobody to arrange anything, uses it herself.
    const talk = await service.talk(tsumugi.id, { text: "note の続きを" });
    const token = tokenOf(bridge.started[0]);
    const listed = (await service.useTool(token, {
      tool: "list_projects",
      args: {},
    })) as { projects: { name: string; shared?: boolean }[] };
    assert.equal(listed.projects[0]?.shared, true);
    const assign = (await service.useTool(token, {
      tool: "assign_project",
      args: { name: "ツムギ", project: "r10" },
    })) as { done: boolean; reason?: string };
    assert.equal(assign.done, false);
    assert.match(assign.reason ?? "", /共有の基盤なので、担当はありません/u);
    const work = (await service.useTool(token, {
      tool: "assign_work",
      args: { name: "ツムギ", project: "r10", request: "note を出す準備" },
    })) as { answered: boolean };
    assert.equal(work.answered, true);
    const brief = await readFile(
      join(store.roomOf(tsumugi.id), "CLAUDE.md"),
      "utf8",
    );
    assert.match(brief, /共有の基盤/u);
    assert.match(brief, /承認が要ることは、これまでどおり/u);
    // The shape of a reply (ADR 0095).
    assert.match(brief, /1行目は「結論」か「社長に決めてほしいこと」だけ/u);
    assert.match(brief, /```choices/u);
    bridge.release();
    await talk.done;
    let idle = false;
    const settled = service.idle().then(() => {
      idle = true;
    });
    while (!idle) {
      bridge.release();
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    await settled;

    // Back to an ordinary project: people can be put on it again.
    assert.equal(
      (await service.setProjectShared({ projectId: r10.id, shared: false }))
        .shared,
      false,
    );
    await assert.rejects(
      service.setProjectShared({ projectId: "nope", shared: true }),
      /見つかりません/u,
    );
  } finally {
    bridge.release();
    await rm(dir, { recursive: true, force: true });
  }
});

test("an employee shows a screen and a report page; the owner's buttons open them on the PC or the phone (ADR 0095)", async () => {
  const bridge = new HeldBridge();
  bridge.final = { status: "completed", text: "見てください。" };
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  const store = new CompanyStore(dir);
  const opened: number[] = [];
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
    colleagueServer: {
      command: "node",
      args: ["colleague-mcp.js"],
      origin: "http://127.0.0.1:3000",
    },
    previews: {
      reserved: [3000, 3443],
      listening: async (port) => port === 5174,
      lanPort: async (port) => {
        opened.push(port);
        return 3450;
      },
    },
  });
  try {
    const nao = await service.hire({ ...hireSora, name: "ナオ" });
    const talk = await service.talk(nao.id, { text: "画面を見せて" });
    const token = tokenOf(bridge.started[0]);
    const turnId = (await store.latestTurn(nao.id))?.id ?? "";

    const own = (await service.useTool(token, {
      tool: "open_preview",
      args: { port: 3000, title: "x" },
    })) as { opened: boolean; reason?: string };
    assert.equal(own.opened, false, "the office's own port");
    const nothing = (await service.useTool(token, {
      tool: "open_preview",
      args: { port: 5175, title: "x" },
    })) as { opened: boolean; reason?: string };
    assert.equal(nothing.opened, false);
    assert.match(nothing.reason ?? "", /何も動いていません/u);
    const preview = (await service.useTool(token, {
      tool: "open_preview",
      args: { port: 5174, path: "/mockups/publisher.html", title: "投稿画面" },
    })) as { opened: boolean; note?: string };
    assert.equal(preview.opened, true);
    assert.match(
      preview.note ?? "",
      /アドレスやポート番号を書く必要はありません/u,
    );

    const room = store.roomOf(nao.id);
    await mkdir(join(room, "report"), { recursive: true });
    await writeFile(
      join(room, "report", "index.html"),
      "<body><p>まとめ</p></body>",
    );
    const outside = (await service.useTool(token, {
      tool: "publish_report",
      args: { file: join(dir, "elsewhere.html"), title: "x" },
    })) as { published: boolean };
    assert.equal(outside.published, false);
    const report = (await service.useTool(token, {
      tool: "publish_report",
      args: { file: join(room, "report", "index.html"), title: "コマ一覧" },
    })) as { published: boolean; note?: string };
    assert.equal(report.published, true);
    assert.match(report.note ?? "", /data-openceo-answer/u);

    const pages = (await service.view()).pages ?? [];
    assert.deepEqual(
      pages.map((one) => [one.kind, one.title, one.turnId === turnId]),
      [
        ["preview", "投稿画面", true],
        ["report", "コマ一覧", true],
      ],
    );
    assert.ok(
      !JSON.stringify(pages).includes("5174") &&
        !JSON.stringify(pages).includes(room),
      "the office is told the button, not the port or the file",
    );
    const previewId = pages[0]?.id ?? "";
    assert.equal(
      await service.previewAddress(previewId, "pc", "localhost"),
      "http://localhost:5174/mockups/publisher.html",
    );
    assert.deepEqual(opened, []);
    assert.equal(
      await service.previewAddress(previewId, "phone", "192.168.0.12"),
      "https://192.168.0.12:3450/mockups/publisher.html",
    );
    assert.deepEqual(opened, [5174]);
    const served = await service.reportPage(pages[1]?.id ?? "", "");
    assert.equal(served.status, 200);
    // An answer of the page is its own record, sent once (ADR 0171).
    assert.match(
      String(served.body),
      new RegExp(`/api/company/pages/${pages[1]?.id ?? ""}/answer`, "u"),
    );
    await assert.rejects(
      service.previewAddress("nope", "pc", "localhost"),
      /見つかりません/u,
    );
    bridge.release();
    await talk.done;
  } finally {
    bridge.release();
    await rm(dir, { recursive: true, force: true });
  }
});

test("a one-at-a-time foundation is used in turns; the next is told when it is free (ADR 0096)", async () => {
  const bridge = new HeldBridge();
  bridge.final = { status: "completed", text: "終わりました。" };
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  const store = new CompanyStore(dir);
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
    colleagueServer: {
      command: "node",
      args: ["colleague-mcp.js"],
      origin: "http://127.0.0.1:3000",
    },
  });
  try {
    const nao = await service.hire({ ...hireSora, name: "ナオ" });
    const tsumugi = await service.hire({ ...hireSora, name: "ツムギ" });
    const r10 = await store.addProject({
      name: "r10",
      folder: dir,
      atlasCard: "R10",
    });
    await service.setProjectShared({ projectId: r10.id, shared: true });
    const one = await service.setProjectShared({
      projectId: r10.id,
      oneAtATime: true,
    });
    assert.equal(one.oneAtATime, true);
    assert.equal(one.shared, true, "only that changes");

    const naoTalk = await service.talk(nao.id, { text: "X に出して" });
    const naoToken = tokenOf(bridge.started[0]);
    // ツムギ waits in the middle of work (as in the rehearsal, 10/27).
    const tsumugiTalk = await service.work(tsumugi.id, {
      projectId: r10.id,
      text: "note を出して",
    });
    const tsumugiToken = tokenOf(bridge.started[1]);
    assert.deepEqual(
      await service.useTool(naoToken, {
        tool: "reserve_foundation",
        args: { project: "r10" },
      }),
      {
        granted: true,
        note: "「r10」の順番を取りました。使い終わったら release_foundation で返してください。この仕事が終われば、返さなくても OpenCEO が返します。",
      },
    );
    const refused = (await service.useTool(tsumugiToken, {
      tool: "reserve_foundation",
      args: { project: "r10" },
    })) as { granted: boolean; reason?: string };
    assert.equal(refused.granted, false);
    assert.match(refused.reason ?? "", /いま ナオ が使っています/u);
    const view = await service.view();
    assert.deepEqual(view.foundations, [
      { projectId: r10.id, holder: nao.id, waiting: [tsumugi.id] },
    ]);
    assert.equal(
      (
        (await service.useTool(tsumugiToken, {
          tool: "release_foundation",
          args: { project: "r10" },
        })) as { released: boolean }
      ).released,
      false,
      "only the one who has it gives it back",
    );

    // Both finish; ナオ never gave it back: it is given back with her work,
    // and ツムギ, who waited, is told by OpenCEO.
    bridge.release();
    await naoTalk.done;
    // Her turn took the foundation: it worked the PC itself (ADR 0102).
    assert.equal((await store.turn(naoTalk.turn.id))?.computerUse, true);
    await tsumugiTalk.done;
    for (let tries = 0; tries < 400 && bridge.started.length < 3; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.equal(bridge.started.length, 3);
    assert.match(bridge.started[2]?.prompt ?? "", /「r10」が空きました/u);
    const told = await store.latestTurn(tsumugi.id);
    assert.equal(told?.system, true, "OpenCEO's words, not the owner's");
    // The history says OpenCEO delivered it, not the owner (CO-066).
    const kept = (await store.memory(tsumugi.id)).find((one) =>
      /「r10」が空きました/u.test(one.text),
    );
    assert.equal(kept?.kind, "note");
    assert.equal(kept?.from, "OpenCEO");
    // Back to that work as work, in its folder, with what was asked.
    assert.equal(told?.projectId, r10.id);
    // The owner asked for that work: their words are still its approval
    // (ADR 0098).
    assert.equal(told?.granted?.said, "note を出して");
    assert.match(
      bridge.started[2]?.instructions ?? "",
      /社長の言葉:「note を出して」/u,
    );
    assert.match(
      bridge.started[2]?.prompt ?? "",
      /待っていた仕事[\s\S]*note を出して/u,
    );
    assert.equal(bridge.started[2]?.workspace, dir);
    assert.deepEqual((await store.foundations()).holds, []);
    assert.deepEqual((await store.foundations()).waits, []);
    // In the turn OpenCEO started, ツムギ takes it and gives it back.
    const toldToken = tokenOf(bridge.started[2]);
    assert.equal(
      (
        (await service.useTool(toldToken, {
          tool: "reserve_foundation",
          args: { project: "r10" },
        })) as { granted: boolean }
      ).granted,
      true,
    );
    assert.equal((await store.foundations()).holds[0]?.turnId, told?.id);
    assert.equal(
      (
        (await service.useTool(toldToken, {
          tool: "release_foundation",
          args: { project: "r10" },
        })) as { released: boolean }
      ).released,
      true,
    );
    let idle = false;
    const settled = service.idle().then(() => {
      idle = true;
    });
    while (!idle) {
      bridge.release();
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    await settled;

    // Any number again: no turns to take.
    await service.setProjectShared({ projectId: r10.id, oneAtATime: false });
    const later = await service.talk(nao.id, { text: "もう一度" });
    const laterToken = tokenOf(bridge.started.at(-1));
    assert.match(
      (
        (await service.useTool(laterToken, {
          tool: "reserve_foundation",
          args: { project: "r10" },
        })) as { note?: string }
      ).note ?? "",
      /同時に何人でも使えます/u,
    );
    bridge.release();
    await later.done;
  } finally {
    bridge.release();
    // The last turn may still be putting its notes away on a busy machine.
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});

test("an employee the owner asked may assign and give roles, themselves too; otherwise not", async () => {
  const bridge = new HeldBridge();
  bridge.final = { status: "completed", text: "決めました。" };
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  const store = new CompanyStore(dir);
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
    colleagueServer: {
      command: "node",
      args: ["colleague-mcp.js"],
      origin: "http://127.0.0.1:3000",
    },
  });
  try {
    const kei = await service.hire(hireSora);
    const aoi = await service.hire({ ...hireSora, name: "アオイ" });
    const project = await store.addProject({
      name: "野菜カード",
      folder: dir,
      atlasCard: "野菜カード",
    });
    const asked = await service.talk(kei.id, {
      text: "野菜カードの体制を作って",
    });
    const token = tokenOf(bridge.started[0]);
    assert.deepEqual(
      await service.useTool(token, {
        tool: "assign_project",
        args: { name: "アオイ", project: "野菜カード" },
      }),
      { done: true },
    );
    assert.deepEqual(
      await service.useTool(token, {
        tool: "set_role",
        args: {
          name: "ソラ",
          title: "開発リーダー",
          mission: "開発を率いる。",
        },
      }),
      { done: true },
    );
    assert.deepEqual(
      await service.useTool(token, {
        tool: "set_role",
        args: { name: "アオイ", title: "調査", boss: "ソラ" },
      }),
      { done: true },
    );
    const view = await service.view();
    assert.deepEqual(view.assignments, [
      { projectId: project.id, employeeId: aoi.id },
    ]);
    const roles = Object.fromEntries(
      view.employees.map((one) => [one.name, one.role]),
    );
    assert.equal(roles["ソラ"]?.title, "開発リーダー");
    assert.equal(roles["アオイ"]?.reportsTo, kei.id);
    bridge.release();
    await asked.done;

    // A colleague asking is not the owner asking.
    const before = bridge.started.length;
    const fromColleague = service.askColleague(token, {
      name: "アオイ",
      message: "体制を変えて",
    });
    // Under load the colleague's run may start late: wait for it.
    for (
      let tries = 0;
      tries < 2000 && bridge.started.length === before;
      tries += 1
    ) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.equal(bridge.started.length, before + 1);
    const aoiToken = tokenOf(bridge.started.at(-1));
    const refused = (await service.useTool(aoiToken, {
      tool: "set_role",
      args: { name: "アオイ", title: "社長" },
    })) as { done: boolean; reason?: string };
    assert.equal(refused.done, false);
    assert.match(refused.reason ?? "", /社長がこの会話で頼んだときだけ/u);
    // Released until the colleague's answer is in, however late it started.
    let settled = false;
    void fromColleague.finally(() => {
      settled = true;
    });
    while (!settled) {
      bridge.release();
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    await service.idle();
  } finally {
    bridge.release();
    await rm(dir, { recursive: true, force: true });
  }
});

test("the secretary is a role: alone, or before the one they hold", async () => {
  const { service, cleanup } = await company(new ScriptedBridge());
  try {
    const sora = await service.hire(hireSora);
    await service.setSecretary({ employeeId: sora.id });
    assert.equal((await service.view()).employees[0]?.role?.title, "秘書");
    await service.setRole(sora.id, { text: "開発リーダー\n開発を率いる。" });
    assert.equal(
      (await service.view()).employees[0]?.role?.title,
      "秘書・開発リーダー",
    );
  } finally {
    await cleanup();
  }
});

test("writing 秘書 as the role is the appointment itself", async () => {
  const { service, store, cleanup } = await company(new ScriptedBridge());
  try {
    const sora = await service.hire(hireSora);
    const aoi = await service.hire({ ...hireSora, name: "アオイ" });
    await service.setRole(sora.id, {
      text: "秘書\n社長の頼みごとを最初に受ける。",
    });
    assert.equal((await service.view()).secretary, sora.id);
    assert.equal((await store.organization()).secretary, sora.id);
    assert.equal((await service.view()).employees[0]?.role?.title, "秘書");

    // The title is a role; somebody else typing it takes the post.
    await service.setRole(aoi.id, {
      text: "秘書・開発\n開発も見る。",
    });
    assert.equal((await service.view()).secretary, aoi.id);
    assert.equal((await store.organization()).secretary, aoi.id);

    // A title without 秘書 does not put the post down (ADR 0080).
    await service.setRole(aoi.id, { text: "開発\n開発を率いる。" });
    assert.equal((await service.view()).secretary, aoi.id);
    assert.equal(
      (await service.view()).employees[1]?.role?.title,
      "秘書・開発",
    );
  } finally {
    await cleanup();
  }
});

test("somebody on leave stays, but cannot be talked to until they are back", async () => {
  const { service, cleanup } = await talkingCompany();
  try {
    const sora = await service.hire(hireSora);
    const away = await service.setLeave(sora.id, { onLeave: true });
    assert.equal(away.onLeave, true);
    assert.equal(away.reachable, false);
    assert.match(away.reason, /休職中/u);
    const { turn } = await service.talk(sora.id, { text: "やあ" });
    assert.equal(turn.status, "failed");
    const back = await service.setLeave(sora.id, { onLeave: false });
    assert.equal(back.onLeave ?? false, false);
    const again = await service.talk(sora.id, { text: "やあ" });
    await again.done;
    assert.notEqual((await service.turn(again.turn.id)).status, "failed");
  } finally {
    await cleanup();
  }
});

test("letting somebody go needs a confirmation, keeps their memory, and clears what pointed at them", async () => {
  const { service, store, cleanup, folder } = await workCompany();
  try {
    const kei = await service.hire(hireSora);
    const aoi = await service.hire({ ...hireSora, name: "アオイ" });
    const project = await service.addProject({ text: `野菜カード\n${folder}` });
    await service.setAssignment({ projectId: project.id, employeeId: kei.id });
    await service.setSecretary({ employeeId: kei.id });
    await service.setRole(aoi.id, { text: "調査", reportsTo: kei.id });
    await assert.rejects(service.dismiss(kei.id, {}), /確かめて/u);
    await service.dismiss(kei.id, { confirm: true });
    const view = await service.view();
    assert.deepEqual(
      view.employees.map((one) => one.name),
      ["アオイ"],
    );
    assert.deepEqual(view.assignments, []);
    assert.equal(view.secretary, undefined);
    assert.equal(view.employees[0]?.role?.reportsTo, "owner");
    assert.equal(await store.employee(kei.id), null);
    const log = await service.conversation();
    assert.match(log.at(-1)?.text ?? "", /ソラ を解雇しました/u);
  } finally {
    await cleanup();
  }
});

test("the work somebody had open is closed when they go, and kept as it was (CO-121)", async () => {
  const { service, store, cleanup } = await workCompany();
  try {
    const kei = await service.hire(hireSora);
    const aoi = await service.hire({ ...hireSora, name: "アオイ" });
    const open = (
      id: string,
      assignee: string,
      status: "running" | "waiting",
    ) => ({
      id,
      version: 3,
      title: "毎時の投稿",
      goal: "にっちの note を毎時1本",
      assignee,
      status,
      done: ["1本目"],
      current: "2本目を書いている",
      remaining: ["2本目"],
      next: "公開",
      doneWhen: [],
      evidence: ["run-14840ea1"],
      where: { project: "nicchi" },
      openedAt: "2026-11-09T12:30:00.000Z",
      openedBy: assignee,
      updatedAt: "2026-11-09T12:30:00.000Z",
      updatedBy: assignee,
    });
    for (const one of [
      open("nicchi-hourly", kei.id, "waiting"),
      open("run-kei", kei.id, "running"),
      open("aoi-work", aoi.id, "running"),
    ])
      await store.saveWorkStates([...(await store.workStates()), one], one);
    await service.dismiss(kei.id, { confirm: true });
    const after = await store.workStates();
    const of = (id: string) => after.find((one) => one.id === id);
    for (const id of ["nicchi-hourly", "run-kei"]) {
      assert.equal(of(id)?.status, "done", id);
      assert.equal(of(id)?.closed, "assignee_gone", id);
      assert.equal(of(id)?.version, 4, id);
      // What it said is kept, with why it was closed.
      assert.match(
        of(id)?.current ?? "",
        /もういないので OpenCEO が閉じました.*2本目を書いている/u,
      );
      assert.deepEqual(of(id)?.done, ["1本目"]);
    }
    // Somebody still here keeps theirs open.
    assert.equal(of("aoi-work")?.status, "running");
    assert.equal(of("aoi-work")?.closed, undefined);
  } finally {
    await cleanup();
  }
});

test("work states left open by somebody already gone are closed by the sweep, once (CO-121)", async () => {
  const { service, store, cleanup } = await workCompany();
  try {
    const kei = await service.hire(hireSora);
    const gone = {
      id: "nicchi-20261109-2130-shichigosan",
      version: 2,
      title: "七五三の記事",
      goal: "毎時の投稿",
      assignee: "7b45e4b2-e7f2-4443-bff2-f62c73df293c",
      status: "waiting" as const,
      done: [],
      current: "",
      remaining: [],
      next: "",
      doneWhen: [],
      evidence: [],
      where: {},
      openedAt: "2026-11-09T12:30:00.000Z",
      openedBy: "7b45e4b2-e7f2-4443-bff2-f62c73df293c",
      updatedAt: "2026-11-09T12:30:00.000Z",
      updatedBy: "7b45e4b2-e7f2-4443-bff2-f62c73df293c",
    };
    const mine = {
      ...gone,
      id: "kei-work",
      assignee: kei.id,
      status: "running" as const,
    };
    await store.saveWorkStates([gone], gone);
    await store.saveWorkStates([gone, mine], mine);
    assert.deepEqual(await service.closeGoneWorkStates(), [gone.id]);
    // Already closed: nothing more to do.
    assert.deepEqual(await service.closeGoneWorkStates(), []);
    const after = await store.workStates();
    assert.equal(after.find((one) => one.id === gone.id)?.status, "done");
    assert.equal(after.find((one) => one.id === "kei-work")?.status, "running");
  } finally {
    await cleanup();
  }
});

// ------------------------------------------------ Claude Code too old (ADR 0081)

test("Claude Code too old for a model says what to do, and the model is marked until it is updated", async () => {
  const bridge = new ModelBridge();
  bridge.capabilityList = [
    {
      provider: "claude",
      route: "claude-stream-json",
      available: true,
      reason: "",
      version: "2.1.178",
    },
  ];
  bridge.events = [{ kind: "lifecycle", status: "failed" }];
  bridge.final = {
    status: "failed",
    text: "",
    error:
      "API Error: 400 Claude Code 2.1.178 does not support this model; version 2.1.280 or newer is required. Run 'claude update', or update the Claude desktop app, then try again.",
  };
  const { service, cleanup } = await company(bridge);
  try {
    const nao = await service.hire({
      ...hireSora,
      name: "ナオ",
      model: "claude-opus-5-5",
    });
    const { turn, done } = await service.talk(nao.id, { text: "やあ" });
    await done;
    const failed = await service.turn(turn.id);
    assert.match(failed.error, /Claude Code が古い/u);
    assert.match(failed.error, /claude update/u);
    assert.match(failed.error, /2\.1\.280 以上/u);
    const before = await service.modelChoices({ agency: "anthropic-plan" });
    const opus = before.options.find((one) => one.model === "claude-opus-5-5");
    assert.equal(opus?.needsUpdate, "2.1.280");
    assert.match(opus?.label ?? "", /2\.1\.280 以上が必要/u);

    // Updated: the mark goes.
    bridge.capabilityList = [
      {
        provider: "claude",
        route: "claude-stream-json",
        available: true,
        reason: "",
        version: "2.1.301",
      },
    ];
    (service as unknown as { cached: unknown }).cached = null;
    const after = await service.modelChoices({ agency: "anthropic-plan" });
    assert.equal(
      after.options.find((one) => one.model === "claude-opus-5-5")?.needsUpdate,
      undefined,
    );
  } finally {
    await cleanup();
  }
});

// --------------------------------------------- read on one device (ADR 0083)

test("a reply read on one device is read on every device", async () => {
  const { service, cleanup } = await talkingCompany();
  try {
    const sora = await service.hire(hireSora);
    const { turn, done } = await service.talk(sora.id, { text: "やあ" });
    await done;
    assert.equal((await service.view()).employees[0]?.lastTurnSeen, undefined);
    await service.markSeen({ turnId: turn.id });
    // Another device asks the same server.
    assert.equal((await service.view()).employees[0]?.lastTurnSeen, true);
    await assert.rejects(
      service.markSeen({ turnId: "nope" }),
      /見つかりません/u,
    );
    // A newer reply is new again.
    const next = await service.talk(sora.id, { text: "もう一つ" });
    await next.done;
    assert.equal((await service.view()).employees[0]?.lastTurnSeen, undefined);
  } finally {
    await cleanup();
  }
});

// ------------------------------- new projects, schedules, paths (ADR 0085)

/** A company whose bridge holds every run until released. */
async function heldCompany(
  extra: Partial<ConstructorParameters<typeof CompanyService>[0]> = {},
  now: () => Date = () => new Date(),
) {
  const bridge = new HeldBridge();
  bridge.final = { status: "completed", text: "はい。" };
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  const store = new CompanyStore(dir, "default", now);
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
    now,
    colleagueServer: {
      command: "node",
      args: ["colleague-mcp.js"],
      origin: "http://127.0.0.1:3000",
    },
    ...extra,
  });
  return { bridge, dir, store, service };
}

test("an employee the owner asked makes a new project: folder, repository, project, and them on it", async () => {
  const made: string[] = [];
  const { bridge, dir, store, service } = await heldCompany({
    initRepository: async (folder) => {
      made.push(folder);
      return true;
    },
  });
  try {
    const nao = await service.hire({ ...hireSora, name: "ナオ" });
    const asked = await service.talk(nao.id, {
      text: "sato という新しいプロジェクトを作って",
    });
    const token = tokenOf(bridge.started[0]);
    const parent = join(dir, "repos");
    const answer = (await service.useTool(token, {
      tool: "create_project",
      args: { name: "sato", parent },
    })) as { created: boolean; project?: { id: string; folder: string } };
    assert.equal(answer.created, true);
    assert.equal(answer.project?.folder, join(parent, "sato"));
    assert.deepEqual(made, [join(parent, "sato")]);
    const view = await service.view();
    assert.ok(view.projects?.some((one) => one.name === "sato"));
    assert.deepEqual(view.assignments, [
      { projectId: answer.project?.id, employeeId: nao.id },
    ]);
    // The same again: the folder is there.
    const again = (await service.useTool(token, {
      tool: "create_project",
      args: { name: "sato", parent },
    })) as { created: boolean; reason?: string };
    assert.equal(again.created, false);
    // Without a parent, where the other projects are.
    const next = (await service.useTool(token, {
      tool: "create_project",
      args: { name: "kanji" },
    })) as { created: boolean; project?: { folder: string } };
    assert.equal(next.project?.folder, join(parent, "kanji"));
    const bad = (await service.useTool(token, {
      tool: "create_project",
      args: { name: "../x" },
    })) as { created: boolean };
    assert.equal(bad.created, false);
    bridge.release();
    await asked.done;
    void store;
  } finally {
    bridge.release();
    await rm(dir, { recursive: true, force: true });
  }
});

test("a new project is made only when the owner asked", async () => {
  const { bridge, dir, service } = await heldCompany();
  try {
    const nao = await service.hire({ ...hireSora, name: "ナオ" });
    const asked = await service.talk(nao.id, { text: "やあ" });
    const token = tokenOf(bridge.started[0]);
    bridge.release();
    await asked.done;
    const refused = (await service.useTool(token, {
      tool: "create_project",
      args: { name: "x", parent: dir },
    })) as { created: boolean; reason?: string };
    assert.equal(refused.created, false);
  } finally {
    bridge.release();
    await rm(dir, { recursive: true, force: true });
  }
});

test("an employee schedules words for later; they are said then, as the owner's", async () => {
  let clock = new Date("2026-10-18T00:00:00.000Z").getTime();
  const { bridge, dir, service } = await heldCompany({}, () => new Date(clock));
  try {
    const nao = await service.hire({ ...hireSora, name: "ナオ" });
    const asked = await service.talk(nao.id, {
      text: "30分後に進み具合を見て",
    });
    const token = tokenOf(bridge.started[0]);
    const set = (await service.useTool(token, {
      tool: "schedule_later",
      args: { text: "ケイの作業が終わったか見る", after_minutes: 30 },
    })) as { scheduled: boolean; id?: string; at?: string };
    assert.equal(set.scheduled, true);
    assert.equal(set.at, "2026-10-18T00:30:00.000Z");
    const tooSoon = (await service.useTool(token, {
      tool: "schedule_later",
      args: { text: "x", after_minutes: 0 },
    })) as { scheduled: boolean };
    assert.equal(tooSoon.scheduled, false);
    assert.equal((await service.view()).schedules?.length, 1);
    bridge.release();
    await asked.done;

    // Not yet.
    assert.equal(await service.runDueSchedules(), 0);
    clock += 31 * 60_000;
    assert.equal(await service.runDueSchedules(), 1);
    assert.match(
      bridge.started.at(-1)?.prompt ?? "",
      /予約していたこと.*ケイの作業が終わったか見る/su,
    );
    assert.equal((await service.view()).schedules?.length, 0);
    bridge.release();
    await service.idle();
  } finally {
    bridge.release();
    await rm(dir, { recursive: true, force: true });
  }
});

/** Somebody with one schedule due at once, and what the log says of it. */
async function dueCompany(extra: Partial<Schedule> = {}) {
  const start = "2026-10-18T00:00:00.000Z";
  let clock = Date.parse(start);
  const app = await heldCompany({}, () => new Date(clock));
  const nao = await app.service.hire({ ...hireSora, name: "ナオ" });
  await app.store.saveSchedules([
    {
      id: "due",
      employeeId: nao.id,
      at: start,
      text: "ケイの作業が終わったか見る",
      by: nao.id,
      createdAt: start,
      ...extra,
    },
  ]);
  return {
    ...app,
    nao,
    minutes: (count: number) => {
      clock += count * 60_000;
    },
    due: async () => (await app.store.schedules())[0],
    turns: async () => (await app.store.turnsOf(nao.id)).length,
    /** The lines OpenCEO wrote about a schedule it could not start. */
    lines: async () =>
      (await app.store.companyLog())
        .map((one) => one.text)
        .filter((text) =>
          /始められ(?:ません|なかった)|始める途中で失敗/u.test(text),
        ),
    cleanup: async () => {
      app.bridge.release();
      await app.service.idle();
      await rm(app.dir, { recursive: true, force: true });
    },
  };
}

test("CO-227 a one-off that cannot start yet is kept, and starts once when it can", async () => {
  const app = await dueCompany();
  try {
    app.bridge.unreachable = true;
    assert.equal(await app.service.runDueSchedules(), 1);
    // No turn that failed: the same schedule, two minutes on.
    assert.equal(await app.turns(), 0);
    const kept = await app.due();
    assert.equal(kept?.id, "due");
    assert.equal(kept?.at, "2026-10-18T00:02:00.000Z");
    assert.equal(kept?.starts, 1);
    assert.deepEqual(await app.lines(), []);

    app.bridge.unreachable = false;
    app.minutes(1);
    assert.equal(await app.service.runDueSchedules(), 0, "not before its time");
    app.minutes(1);
    assert.equal(await app.service.runDueSchedules(), 1);
    assert.equal(app.bridge.started.length, 1);
    assert.equal(await app.turns(), 1);
    assert.equal(await app.due(), undefined);
    app.bridge.release();
    await app.service.idle();
    app.minutes(60);
    assert.equal(await app.service.runDueSchedules(), 0);
    assert.equal(app.bridge.started.length, 1);
    assert.deepEqual(await app.lines(), []);
  } finally {
    await app.cleanup();
  }
});

test("CO-227 a stopped turn's resume that cannot start keeps what it carries on", async () => {
  const resume = { turnId: "00000000-0000-4000-8000-000000000001", tries: 1 };
  const app = await dueCompany({ by: "openceo", resume });
  try {
    app.bridge.unreachable = true;
    assert.equal(await app.service.runDueSchedules(), 1);
    assert.deepEqual((await app.due())?.resume, resume);
    app.bridge.unreachable = false;
    app.minutes(2);
    assert.equal(await app.service.runDueSchedules(), 1);
    const turn = await app.store.latestTurn(app.nao.id);
    assert.equal(turn?.resumeOf, resume.turnId);
    assert.equal(turn?.resumes, 1);
    assert.equal(await app.due(), undefined);
  } finally {
    await app.cleanup();
  }
});

test("CO-227 the waits double up to 30 minutes, and the eighth failure lets it go with one line", async () => {
  const app = await dueCompany();
  const diagnosed: unknown[] = [];
  app.store.diagnose = async (error) => void diagnosed.push(error);
  try {
    app.bridge.unreachable = true;
    for (const [index, wait] of [2, 4, 8, 16, 30, 30, 30].entries()) {
      const before = Date.parse((await app.due())?.at ?? "");
      assert.equal(await app.service.runDueSchedules(), 1);
      const kept = await app.due();
      assert.equal(kept?.starts, index + 1);
      assert.equal(Date.parse(kept?.at ?? "") - before, wait * 60_000);
      assert.deepEqual(await app.lines(), []);
      app.minutes(wait);
    }
    assert.equal(await app.service.runDueSchedules(), 1);
    assert.equal(await app.due(), undefined);
    const lines = await app.lines();
    assert.equal(lines.length, 1);
    assert.match(
      lines[0] ?? "",
      /8回試しても.*ケイの作業が終わったか見る.*理由: connect ECONNREFUSED/su,
    );
    app.minutes(60);
    assert.equal(await app.service.runDueSchedules(), 0);
    assert.equal(await app.turns(), 0);
    // Each failure is in the diagnostics.
    assert.equal(diagnosed.length, 8);
  } finally {
    await app.cleanup();
  }
});

test("CO-227 a failure before the turn is kept is tried again; one after it never is", async (t) => {
  const app = await dueCompany();
  try {
    const memory = t.mock.method(app.store, "remember", () =>
      Promise.reject(new Error("記憶に書けません")),
    );
    assert.equal(await app.service.runDueSchedules(), 1);
    assert.equal((await app.due())?.starts, 1);
    assert.deepEqual(await app.lines(), []);
    memory.mock.restore();

    // The turn was kept, or half kept: saying it again could say it twice.
    const save = app.store.saveTurn.bind(app.store);
    const turns = t.mock.method(
      app.store,
      "saveTurn",
      async (one: TurnView) => {
        await save(one);
        throw new Error("保存の途中で失敗");
      },
    );
    app.minutes(2);
    assert.equal(await app.service.runDueSchedules(), 1);
    turns.mock.restore();
    assert.equal(await app.due(), undefined);
    assert.equal(await app.turns(), 1);
    const lines = await app.lines();
    assert.equal(lines.length, 1);
    assert.match(lines[0] ?? "", /やり直しません.*保存の途中で失敗/su);
    app.minutes(60);
    assert.equal(await app.service.runDueSchedules(), 0);
    assert.equal(app.bridge.started.length, 0);
  } finally {
    await app.cleanup();
  }
});

test("CO-227 a start that failed after the turn was kept is not said again even when its line cannot be written", async (t) => {
  const app = await dueCompany();
  try {
    const save = app.store.saveTurn.bind(app.store);
    const turns = t.mock.method(
      app.store,
      "saveTurn",
      async (one: TurnView) => {
        // From here on the log cannot be written either.
        t.mock.method(app.store, "appendLog", () =>
          Promise.reject(new Error("空きがありません")),
        );
        await save(one);
        throw new Error("保存の途中で失敗");
      },
    );
    assert.equal(await app.service.runDueSchedules(), 1);
    assert.equal(turns.mock.callCount(), 1);
    t.mock.restoreAll();
    assert.equal(await app.due(), undefined);
    app.minutes(60);
    assert.equal(await app.service.runDueSchedules(), 0);
    assert.equal(await app.turns(), 1);
  } finally {
    await app.cleanup();
  }
});

test("CO-227 taken back or stopped while it waits, a schedule does not start", async () => {
  for (const what of ["cancel", "pause"] as const) {
    const app = await dueCompany();
    try {
      app.bridge.unreachable = true;
      assert.equal(await app.service.runDueSchedules(), 1);
      if (what === "cancel") await app.service.cancelSchedule({ id: "due" });
      else await app.service.pauseSchedule({ id: "due" });
      app.bridge.unreachable = false;
      app.minutes(60);
      assert.equal(await app.service.runDueSchedules(), 0);
      assert.equal(app.bridge.started.length, 0);
      const left = await app.due();
      if (what === "cancel") assert.equal(left, undefined);
      else {
        assert.equal(left?.pausedBy, "owner");
        // Started again by the owner, it is said.
        await app.service.pauseSchedule({ id: "due", paused: false });
        assert.equal(await app.service.runDueSchedules(), 1);
        assert.equal(app.bridge.started.length, 1);
      }
    } finally {
      await app.cleanup();
    }
  }
});

test("CO-227 what changes while a start is failing is not written over", async () => {
  for (const what of ["cancel", "pause", "move"] as const) {
    const app = await dueCompany();
    try {
      const later = "2026-10-18T09:00:00.000Z";
      let changed = false;
      app.bridge.capabilities = async () => {
        if (!changed) {
          changed = true;
          if (what === "cancel")
            await app.service.cancelSchedule({ id: "due" });
          else if (what === "pause")
            await app.service.pauseSchedule({ id: "due" });
          else
            await app.store.saveSchedules(
              (await app.store.schedules()).map((one) => ({
                ...one,
                at: later,
              })),
            );
        }
        throw new Error("connect ECONNREFUSED");
      };
      assert.equal(await app.service.runDueSchedules(), 1);
      const left = await app.due();
      if (what === "cancel") assert.equal(left, undefined);
      if (what === "pause") assert.equal(left?.pausedBy, "owner");
      if (what === "move") {
        assert.equal(left?.at, later);
        assert.equal(left?.starts, 1);
      }
    } finally {
      await app.cleanup();
    }
  }
});

test("CO-227 a repeat that could not start goes on to its next time, with one line", async () => {
  const app = await dueCompany({
    repeat: { every: "day", time: "09:00" },
    timeZone: "Asia/Tokyo",
  });
  try {
    app.store.remember = () => Promise.reject(new Error("記憶に書けません"));
    assert.equal(await app.service.runDueSchedules(), 1);
    const next = await app.due();
    assert.equal(next?.at, "2026-10-19T00:00:00.000Z");
    assert.equal(next?.starts, undefined);
    const lines = await app.lines();
    assert.equal(lines.length, 1);
    assert.match(lines[0] ?? "", /記憶に書けません。次は .*09:00/su);
    app.minutes(60);
    assert.equal(await app.service.runDueSchedules(), 0);
  } finally {
    await app.cleanup();
  }
});

test("CO-227 somebody busy has a due one-off kept in the queue, as before", async () => {
  const app = await dueCompany();
  try {
    await app.service.talk(app.nao.id, { text: "いまの仕事" });
    app.bridge.unreachable = true;
    assert.equal(await app.service.runDueSchedules(), 1);
    assert.equal(await app.due(), undefined);
    assert.equal((await app.store.queue()).length, 1);
    assert.deepEqual(await app.lines(), []);
    // Not said when the talk ends: that run would be held open.
    await app.store.saveQueue([]);
    app.bridge.unreachable = false;
  } finally {
    await app.cleanup();
  }
});

test("CO-227 the count of failed starts is read back, and anything else there is not a schedule", () => {
  const one = {
    id: "due",
    employeeId: "nao",
    at: "",
    text: "",
    by: "",
    createdAt: "",
  };
  assert.equal(isSchedule(one), true);
  assert.equal(isSchedule({ ...one, starts: 7 }), true);
  for (const starts of [-1, 1.5, "1", null])
    assert.equal(isSchedule({ ...one, starts }), false);
});

test("the owner takes a schedule back", async () => {
  const { bridge, dir, service } = await heldCompany();
  try {
    const nao = await service.hire({ ...hireSora, name: "ナオ" });
    const asked = await service.talk(nao.id, { text: "あとで見て" });
    const token = tokenOf(bridge.started[0]);
    const set = (await service.useTool(token, {
      tool: "schedule_later",
      args: { text: "見る", after_minutes: 10 },
    })) as { id?: string };
    await service.cancelSchedule({ id: set.id });
    assert.equal((await service.view()).schedules?.length, 0);
    await assert.rejects(
      service.cancelSchedule({ id: set.id }),
      /見つかりません/u,
    );
    bridge.release();
    await asked.done;
  } finally {
    bridge.release();
    await rm(dir, { recursive: true, force: true });
  }
});

// ------------------------------------- repeats and permissions (ADR 0109)

test("a repeat comes round again, as work in its project with the owner's words, on the owner's clock (ADR 0109)", async () => {
  // 10:00 in Japan.
  let clock = new Date("2026-11-05T01:00:00.000Z").getTime();
  const { bridge, dir, store, service } = await heldCompany(
    { timeZone: "Asia/Tokyo" },
    () => new Date(clock),
  );
  try {
    const nao = await service.hire({ ...hireSora, name: "ナオ" });
    const project = await store.addProject({
      name: "publisher",
      folder: dir,
      atlasCard: "Publisher",
    });
    const asked = await service.talk(nao.id, {
      text: "毎日21時に、にっちの note を出して",
    });
    const token = tokenOf(bridge.started[0]);
    const set = (await service.useTool(token, {
      tool: "schedule_later",
      args: {
        text: "にっちの note を出す",
        repeat: "毎日21時",
        project: "publisher",
      },
    })) as { scheduled: boolean; at?: string; repeat?: string };
    assert.deepEqual(set, {
      scheduled: true,
      id: (set as { id?: string }).id,
      at: "2026-11-05T12:00:00.000Z",
      repeat: "毎日 21:00",
    });
    for (const [args, reason] of [
      [{ text: "x", repeat: "そのうち" }, /読めませんでした/u],
      [{ text: "x", repeat: "毎日 9:00", project: "nope" }, /nope/u],
    ] as const) {
      const refused = (await service.useTool(token, {
        tool: "schedule_later",
        args,
      })) as { scheduled: boolean; reason?: string };
      assert.equal(refused.scheduled, false);
      assert.match(refused.reason ?? "", reason);
    }
    const listed = (await service.useTool(token, {
      tool: "list_my_schedules",
      args: {},
    })) as { schedules: { when: string; project?: string }[] };
    assert.equal(listed.schedules[0]?.when, "毎日 21:00（次は 11/05 21:00）");
    assert.equal(listed.schedules[0]?.project, "publisher");
    assert.match(
      (await store.companyLog()).map((one) => one.text).join("\n"),
      /毎日 21:00（次は 11\/05 21:00） に予約（publisher で作業）/u,
    );
    bridge.release();
    await asked.done;

    assert.equal(await service.runDueSchedules(), 0);
    clock = new Date("2026-11-05T12:00:30.000Z").getTime();
    assert.equal(await service.runDueSchedules(), 1);
    const run = bridge.started.at(-1);
    assert.equal(run?.workspace, dir, "work in the project's folder");
    assert.match(run?.prompt ?? "", /予約していたこと.*毎日 21:00.*にっち/su);
    // The work carries the owner's words it was set under (ADR 0098).
    assert.match(
      run?.instructions ?? "",
      /毎日21時に、にっちの note を出して/u,
    );
    const turn = await store.latestTurn(nao.id);
    assert.equal(turn?.projectId, project.id);
    assert.equal(turn?.granted?.said, "毎日21時に、にっちの note を出して");
    // A schedule's turn is never the owner's own words to post on (ADR 0100).
    assert.equal(ownersOwnTurn(turn!), false);
    const after = (await service.view()).schedules ?? [];
    assert.equal(after.length, 1, "a repeat stays");
    assert.equal(after[0]?.at, "2026-11-06T12:00:00.000Z");
    bridge.release();
    await service.idle();
  } finally {
    bridge.release();
    await rm(dir, { recursive: true, force: true });
  }
});

test("a one-time reminder whose time passed while OpenCEO was off is still said, once, however late", async () => {
  // Asked of Koharu 2026-11-20: a reminder must not be lost to a PC that was
  // off at its time. Only a repeat waits for its next time (ADR 0109).
  let clock = new Date("2026-11-20T03:00:00.000Z").getTime();
  const { bridge, dir, service } = await heldCompany(
    { timeZone: "Asia/Tokyo" },
    () => new Date(clock),
  );
  try {
    const kai = await service.hire({ ...hireSora, name: "カイ" });
    const asked = await service.talk(kai.id, {
      text: "明日9時にリマインドして",
    });
    const token = tokenOf(bridge.started[0]);
    const set = (await service.useTool(token, {
      tool: "schedule_later",
      args: {
        text: "本を送る・アンケートを周知する",
        at: "2026-11-21T09:00:00+09:00",
      },
    })) as { scheduled: boolean; at?: string };
    assert.equal(set.scheduled, true);
    assert.equal(set.at, "2026-11-21T00:00:00.000Z");
    bridge.release();
    await asked.done;
    const started = bridge.started.length;

    // Off from before 9:00 until three days later.
    clock = new Date("2026-11-24T05:00:00.000Z").getTime();
    assert.equal(await service.runDueSchedules(), 1);
    assert.equal(bridge.started.length, started + 1);
    assert.match(
      bridge.started.at(-1)?.prompt ?? "",
      /本を送る・アンケートを周知する/u,
    );
    assert.equal((await service.view()).schedules?.length, 0);
    bridge.release();
    await service.idle();
    assert.equal(await service.runDueSchedules(), 0);
  } finally {
    bridge.release();
    await rm(dir, { recursive: true, force: true });
  }
});

test("times missed while OpenCEO was off are done once, or passed over when too old (ADR 0109)", async () => {
  let clock = new Date("2026-11-05T01:00:00.000Z").getTime();
  const { bridge, dir, store, service } = await heldCompany(
    { timeZone: "Asia/Tokyo" },
    () => new Date(clock),
  );
  try {
    const nao = await service.hire({ ...hireSora, name: "ナオ" });
    const asked = await service.talk(nao.id, { text: "毎晩9時に見て" });
    const token = tokenOf(bridge.started[0]);
    await service.useTool(token, {
      tool: "schedule_later",
      args: { text: "閲覧数を見る", repeat: "毎晩9時" },
    });
    bridge.release();
    await asked.done;
    const started = bridge.started.length;

    // Three days off; back at 22:00 on 11/08: three times missed, the newest
    // an hour ago. Done once, not three times.
    clock = new Date("2026-11-08T13:00:00.000Z").getTime();
    assert.equal(await service.runDueSchedules(), 1);
    assert.equal(bridge.started.length, started + 1);
    assert.equal(
      (await service.view()).schedules?.[0]?.at,
      "2026-11-09T12:00:00.000Z",
    );
    bridge.release();
    await service.idle();

    // Off again; back at 10:00 on 11/10, thirteen hours after 21:00: too
    // late to be worth it, so it waits for its next time and says so.
    clock = new Date("2026-11-10T01:00:00.000Z").getTime();
    assert.equal(await service.runDueSchedules(), 0);
    assert.equal(bridge.started.length, started + 1);
    assert.equal(
      (await service.view()).schedules?.[0]?.at,
      "2026-11-10T12:00:00.000Z",
    );
    assert.match(
      (await store.companyLog()).at(-1)?.text ?? "",
      /遅れて始めずに次の回を待ちます/u,
    );
  } finally {
    bridge.release();
    await rm(dir, { recursive: true, force: true });
  }
});

test("each repeat says what it does when late: at once, skipped, or in its cheaper hours (ADR 0164)", async () => {
  let clock = new Date("2026-12-13T01:00:00.000Z").getTime();
  const { bridge, dir, store, service } = await heldCompany(
    { timeZone: "Asia/Tokyo" },
    () => new Date(clock),
  );
  try {
    const riku = await service.hire({ ...hireSora, name: "リク" });
    const asked = await service.talk(riku.id, { text: "毎日の枠を作って" });
    const token = tokenOf(bridge.started[0]);
    const book = async (args: Record<string, unknown>) =>
      (await service.useTool(token, { tool: "schedule_later", args })) as {
        scheduled: boolean;
        id?: string;
        reason?: string;
      };
    // 03:00 JST at once; 21:00 JST skipped; 07:30 JST in 01:30–09:30 JST.
    const now = await book({
      text: "朝3時",
      repeat: "毎日 3:00",
      if_late: "now",
    });
    const skip = await book({
      text: "夜9時",
      repeat: "毎日 21:00",
      if_late: "skip",
    });
    const cheap = await book({
      text: "昼1時",
      repeat: "毎日 13:00",
      if_late: "cheap",
      cheap_from: "1:30",
      cheap_to: "09:30",
    });
    assert.ok(now.scheduled && skip.scheduled && cheap.scheduled);
    // Unreadable, or on a one-off, it is refused and nothing is kept.
    assert.match(
      (await book({ text: "x", repeat: "毎日 4:00", if_late: "cheap" }))
        .reason ?? "",
      /cheap_from/u,
    );
    assert.match(
      (await book({ text: "x", after_minutes: 30, if_late: "now" })).reason ??
        "",
      /繰り返しの予定だけ/u,
    );
    const views = (await service.view()).schedules ?? [];
    assert.equal(views.length, 3);
    assert.equal(
      views.find((one) => one.id === cheap.id)?.ifLate?.text,
      "遅れたら 01:30〜09:30 まで待って1回",
    );
    // Changed afterwards with pause_schedule, still going: back to the way
    // before, and to skipping again.
    assert.deepEqual(
      await service.useTool(token, {
        tool: "pause_schedule",
        args: { id: skip.id, if_late: "default" },
      }),
      { paused: false, if_late: "遅れたら12時間以内なら1回（いつもどおり）" },
    );
    assert.equal(
      (await store.schedules()).find((one) => one.id === skip.id)?.ifLate,
      undefined,
    );
    assert.deepEqual(
      await service.useTool(token, {
        tool: "pause_schedule",
        args: { id: skip.id, if_late: "skip" },
      }),
      { paused: false, if_late: "遅れたら飛ばして次の回" },
    );
    bridge.release();
    await asked.done;
    const started = bridge.started.length;

    // OpenCEO was off from 12/13 evening to 12/14 14:30 JST (05:30 UTC):
    // 21:00 and 03:00 passed, and 13:00 an hour and a half ago.
    clock = new Date("2026-12-14T05:30:00.000Z").getTime();
    assert.equal(await service.runDueSchedules(), 1, "only 03:00, at once");
    assert.equal(bridge.started.length, started + 1);
    assert.match(bridge.started.at(-1)?.prompt ?? "", /朝3時/u);
    bridge.release();
    await service.idle();
    const log = (await store.companyLog()).map((one) => one.text);
    assert.ok(
      log.some((text) =>
        /遅れて始めずに次の回を待ちます: 毎日 21:00/u.test(text),
      ),
    );
    assert.ok(
      log.some((text) =>
        /割安の時間（01:30〜09:30）の 12\/15 01:30 に1回します/u.test(text),
      ),
    );
    const after = await store.schedules();
    const once = after.find((one) => !one.repeat);
    assert.ok(once, "the 13:00 one is put off to the cheaper hours");
    assert.equal(once.at, "2026-12-14T16:30:00.000Z");
    assert.equal(once.text, "昼1時");
    assert.equal(
      after.find((one) => one.id === cheap.id)?.at,
      "2026-12-15T04:00:00.000Z",
    );

    // It comes due in the cheaper hours, and is said then.
    clock = new Date("2026-12-14T16:31:00.000Z").getTime();
    assert.equal(await service.runDueSchedules(), 1);
    assert.match(bridge.started.at(-1)?.prompt ?? "", /昼1時/u);
    bridge.release();
    await service.idle();

    // The owner sets it from the panel on anybody's repeat.
    const view = await service.pauseSchedule({
      id: now.id,
      ifLate: { do: "skip" },
    });
    assert.equal(view.ifLate?.do, "skip");
    assert.equal(view.paused, undefined);
    await assert.rejects(
      service.pauseSchedule({ id: now.id, ifLate: { do: "later" } }),
      /遅れたときの扱い/u,
    );
  } finally {
    bridge.release();
    await rm(dir, { recursive: true, force: true });
  }
});

test("an employee stops and restarts their schedules; the owner's are the owner's to change (ADR 0109)", async () => {
  let clock = new Date("2026-11-05T01:00:00.000Z").getTime();
  const { bridge, dir, store, service } = await heldCompany(
    { timeZone: "Asia/Tokyo" },
    () => new Date(clock),
  );
  try {
    const nao = await service.hire({ ...hireSora, name: "ナオ" });
    await store.addProject({ name: "pub", folder: dir, atlasCard: "Pub" });
    const asked = await service.talk(nao.id, { text: "平日の朝に見て" });
    const token = tokenOf(bridge.started[0]);
    const mine = (await service.useTool(token, {
      tool: "schedule_later",
      args: { text: "見る", repeat: "平日 9:00" },
    })) as { id: string };
    assert.deepEqual(
      await service.useTool(token, {
        tool: "pause_schedule",
        args: { id: mine.id },
      }),
      { paused: true },
    );
    clock = new Date("2026-11-06T00:30:00.000Z").getTime();
    assert.equal(await service.runDueSchedules(), 0, "stopped, not said");
    assert.deepEqual(
      await service.useTool(token, {
        tool: "pause_schedule",
        args: { id: mine.id, paused: false },
      }),
      { paused: false },
    );
    // Started again from its next time, not the one it missed.
    assert.equal(
      (await service.view()).schedules?.[0]?.at,
      "2026-11-09T00:00:00.000Z",
    );
    // The owner stops it: only the owner starts it again.
    await service.pauseSchedule({ id: mine.id, paused: true });
    const again = (await service.useTool(token, {
      tool: "pause_schedule",
      args: { id: mine.id, paused: false },
    })) as { paused: boolean; reason?: string };
    assert.equal(again.paused, true);
    assert.match(again.reason ?? "", /社長だけが再開/u);

    // The owner sets one from the panel: the owner's words, its approval.
    const owners = await service.createSchedule({
      employeeId: nao.id,
      text: "にっちの note を20本出す",
      repeat: "毎日 21:00",
      project: "pub",
    });
    assert.equal(owners.by, "owner");
    assert.equal(owners.repeat, "毎日 21:00");
    const kept = (await store.schedules()).find((one) => one.id === owners.id);
    assert.equal(kept?.granted?.said, "にっちの note を20本出す");
    for (const tool of ["cancel_schedule", "pause_schedule"]) {
      const refused = (await service.useTool(token, {
        tool,
        args: { id: owners.id },
      })) as { reason?: string };
      assert.match(refused.reason ?? "", /社長が作った予定/u, tool);
    }
    await assert.rejects(
      service.createSchedule({ employeeId: nao.id, text: "x", repeat: "?" }),
      /読めませんでした/u,
    );
    bridge.release();
    await asked.done;
  } finally {
    bridge.release();
    await rm(dir, { recursive: true, force: true });
  }
});

test("the owner sets posting as one level per employee; the brief says it, and the company hears (ADR 0130)", async () => {
  const { bridge, dir, store, service } = await heldCompany({
    timeZone: "Asia/Tokyo",
  });
  try {
    const nao = await service.hire({ ...hireSora, name: "ナオ" });
    const first = await service.talk(nao.id, { text: "やあ" });
    bridge.release();
    await first.done;
    const brief = () =>
      readFile(join(store.roomOf(nao.id), "CLAUDE.md"), "utf8");
    assert.match(await brief(), /# あなたの権限と予定/u);
    assert.match(await brief(), /外への発信: 禁止です/u);

    await assert.rejects(
      service.setPermission(
        {
          employeeId: nao.id,
          permission: "posting",
          value: { destinations: [{ destination: "note/nicchi", perDay: 20 }] },
        },
        "PC",
      ),
      /「禁止」「承認が必要」「確認なしで発信できる」/u,
    );
    await assert.rejects(
      service.setPermission(
        { employeeId: nao.id, permission: "posting", value: "all" },
        "PC",
      ),
      /「禁止」「承認が必要」「確認なしで発信できる」/u,
    );
    const view = await service.setPermission(
      { employeeId: nao.id, permission: "posting", value: "ask" },
      "PC",
    );
    const row = view.employees.find((one) => one.id === nao.id);
    assert.equal(row?.postingLevel, "ask");
    assert.equal(row?.postingSetFrom, "PC");
    assert.ok(row?.postingSetAt);
    // The panel's four choices, from the same stores the office uses.
    assert.deepEqual(
      row?.models.map((one) => one.model),
      [""],
    );
    assert.deepEqual(row?.efforts, ["low", "medium", "high", "xhigh", "max"]);
    assert.deepEqual(
      view.definitions.map((one) => one.id),
      ["access", "posting", "artifact"],
    );
    // Nothing of the old per-destination UI is sent any more.
    assert.ok(!("destinations" in view));
    assert.ok(!("today" in view));
    assert.match(
      (await store.companyLog()).at(-1)?.text ?? "",
      /ナオ の権限を変えました: 外への発信を「承認が必要」にしました。PC から/u,
    );
    await service.setPermission(
      { employeeId: nao.id, permission: "access", value: "trusted" },
      "PC",
    );
    assert.equal((await store.access())[nao.id], "trusted");
    await assert.rejects(
      service.setPermission(
        { employeeId: nao.id, permission: "money", value: 1 },
        "PC",
      ),
      /その権限はありません/u,
    );

    const next = await service.talk(nao.id, { text: "今日も頼む" });
    bridge.release();
    await next.done;
    const text = await brief();
    assert.match(text, /外への発信: 社長の承認が必要です/u);
    assert.match(text, /作業中の確認: 任せる/u);

    await service.setPermission(
      { employeeId: nao.id, permission: "posting", value: "free" },
      "PC",
    );
    assert.equal((await store.postingLevels())[nao.id]?.level, "free");
    await service.setPermission(
      { employeeId: nao.id, permission: "posting", value: null },
      "PC",
    );
    assert.deepEqual(await store.postingLevels(), {});
    const after = await service.permissionsView();
    assert.equal(
      after.employees.find((one) => one.id === nao.id)?.postingLevel,
      "forbidden",
    );
    const back = await service.talk(nao.id, { text: "もう一度" });
    bridge.release();
    await back.done;
    assert.match(await brief(), /外への発信: 禁止です/u);
  } finally {
    bridge.release();
    await rm(dir, { recursive: true, force: true });
  }
});

test("an old posting.json becomes 承認が必要 once, and is never read again (ADR 0130)", async () => {
  const { dir, store, service } = await heldCompany();
  try {
    const nao = await service.hire({ ...hireSora, name: "ナオ" });
    await writeFile(
      join(store.root, "posting.json"),
      JSON.stringify({
        grants: {
          [nao.id]: {
            destinations: [{ destination: "note/nicchi", perDay: 20 }],
            words: "にっちの note は任せる",
            setAt: "2026-11-05T01:00:00.000Z",
            setFrom: "PC",
          },
        },
      }),
      "utf8",
    );
    const view = await service.permissionsView();
    const row = view.employees.find((one) => one.id === nao.id);
    assert.equal(row?.postingLevel, "ask");
    assert.equal(row?.postingSetAt, "2026-11-05T01:00:00.000Z");
    const migrated = JSON.parse(
      await readFile(join(store.root, "posting-levels.json"), "utf8"),
    ) as { levels: Record<string, { level: string }> };
    assert.equal(migrated.levels[nao.id]?.level, "ask");
    // The owner narrows it to 禁止: the old grant does not come back.
    await service.setPermission(
      { employeeId: nao.id, permission: "posting", value: "forbidden" },
      "PC",
    );
    await rm(join(store.root, "posting.json"));
    const after = await service.permissionsView();
    assert.equal(
      after.employees.find((one) => one.id === nao.id)?.postingLevel,
      "forbidden",
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a path from a reply is shown in Explorer: a folder opened, a file selected, never run", async () => {
  const shown: string[] = [];
  const { dir, service } = await heldCompany({
    showInExplorer: (target, isFile) =>
      void shown.push(`${isFile ? "file" : "folder"}:${target}`),
  });
  try {
    await service.showPath({ path: `${dir}\\` });
    const { writeFile } = await import("node:fs/promises");
    await writeFile(join(dir, "a.txt"), "x");
    await service.showPath({ path: join(dir, "a.txt") });
    assert.deepEqual(shown, [`folder:${dir}`, `file:${join(dir, "a.txt")}`]);
    await assert.rejects(
      service.showPath({ path: "relative\\x" }),
      /開けません/u,
    );
    await assert.rejects(
      service.showPath({ path: join(dir, "nope") }),
      /見つかりません/u,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// ------------------------------------------- where new projects go (ADR 0086)

test("the owner sets where new projects are made, and new projects go there", async () => {
  const { bridge, dir, service } = await heldCompany({
    initRepository: async () => true,
  });
  try {
    const { mkdir } = await import("node:fs/promises");
    const repos = join(dir, "repos");
    await mkdir(repos);
    assert.equal((await service.view()).projectsRoot, undefined);
    await assert.rejects(service.setProjectsRoot({ folder: "repos" }), /C:/u);
    await assert.rejects(
      service.setProjectsRoot({ folder: join(dir, "nope") }),
      /ありません/u,
    );
    await service.setProjectsRoot({ folder: `"${repos}\\"` });
    const view = await service.view();
    assert.equal(view.projectsRoot, repos);
    assert.equal(view.projectsRootSet, true);

    const nao = await service.hire({ ...hireSora, name: "ナオ" });
    const asked = await service.talk(nao.id, {
      text: "新しいプロジェクトを作って",
    });
    const made = (await service.useTool(tokenOf(bridge.started[0]), {
      tool: "create_project",
      args: { name: "manga" },
    })) as { project?: { folder: string } };
    assert.equal(made.project?.folder, join(repos, "manga"));
    bridge.release();
    await asked.done;

    // Cleared: back to where the projects are.
    await service.setProjectsRoot({ folder: "" });
    const after = await service.view();
    assert.equal(after.projectsRoot, repos);
    assert.equal(after.projectsRootSet, false);
  } finally {
    bridge.release();
    await rm(dir, { recursive: true, force: true });
  }
});

test("an older notebook still open in Mind Atlas is told of, asks nobody to choose, and stops nobody (ADR 0094)", async () => {
  const bridge = new AtlasBridge();
  bridge.events = [
    { kind: "message_completed", text: "はい。" },
    { kind: "lifecycle", status: "completed" },
  ];
  bridge.final = { status: "completed", text: "はい。" };
  const { service, cleanup } = await company(bridge);
  try {
    const sora = await service.hire(hireSora);
    bridge.status = {
      ...bridge.status,
      conflict: {
        at: "2026-10-18T02:00:00.000Z",
        latestAt: "2026-10-18T01:00:00.000Z",
      },
    };
    (service as unknown as { health: unknown }).health = null;
    const health = (await service.view()).health;
    assert.equal(health?.atlas, "stale");
    assert.match(health?.detail ?? "", /再読み込み/u);
    assert.doesNotMatch(
      health?.detail ?? "",
      /最新を読み込む|このブラウザのもの/u,
    );
    const { done } = await service.talk(sora.id, { text: "やあ" });
    await done;
  } finally {
    await cleanup();
  }
});

test("a seat is kept where the owner moved it (ADR 0088)", async () => {
  const { service, cleanup } = await company(new ScriptedBridge());
  try {
    const sora = await service.hire(hireSora);
    await service.moveFurniture({ key: `seat:${sora.id}`, x: 4, y: 12 });
    assert.deepEqual((await service.view()).layout?.[`seat:${sora.id}`], {
      x: 4,
      y: 12,
    });
    await assert.rejects(
      service.moveFurniture({ key: "seat:not-an-id", x: 4, y: 12 }),
      /動かせません/u,
    );
  } finally {
    await cleanup();
  }
});

test("the seat of somebody who is gone is not kept, nor shown, nor in the room's way (CO-163, ADR 0174)", async () => {
  const { service, store, cleanup } = await company(new ScriptedBridge());
  try {
    const sora = await service.hire(hireSora);
    const kei = await service.hire({ ...hireSora, name: "ケイ" });
    await service.setRoomSize({ extra: 1 });
    await service.moveFurniture({ key: `seat:${sora.id}`, x: 4, y: 12 });
    await service.moveFurniture({ key: `seat:${kei.id}`, x: 4, y: 30 });
    // A seat left in the name of somebody who is no longer here, as a layout
    // saved before this change may hold.
    const ghost = "seat:00000000-0000-4000-8000-000000000000";
    await store.saveLayout({
      ...(await store.layout()),
      [ghost]: { x: 6, y: 32 },
      toolbox: { x: 2, y: 9 },
    });
    assert.deepEqual((await service.view()).layout, {
      [`seat:${sora.id}`]: { x: 4, y: 12 },
      [`seat:${kei.id}`]: { x: 4, y: 30 },
      toolbox: { x: 2, y: 9 },
    });
    await service.dismiss(kei.id, { confirm: true });
    // Letting somebody go takes their seat from the layout too.
    assert.equal((await store.layout())[`seat:${kei.id}`], undefined);
    assert.deepEqual((await service.view()).layout, {
      [`seat:${sora.id}`]: { x: 4, y: 12 },
      toolbox: { x: 2, y: 9 },
    });
    // Nobody here sits in the added rows: the room may be shorter, the
    // ghost's seat there notwithstanding.
    assert.deepEqual(await service.setRoomSize({ extra: 0 }), {
      roomExtra: 0,
    });
  } finally {
    await cleanup();
  }
});

test("the child's room refuses every setting, and says so on its view", async () => {
  const { service, store, profile, cleanup } = await childCompany(
    new ScriptedBridge(),
  );
  try {
    const view = await service.view();
    assert.equal(view.child, true);
    assert.equal(view.usage, undefined);
    assert.deepEqual(
      view.employees.map((one) => [one.name, one.agency, one.model]),
      [["ロビー", "deepseek-api", "deepseek-flash"]],
    );
    assert.deepEqual(await service.atlasHealth(), {
      atlas: "unknown",
      detail: "",
    });

    for (const refuse of [
      () => service.hire(hireSora),
      () => service.setRole(profile.id, { title: "秘書", mission: "" }),
      () => service.setSecretary({ employeeId: profile.id }),
      () => service.setModel(profile.id, { model: "" }),
      () => service.setAccess(profile.id, { level: "careful" }),
      () => service.rename(profile.id, { name: "ほか" }),
      () => service.setLeave(profile.id, { onLeave: true }),
      () => service.dismiss(profile.id, { why: "test" }),
      () => service.addProject({ text: "ほか\nC:\\" }),
      () => service.retrospect(),
      () => service.acceptAtlas(),
      () => service.requestsView(),
    ]) {
      await assert.rejects(
        refuse,
        (error: unknown) =>
          error instanceof ServiceRefusal && error.status === 403,
      );
    }

    // The colleague tools refuse the same things if a run asks by name.
    await assert.rejects(
      service.useTool("made-up-token", { tool: "add_project" }),
      ServiceRefusal,
    );

    // Nothing was changed on the way out.
    const after = await store.employees();
    assert.deepEqual(
      after.map((one) => [one.id, one.name, one.model]),
      [[profile.id, "ロビー", "deepseek-flash"]],
    );
    assert.equal((await store.organization()).secretary, undefined);
    assert.deepEqual(await store.projects(), []);
  } finally {
    await cleanup();
  }
});

test("a child's conversation is one person's, on DeepSeek's API, in the Roblox room", async () => {
  const bridge = new ScriptedBridge();
  bridge.events = [{ kind: "message_delta", delta: "ゲームを作ろう。" }];
  bridge.final = { text: "ゲームを作ろう。" };
  const { dir, service, store, profile, cleanup } = await childCompany(bridge);
  try {
    const { done } = await service.talk(profile.id, {
      text: "ゲームを作りたい",
    });
    await done;

    // A conversation stays read-only, as everywhere in OpenCEO; the trusted
    // access shows in work, below.
    const request = bridge.started[0];
    assert.ok(request);
    assert.equal(request.provider, "claude");
    assert.equal(request.claudeSettings["authMode"], "api");
    assert.equal(request.claudeSettings["permissionMode"], "default");
    assert.equal(request.claudeSettings["model"], "deepseek-flash");
    assert.equal(
      request.claudeSettings["baseUrl"],
      "https://api.deepseek.com/anthropic",
    );
    assert.equal(request.workspace, store.roomOf(profile.id));

    // What the employee reads in its room is the child's brief: Roblox, and
    // no company, colleagues or Mind Atlas at all.
    const brief = await readFile(
      join(store.roomOf(profile.id), "CLAUDE.md"),
      "utf8",
    );
    assert.match(brief, /Roblox/u);
    assert.match(brief, /deepseek-flash/u);
    assert.match(brief, /子ども/u);
    for (const absent of ["Mind Atlas", "同僚", "秘書"]) {
      assert.equal(brief.includes(absent), false, absent);
    }
    assert.match(brief, /この部屋ではできない/u);

    // Work is trusted, and only inside the room's one Roblox folder.
    const folder = join(dir, "Roblox");
    await mkdir(folder, { recursive: true });
    const project = await store.addProject({
      name: "Roblox",
      folder,
      atlasCard: "Roblox",
    });
    const working = await service.work(profile.id, {
      projectId: project.id,
      text: "タワーを作って",
    });
    await working.done;

    const inWork = bridge.started[1];
    assert.ok(inWork);
    assert.equal(inWork.claudeSettings["permissionMode"], "bypassPermissions");
    assert.equal(inWork.workspace, folder);
    const instructions = inWork.instructions ?? "";
    assert.match(instructions, /この部屋の持ち主/u);
    assert.equal(instructions.includes(folder), true);
    assert.equal(instructions.includes("Mind Atlas"), false);
  } finally {
    await cleanup();
  }
});

// ------------------------------------------- attached images (CO-067)

const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0,
]);

test("an attached image is kept in the employee's room and its path is in their words and history", async () => {
  const bridge = new ScriptedBridge();
  bridge.final = { text: "見ました。" };
  const { service, store, cleanup } = await company(bridge);
  try {
    const sora = await service.hire(hireSora);
    const { image } = await service.addImage(sora.id, "image/png", PNG_BYTES);
    assert.match(image, /^[0-9a-f-]{36}\.png$/u);
    const path = await store.imageOf(sora.id, image);
    assert.equal(path, join(store.roomOf(sora.id), "images", image));
    assert.deepEqual(new Uint8Array(await readFile(path ?? "")), PNG_BYTES);

    const { done } = await service.talk(sora.id, {
      text: "これを見て",
      images: [image],
    });
    await done;
    const said = `これを見て\n\n（画像を添付しました: ${path}）`;
    assert.equal(wordsOf(bridge.started[0]?.prompt), `社長: ${said}`);
    const memory = await store.memory(sora.id);
    assert.deepEqual(
      memory.slice(-2).map((one) => [one.kind, one.text]),
      [
        ["owner", said],
        ["self", "見ました。"],
      ],
    );

    // An image alone is said as one; it is not the owner's words.
    await (
      await service.talk(sora.id, { text: "", images: [image] })
    ).done;
    assert.match(
      bridge.started[1]?.prompt ?? "",
      /^社長: （画像だけを送りました）\n/u,
    );
  } finally {
    await cleanup();
  }
});

test("an image that is too large, not an image, or not this employee's is refused with a reason", async () => {
  const { service, cleanup } = await company(new ScriptedBridge());
  try {
    const sora = await service.hire(hireSora);
    const mina = await service.hire({ ...hireSora, name: "ミナ" });
    await assert.rejects(
      service.addImage(
        sora.id,
        "image/png",
        new Uint8Array(8 * 1024 * 1024 + 1),
      ),
      (error: unknown) =>
        error instanceof ServiceRefusal && error.status === 413,
    );
    // An SVG, or bytes that are not what they say, are not images here.
    await assert.rejects(
      service.addImage(
        sora.id,
        "image/png",
        new TextEncoder().encode("<svg/>"),
      ),
      (error: unknown) =>
        error instanceof ServiceRefusal &&
        error.status === 415 &&
        /PNG・JPEG・GIF・WebP/u.test(error.message),
    );
    await assert.rejects(
      service.addImage(sora.id, "image/jpeg", PNG_BYTES),
      /PNG・JPEG・GIF・WebP/u,
    );
    const { image } = await service.addImage(sora.id, "image/png", PNG_BYTES);
    // Kept for ソラ only; a made-up or outside name finds nothing.
    for (const images of [
      [image.replace(/^./u, image.startsWith("a") ? "b" : "a")],
      ["../../profile.json"],
      [image, image, image, image, image],
    ]) {
      await assert.rejects(
        service.talk(sora.id, { text: "見て", images }),
        ServiceRefusal,
      );
    }
    await assert.rejects(
      service.talk(mina.id, { text: "見て", images: [image] }),
      /添付した画像が見つかりません/u,
    );
  } finally {
    await cleanup();
  }
});

test("the child's room takes no images", async () => {
  const { service, profile, cleanup } = await childCompany(
    new ScriptedBridge(),
  );
  try {
    await assert.rejects(
      service.addImage(profile.id, "image/png", PNG_BYTES),
      (error: unknown) =>
        error instanceof ServiceRefusal && error.status === 403,
    );
  } finally {
    await cleanup();
  }
});

// --------------------------------------------- calling the owner (ADR 0102)

test("a turn that drove Chrome is kept as working the PC, and its reply is an urgent call", async () => {
  const bridge = new ScriptedBridge();
  bridge.events = [
    {
      kind: "tool_started",
      tool: "mcp__claude-in-chrome__navigate",
    },
  ];
  bridge.final = { text: "ログインの確認が出ました。どうしますか？" };
  const { service, store, cleanup } = await company(bridge);
  try {
    const sora = await service.hire(hireSora);
    const { turn, done } = await service.talk(sora.id, {
      text: "サイトを開いて",
    });
    await done;
    assert.equal((await store.turn(turn.id))?.computerUse, true);
    const calls = await service.attentionCalls();
    assert.deepEqual(
      calls.map((one) => `${one.kind}:${String(one.urgent)}`),
      ["reply:true"],
    );
  } finally {
    await cleanup();
  }
});

test("the owner turns the phone's pushes on with a random topic, renews and stops them", async () => {
  const { service, store, cleanup } = await company(new ScriptedBridge());
  try {
    assert.deepEqual(await service.attentionSettings(), {
      pc: true,
      ntfy: null,
    });
    const on = await service.setAttention({ phone: "on" });
    assert.equal(on.ntfy?.server, "https://ntfy.sh");
    assert.match(on.ntfy?.topic ?? "", /^openceo-[A-Za-z0-9_-]{32}$/u);
    // On again keeps the topic the phone subscribed to; renew changes it.
    assert.equal(
      (await service.setAttention({ phone: "on" })).ntfy?.topic,
      on.ntfy?.topic,
    );
    const renewed = await service.setAttention({ phone: "renew" });
    assert.notEqual(renewed.ntfy?.topic, on.ntfy?.topic);
    assert.deepEqual(await store.attentionSettings(), renewed);
    // The office's view says it is on, never the topic.
    const view = await service.view();
    assert.deepEqual(view.attention, {
      pc: process.platform === "win32",
      phone: true,
    });
    assert.doesNotMatch(JSON.stringify(view), /openceo-[A-Za-z0-9_-]{32}/u);

    assert.equal((await service.setAttention({ pc: false })).pc, false);
    assert.equal((await service.setAttention({ phone: "off" })).ntfy, null);
    await assert.rejects(
      service.setAttention({ phone: "on", server: "http://ntfy.sh" }),
      /https/u,
    );
    await assert.rejects(service.setAttention({ pc: "yes" }), ServiceRefusal);
    await assert.rejects(
      service.setAttention({ phone: "maybe" }),
      ServiceRefusal,
    );
  } finally {
    await cleanup();
  }
});

test("the child's room calls nobody and has no notification settings", async () => {
  const { service, cleanup } = await childCompany(new ScriptedBridge());
  try {
    assert.deepEqual(await service.attentionCalls(), []);
    await assert.rejects(service.setAttention({ phone: "on" }), /この部屋/u);
  } finally {
    await cleanup();
  }
});

// ----------------------------------------- desks for everybody (ADR 0103)

test("fifty employed at once is the most; one let go makes room again", async () => {
  const { service, store, cleanup } = await company(new ScriptedBridge());
  try {
    for (let index = 0; index < 50; index += 1) {
      await store.hire({
        name: `社員${String(index)}`,
        look: "look-a",
        agency: "anthropic-plan",
        tool: "claude-code",
        model: "",
        effort: "",
      });
    }
    await assert.rejects(
      service.hire({ ...hireSora, name: "五十一" }),
      (error: unknown) =>
        error instanceof ServiceRefusal &&
        error.status === 409 &&
        /50 人まで/u.test(error.message),
    );
    const someone = (await store.employees())[0]!;
    await service.dismiss(someone.id, { confirm: true });
    assert.equal(
      (await service.hire({ ...hireSora, name: "五十一" })).name,
      "五十一",
    );
  } finally {
    await cleanup();
  }
});

// ------------------------------------------- a longer room (ADR 0149)

test("the owner makes the room longer: it is kept, fifty more may be hired, and furniture may stand in the new rows (ADR 0149)", async () => {
  const { service, store, cleanup } = await company(new ScriptedBridge());
  try {
    assert.equal((await service.view()).roomExtra, undefined);
    await assert.rejects(
      service.moveFurniture({ key: "shelf-docs", x: 6, y: 30 }),
      /動かせません/u,
    );
    assert.deepEqual(await service.setRoomSize({ extra: 1 }), {
      roomExtra: 1,
    });
    assert.equal((await service.view()).roomExtra, 1);
    assert.equal((await store.settings()).roomExtra, 1);
    await service.moveFurniture({ key: "shelf-docs", x: 6, y: 38 });
    assert.deepEqual((await service.view()).layout, {
      "shelf-docs": { x: 6, y: 38 },
    });
    await assert.rejects(
      service.moveFurniture({ key: "shelf-docs", x: 6, y: 39 }),
      /動かせません/u,
    );
    for (const wrong of [-1, 10, 1.5, "2", null]) {
      await assert.rejects(
        service.setRoomSize({ extra: wrong }),
        /1 から 10 部屋ぶんまで/u,
      );
    }
    for (let index = 0; index < 50; index += 1) {
      await store.hire({
        name: `社員${String(index)}`,
        look: "look-a",
        agency: "anthropic-plan",
        tool: "claude-code",
        model: "",
        effort: "",
      });
    }
    assert.equal(
      (await service.hire({ ...hireSora, name: "五十一" })).name,
      "五十一",
    );
  } finally {
    await cleanup();
  }
});

test("the room is made shorter only with nothing in the rows that go (ADR 0149)", async () => {
  const { service, store, cleanup } = await company(new ScriptedBridge());
  try {
    await service.setRoomSize({ extra: 2 });
    await service.moveFurniture({ key: "bed#2", x: 3, y: 45 });
    await assert.rejects(
      service.setRoomSize({ extra: 1 }),
      (error: unknown) =>
        error instanceof ServiceRefusal &&
        error.status === 409 &&
        /机をそのエリアからなくしてください/u.test(error.message),
    );
    await service.moveFurniture({ key: "bed#2", x: 3, y: 30 });
    assert.deepEqual(await service.setRoomSize({ extra: 1 }), {
      roomExtra: 1,
    });
    await service.moveFurniture({ key: "bed#2", x: null, y: null });
    for (let index = 0; index < 51; index += 1) {
      await store.hire({
        name: `社員${String(index)}`,
        look: "look-a",
        agency: "anthropic-plan",
        tool: "claude-code",
        model: "",
        effort: "",
      });
    }
    // Fifty-one employees do not fit one room's fifty desks.
    await assert.rejects(
      service.setRoomSize({ extra: 0 }),
      /机をそのエリアからなくしてください/u,
    );
    const someone = (await store.employees())[0]!;
    await service.dismiss(someone.id, { confirm: true });
    assert.deepEqual(await service.setRoomSize({ extra: 0 }), {
      roomExtra: 0,
    });
    assert.equal((await store.settings()).roomExtra, undefined);
    assert.equal((await service.view()).roomExtra, undefined);
  } finally {
    await cleanup();
  }
});

// ------------------------- reports, hand-overs and what is open (ADR 0104)

/** A company whose runs wait until released, with the colleague tools. */
async function handingCompany() {
  const bridge = new HeldBridge();
  bridge.final = { status: "completed", text: "足しました。" };
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  const folder = await mkdtemp(join(tmpdir(), "openceo-repo-"));
  const store = new CompanyStore(dir);
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
    colleagueServer: {
      command: "node",
      args: ["colleague-mcp.js"],
      origin: "http://127.0.0.1:3000",
    },
  });
  /** Waits, holding every run, until `done` says so, or gives up. */
  const holding = async (done: () => Promise<boolean>): Promise<void> => {
    for (let tries = 0; tries < 2000; tries += 1) {
      if (await done()) return;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.fail("never happened");
  };
  /** Releases runs until `done` says so, or gives up. */
  const until = async (done: () => Promise<boolean>): Promise<void> => {
    for (let tries = 0; tries < 2000; tries += 1) {
      if (await done()) return;
      bridge.release();
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.fail("never happened");
  };
  return {
    bridge,
    store,
    service,
    folder,
    until,
    holding,
    cleanup: async () => {
      bridge.release();
      await service.idle().catch(() => undefined);
      await rm(dir, { recursive: true, force: true });
      await rm(folder, { recursive: true, force: true });
    },
  };
}

const minuteAt = (minute: number) =>
  new Date(Date.UTC(2026, 9, 30, 0, minute)).toISOString();

test("a colleague's talk after an unread report does not hide it; reading it does", async () => {
  const { service, store, cleanup } = await company(new ScriptedBridge());
  try {
    const nao = await service.hire({ ...hireSora, name: "ナオ" });
    const tsumugi = await service.hire({ ...hireSora, name: "ツムギ" });
    const base = {
      employeeId: nao.id,
      status: "completed" as const,
      error: "",
      runId: null,
    };
    await store.saveTurn({
      ...base,
      id: "t-report",
      said: "公開して",
      reply: "まだ公開できていません（0本）。再起動してください。",
      startedAt: minuteAt(0),
      finishedAt: minuteAt(1),
    });
    for (const minute of [2, 3]) {
      await store.saveTurn({
        ...base,
        id: `t-colleague-${String(minute)}`,
        said: "どうする？",
        reply: "私が出すので待っていて",
        startedAt: minuteAt(minute),
        finishedAt: minuteAt(minute),
        from: tsumugi.id,
      });
    }
    const view = (await service.view()).employees.find(
      (one) => one.id === nao.id,
    );
    assert.equal(view?.lastTurn?.id, "t-colleague-3");
    assert.equal(view?.ownerTurn?.id, "t-report");
    assert.equal(view?.ownerTurnSeen, undefined);
    assert.ok(
      (await service.attentionCalls()).some(
        (one) => one.key === `reply:${nao.id}:t-report`,
      ),
    );
    // Read on any device: no more a call, still there to read again.
    await store.saveSeenTurns(["t-report"]);
    const read = (await service.view()).employees.find(
      (one) => one.id === nao.id,
    );
    assert.equal(read?.ownerTurnSeen, true);
    assert.equal(read?.ownerTurn?.reply.includes("再起動"), true);
    assert.equal(
      (await service.attentionCalls()).some((one) => one.kind === "reply"),
      false,
    );
  } finally {
    await cleanup();
  }
});

test("what is open after a talk is shown: bookings, questions kept, colleagues at work, and what they wait for", async () => {
  const { service, store, cleanup } = await company(new ScriptedBridge());
  try {
    const nao = await service.hire({ ...hireSora, name: "ナオ" });
    const tsumugi = await service.hire({ ...hireSora, name: "ツムギ" });
    await store.saveSchedules([
      {
        id: "s1",
        employeeId: nao.id,
        at: minuteAt(60),
        text: "再起動の確認",
        by: nao.id,
        createdAt: minuteAt(0),
      },
    ]);
    await store.saveQueue([
      {
        id: "q1",
        to: tsumugi.id,
        from: nao.id,
        text: "記事はどう？",
        at: minuteAt(0),
      },
    ]);
    await store.saveTurn({
      id: "t-tsumugi",
      employeeId: tsumugi.id,
      status: "running",
      said: "マンホール記事を公開する",
      reply: "",
      error: "",
      startedAt: minuteAt(1),
      finishedAt: null,
      runId: null,
      reportTo: nao.id,
    });
    const token = await store.toolToken(nao.id);
    // The tool's answer says the owner gets only the last reply (CO-113): on
    // 2026-11-09 a question went unanswered behind a line about the note.
    assert.deepEqual(
      await service.useTool(token, {
        tool: "note_my_wait",
        args: {
          what: "OpenCEO の再起動",
          owner_action: true,
          next_check: minuteAt(60),
        },
      }),
      { noted: true, reminder: LAST_REPLY_REMINDER },
    );
    assert.match(LAST_REPLY_REMINDER, /答えを全部、この後の最後の返事に/u);
    const pending = (await service.view()).employees.find(
      (one) => one.id === nao.id,
    )?.pending;
    assert.deepEqual(
      pending?.map((one) => one.kind),
      ["colleague", "asked", "schedule", "waiting"],
    );
    assert.deepEqual(pending?.[0], {
      kind: "colleague",
      who: "ツムギ",
      what: "マンホール記事を公開する",
    });
    assert.deepEqual(pending?.[3], {
      kind: "waiting",
      what: "OpenCEO の再起動",
      ownerAction: true,
      nextCheck: minuteAt(60),
      at: (pending?.[3] as { at: string }).at,
    });
    // The owner must act: the owner is called, and it survives a restart.
    assert.ok(
      (await service.attentionCalls()).some((one) => one.kind === "needed"),
    );
    assert.equal((await store.waitNotes())[nao.id]?.ownerAction, true);
    assert.deepEqual(
      await service.useTool(token, { tool: "clear_my_wait", args: {} }),
      { cleared: true, reminder: LAST_REPLY_REMINDER },
    );
    assert.equal(
      (await service.attentionCalls()).some((one) => one.kind === "needed"),
      false,
    );
    // Written again, then a later talk of ナオ's ends without it: the wait
    // stays, shown as possibly out of date, and calls nobody (CO-108).
    await service.useTool(token, {
      tool: "note_my_wait",
      args: { what: "社長の再起動", owner_action: true },
    });
    // A wait written after sorting began is first the secretary's; nobody
    // can sort here, so the rule passes it to the owner (ADR 0171).
    await service.runRoutines();
    const noted = (await store.waitNotes())[nao.id]!.at;
    assert.ok(
      (await service.attentionCalls()).some((one) => one.kind === "needed"),
    );
    await store.saveTurn({
      id: "t-nao-later",
      employeeId: nao.id,
      status: "completed",
      said: "状況は？",
      reply: "進めています。",
      error: "",
      startedAt: new Date(Date.parse(noted) + 1000).toISOString(),
      finishedAt: new Date(Date.parse(noted) + 2000).toISOString(),
      runId: null,
    });
    const later = (await service.view()).employees
      .find((one) => one.id === nao.id)
      ?.pending?.find((one) => one.kind === "waiting");
    assert.equal(later?.kind === "waiting" ? later.stale : null, "later");
    assert.equal(
      (await service.attentionCalls()).some((one) => one.kind === "needed"),
      false,
    );
    assert.equal((await store.waitNotes())[nao.id]?.what, "社長の再起動");
    await service.useTool(token, { tool: "clear_my_wait", args: {} });
    // ツムギ is told about the queued words waiting for her.
    assert.deepEqual(
      (await service.view()).employees.find((one) => one.id === tsumugi.id)
        ?.pending,
      [{ kind: "queued", count: 1 }],
    );
  } finally {
    await cleanup();
  }
});

test("a wait note last written over a month ago is removed and recorded; newer, rewritten and others' stay (ADR 0128)", async () => {
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  const store = new CompanyStore(dir);
  const start = Date.parse("2026-11-08T00:00:00.000Z");
  let clock = new Date(start);
  /** Moves the clock to `ms` after the start. */
  const after = (ms: number): void => {
    clock = new Date(start + ms);
  };
  const service = new CompanyService({
    store,
    bridge: new ScriptedBridge(),
    constitution: "# OpenCEO 憲法\n第1条 テスト用。\n",
    settleMs: 1,
    now: () => clock,
  });
  const days = (n: number) => n * 24 * 60 * 60 * 1000;
  const waiting = async (id: string) =>
    (await service.view()).employees
      .find((one) => one.id === id)
      ?.pending?.find((one) => one.kind === "waiting");
  try {
    const nao = await service.hire({ ...hireSora, name: "ナオ" });
    const shin = await service.hire({ ...hireSora, name: "シン" });
    const riku = await service.hire({ ...hireSora, name: "リク" });
    const naoToken = await store.toolToken(nao.id);
    const shinToken = await store.toolToken(shin.id);
    const rikuToken = await store.toolToken(riku.id);
    for (const token of [naoToken, shinToken, rikuToken])
      await service.useTool(token, {
        tool: "note_my_wait",
        args: { what: "社長の再起動", owner_action: true },
      });
    // シン writes again ten days later: the month counts from then.
    after(days(10));
    await service.useTool(shinToken, {
      tool: "note_my_wait",
      args: { what: "シンの結果", owner_action: false },
    });
    // リク's is written again 20 days in, so it is 10 days old at the end.
    after(days(20));
    await service.useTool(rikuToken, {
      tool: "note_my_wait",
      args: { what: "リクの確認", owner_action: false },
    });
    // Exactly 30 days: kept, shown as before.
    after(days(30));
    assert.ok(await waiting(nao.id));
    assert.equal(Object.keys(await store.waitNotes()).length, 3);
    // A moment over 30 days: ナオ's is gone from the desk and the file.
    after(days(30) + 1);
    assert.equal(await waiting(nao.id), undefined);
    assert.equal(
      (await service.attentionCalls()).some((one) => one.kind === "needed"),
      false,
    );
    assert.deepEqual(
      Object.keys(await store.waitNotes()).sort(),
      [riku.id, shin.id].sort(),
    );
    assert.equal((await waiting(shin.id))?.kind, "waiting");
    // What was removed can be read back: whose, what, written and removed.
    const log = (
      await readFile(join(store.root, "waits-removed.jsonl"), "utf8")
    )
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    assert.deepEqual(log, [
      {
        employeeId: nao.id,
        name: "ナオ",
        what: "社長の再起動",
        ownerAction: true,
        nextCheck: "",
        at: new Date(start).toISOString(),
        removedAt: new Date(start + days(30) + 1).toISOString(),
      },
    ]);
    // Read again, nothing more is removed or recorded twice.
    await service.view();
    await service.requestsView();
    assert.equal(
      (await readFile(join(store.root, "waits-removed.jsonl"), "utf8"))
        .trim()
        .split("\n").length,
      1,
    );
    // シン's, rewritten on day 10, goes after day 40; リク's stays.
    after(days(40) + 1);
    await service.view();
    assert.deepEqual(Object.keys(await store.waitNotes()), [riku.id]);
    // Clearing a note already removed says there was none.
    assert.deepEqual(
      await service.useTool(naoToken, { tool: "clear_my_wait", args: {} }),
      { cleared: false, reminder: LAST_REPLY_REMINDER },
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("work given to oneself after a colleague's question tells that colleague how it ended", async () => {
  const { bridge, store, service, folder, until, holding, cleanup } =
    await handingCompany();
  try {
    const nao = await service.hire({ ...hireSora, name: "ナオ" });
    const tsumugi = await service.hire({ ...hireSora, name: "ツムギ" });
    await store.addProject({ name: "r10", folder, atlasCard: "R10" });
    // ナオ asks ツムギ; in that talk ツムギ gives herself the work.
    const asked = service.askColleague(await store.toolToken(nao.id), {
      name: "ツムギ",
      message: "マンホール記事を出せる？",
    });
    // Held, not released: the talk must still be going when she assigns.
    await holding(async () => bridge.started.length === 1);
    const assigned = (await service.useTool(tokenOf(bridge.started[0]), {
      tool: "assign_work",
      args: {
        name: "ツムギ",
        project: "r10",
        request: "マンホール記事を公開する",
      },
    })) as { answered: boolean };
    assert.equal(assigned.answered, true);
    await until(
      async () => (await store.latestTurn(tsumugi.id))?.projectId !== undefined,
    );
    const work = await store.latestTurn(tsumugi.id);
    assert.equal(work?.reportTo, nao.id);
    assert.equal(work?.from, undefined, "its report still goes to the owner");
    // When it ends, ナオ hears how, and reports to the owner.
    await until(async () => {
      const told = await store.latestTurn(nao.id);
      return told?.noticeId !== undefined && told.status === "completed";
    });
    const told = await store.latestTurn(nao.id);
    assert.match(
      told?.said ?? "",
      /ツムギに回した「r10」の仕事が終わりました/u,
    );
    assert.equal(told?.system, true);
    await asked;
  } finally {
    await cleanup();
  }
});

test("a question kept while a colleague was busy comes back to whoever asked", async () => {
  const { bridge, store, service, until, holding, cleanup } =
    await handingCompany();
  try {
    const nao = await service.hire({ ...hireSora, name: "ナオ" });
    const tsumugi = await service.hire({ ...hireSora, name: "ツムギ" });
    // ツムギ is busy with the owner; ナオ's question is kept for her.
    const busy = await service.talk(tsumugi.id, { text: "今日の記事を書いて" });
    // Held: ツムギ must still be busy when ナオ asks.
    await holding(async () => bridge.started.length === 1);
    const kept = await service.askColleague(await store.toolToken(nao.id), {
      name: "ツムギ",
      message: "公開はどうなった？",
    });
    void kept;
    assert.deepEqual(
      (await service.view()).employees.find((one) => one.id === nao.id)
        ?.pending,
      [{ kind: "asked", who: "ツムギ", what: "公開はどうなった？" }],
    );
    await until(async () => {
      const told = await store.latestTurn(nao.id);
      return told?.noticeId !== undefined && told.status === "completed";
    });
    const answered = (await store.turnsOf(tsumugi.id)).find(
      (one) => one.from === nao.id,
    );
    assert.equal(answered?.reportTo, nao.id);
    const told = await store.latestTurn(nao.id);
    assert.match(
      told?.said ?? "",
      /ツムギが、預けていたあなたの相談に答えました/u,
    );
    await busy.done;
  } finally {
    await cleanup();
  }
});

test("work does not become the conversation: the next talk continues its own session and is told how the work ended", async () => {
  const bridge = new ScriptedBridge();
  bridge.final = { text: "はい。" };
  const { service, store, cleanup } = await company(bridge);
  const folder = await mkdtemp(join(tmpdir(), "openceo-work-"));
  try {
    const hired = await service.hire(hireSora);
    const project = await store.addProject({
      name: "野菜カード",
      folder,
      atlasCard: "野菜カード",
    });
    await (
      await service.talk(hired.id, { text: "一回目" })
    ).done;
    assert.equal(
      (await store.session(hired.id))?.sessionId,
      "session-run-0001",
    );

    bridge.final = { text: "テストを直しました。全部通りました。" };
    await (
      await service.work(hired.id, {
        projectId: project.id,
        text: "テストを直して",
      })
    ).done;
    assert.equal(bridge.started[1]?.sessionMode, "new");
    // The work's long session is not kept as the employee's (ADR 0112).
    assert.equal(
      (await store.session(hired.id))?.sessionId,
      "session-run-0001",
    );

    bridge.final = { text: "はい。" };
    await (
      await service.talk(hired.id, { text: "二回目" })
    ).done;
    const next = bridge.started[2];
    assert.equal(next?.sessionMode, "resume");
    assert.equal(next?.session?.sessionId, "session-run-0001");
    assert.match(
      next?.prompt ?? "",
      /野菜カード（終えた）: テストを直しました/u,
    );
    assert.match(next?.prompt ?? "", /社長: 二回目$/u);

    // Told nothing again once the conversation has heard it.
    await (
      await service.talk(hired.id, { text: "三回目" })
    ).done;
    assert.equal(bridge.started[3]?.prompt, "社長: 三回目");

    const runs = (
      await readFile(
        join(store.roomOf(hired.id), "..", "usage-runs.jsonl"),
        "utf8",
      )
    )
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { purpose: string; session: string });
    assert.deepEqual(
      runs.map((one) => [one.purpose, one.session]),
      [
        ["conversation", "new"],
        ["work", "new"],
        ["conversation", "resume"],
        ["conversation", "resume"],
      ],
    );
  } finally {
    await service.idle().catch(() => undefined);
    await cleanup();
    await rm(folder, { recursive: true, force: true });
  }
});

test("what a run is told is not also written into its brief's memory", async () => {
  const bridge = new ScriptedBridge();
  bridge.final = { text: "はい。" };
  const { service, store, cleanup } = await company(bridge);
  try {
    const hired = await service.hire(hireSora);
    await (
      await service.talk(hired.id, { text: "合言葉はあおぞら" })
    ).done;
    // A new conversation: the earlier words are in the memory it is told,
    // the words it hears are said once, after it.
    await store.clearSession(hired.id);
    await (
      await service.talk(hired.id, { text: "今日の予定を教えて" })
    ).done;
    const prompt = bridge.started[1]?.prompt ?? "";
    assert.match(prompt, /社長: 合言葉はあおぞら/u);
    assert.equal(prompt.split("今日の予定を教えて").length, 2);
    assert.equal(wordsOf(prompt), "社長: 今日の予定を教えて");
    const memory = await service.memory(hired.id);
    assert.ok(memory.entries.some((one) => one.text === "今日の予定を教えて"));
  } finally {
    await cleanup();
  }
});

test("the room's brief stays the same from one conversation to the next, and a continued one is told only what it has not heard", async () => {
  const bridge = new ScriptedBridge();
  bridge.final = { text: "はい。" };
  const { service, store, cleanup } = await company(bridge);
  try {
    const hired = await service.hire(hireSora);
    const room = store.roomOf(hired.id);
    await (
      await service.talk(hired.id, { text: "合言葉はあおぞら" })
    ).done;
    const first = await readFile(join(room, "CLAUDE.md"), "utf8");
    // No memory in the brief: it says where the memory comes instead.
    assert.doesNotMatch(first, /合言葉/u);
    assert.doesNotMatch(first, /迎えられた/u);
    assert.match(first, /会話の初めのメッセージに添えて渡します/u);
    assert.equal(await readFile(join(room, "AGENTS.md"), "utf8"), first);
    // Not written again when it says the same.
    const long = new Date("2026-01-01T00:00:00Z");
    await utimes(join(room, "CLAUDE.md"), long, long);
    await utimes(join(room, "AGENTS.md"), long, long);

    await (
      await service.talk(hired.id, { text: "今日の予定を教えて" })
    ).done;
    assert.equal(await readFile(join(room, "CLAUDE.md"), "utf8"), first);
    assert.equal((await stat(join(room, "CLAUDE.md"))).mtimeMs, long.getTime());
    assert.equal((await stat(join(room, "AGENTS.md"))).mtimeMs, long.getTime());
    // The continued conversation has heard the rest: told only the words.
    assert.equal(bridge.started[1]?.sessionMode, "resume");
    assert.equal(bridge.started[1]?.prompt, "社長: 今日の予定を教えて");

    // What was kept after it last spoke is told once, then not again.
    await new Promise((resolve) => setTimeout(resolve, 5));
    await store.remember(hired.id, {
      kind: "note",
      from: "OpenCEO",
      text: "社長が、あなたの権限を変えました",
    });
    await (
      await service.talk(hired.id, { text: "三回目" })
    ).done;
    const third = bridge.started[2]?.prompt ?? "";
    assert.match(third, /あなたの記憶に増えた記録です/u);
    assert.match(third, /社長が、あなたの権限を変えました/u);
    assert.doesNotMatch(third, /合言葉/u);
    assert.match(third, /社長: 三回目$/u);
    await (
      await service.talk(hired.id, { text: "四回目" })
    ).done;
    assert.equal(bridge.started[3]?.prompt, "社長: 四回目");
    assert.equal(await readFile(join(room, "CLAUDE.md"), "utf8"), first);
  } finally {
    await cleanup();
  }
});

test("a run already followed to its end is not followed again, so its reply is kept once", async () => {
  const bridge = new ScriptedBridge();
  bridge.final = { text: "調べ終えました。" };
  const { service, store, cleanup } = await company(bridge);
  try {
    const hired = await service.hire(hireSora);
    const { turn, done } = await service.talk(hired.id, { text: "調べて" });
    await done;
    // A look at the office that read the turn while it was running, and
    // reached it only after it ended (ADR 0113).
    (
      service as unknown as {
        adopt: (profile: unknown, turn: TurnView) => void;
      }
    ).adopt(hired, turn);
    await service.idle();
    const replies = (await store.memory(hired.id)).filter(
      (one) => one.kind === "self",
    );
    assert.deepEqual(
      replies.map((one) => one.text),
      ["調べ終えました。"],
    );
    const said = (await store.companyLog()).filter(
      (one) => one.from === hired.id,
    );
    assert.equal(said.length, 1);
  } finally {
    await cleanup();
  }
});

test("words kept twice within a minute are told once, in the memory and in the room's log", async () => {
  const bridge = new ScriptedBridge();
  bridge.final = { text: "はい。" };
  const { service, store, cleanup } = await company(bridge);
  try {
    const hired = await service.hire(hireSora);
    // What a run followed twice left on disk before (ADR 0113).
    await store.remember(hired.id, { kind: "self", text: "同じ返事" });
    await store.remember(hired.id, { kind: "self", text: "同じ返事" });
    for (let copy = 0; copy < 3; copy += 1) {
      await store.appendLog({ from: hired.id, to: "owner", text: "同じ返事" });
    }
    await (
      await service.talk(hired.id, { text: "おはよう" })
    ).done;
    const prompt = bridge.started[0]?.prompt ?? "";
    assert.equal(prompt.split("同じ返事").length, 2);
    const log = await readFile(
      join(store.roomOf(hired.id), "COMPANY_LOG.md"),
      "utf8",
    );
    assert.equal(log.split("同じ返事").length, 2);
    // The record itself keeps every copy.
    assert.equal(
      (await store.memory(hired.id)).filter((one) => one.text === "同じ返事")
        .length,
      2,
    );
  } finally {
    await cleanup();
  }
});

test("two words at the same moment start one run, and the second is told they are busy", async () => {
  const bridge = new ScriptedBridge();
  bridge.final = { text: "はい。" };
  const { service, cleanup } = await company(bridge);
  try {
    const hired = await service.hire(hireSora);
    const both = await Promise.allSettled([
      service.talk(hired.id, { text: "記録して" }),
      service.talk(hired.id, { text: "記録して" }),
    ]);
    const started = both.filter((one) => one.status === "fulfilled");
    const refused = both.filter((one) => one.status === "rejected");
    assert.equal(started.length, 1);
    assert.equal(refused.length, 1);
    assert.match(
      String((refused[0] as PromiseRejectedResult).reason),
      /まだ前の話に答えています/u,
    );
    await (started[0] as PromiseFulfilledResult<{ done: Promise<void> }>).value
      .done;
    assert.equal(bridge.started.length, 1);
    // Free again once it ended.
    await (
      await service.talk(hired.id, { text: "もう一度" })
    ).done;
    assert.equal(bridge.started.length, 2);
  } finally {
    await cleanup();
  }
});

test("a Claude run's tokens are counted, a run read again is not counted twice, and one that reported nothing is unmeasured", async () => {
  const bridge = new ScriptedBridge();
  bridge.events = [
    {
      kind: "usage_updated",
      usage: {
        scope: "provider_session",
        inputTokens: 14,
        cachedInputTokens: 313_922,
        cacheWriteInputTokens: 34_161,
        outputTokens: 2_644,
        numTurns: 6,
      },
    },
  ];
  bridge.final = { text: "記録しました。" };
  const { service, store, cleanup } = await company(bridge);
  try {
    const hired = await service.hire(hireSora);
    await (
      await service.talk(hired.id, { text: "全部記録して" })
    ).done;
    let tokens = (await service.view()).employees[0]?.tokens;
    assert.equal(tokens?.inputTokens, 348_097);
    assert.equal(tokens?.outputTokens, 2_644);
    assert.equal(tokens?.totalTokens, 350_741);

    // The same run, followed again after a restart, adds nothing.
    const again = await store.addTokens(
      hired.id,
      { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      {
        at: new Date().toISOString(),
        runId: "run-0001",
        turnId: "x",
        purpose: "conversation",
        provider: "claude",
        session: "new",
        inputTokens: 1,
        outputTokens: 1,
        totalTokens: 2,
        cacheReadTokens: null,
        cacheWriteTokens: null,
        calls: null,
        measured: "complete",
      },
    );
    assert.equal(again.totalTokens, 350_741);
    assert.equal(again.runs, 1);

    bridge.events = [];
    await (
      await service.talk(hired.id, { text: "ありがとう" })
    ).done;
    tokens = (await service.view()).employees[0]?.tokens;
    assert.equal(tokens?.runs, 2);
    assert.equal(tokens?.totalTokens, 350_741);
    assert.equal(tokens?.unmeasured, 1);
  } finally {
    await cleanup();
  }
});

// ------------------------------------------- the owner's stop (ADR 0114)

/**
 * A run that writes a little and then goes on until it is interrupted, or,
 * when `deaf`, never answers the interrupt at all.
 */
class StoppableBridge extends ScriptedBridge {
  deaf = false;
  private wake: (() => void) | null = null;
  /** A stop can arrive while the first message event is still being saved. */
  private released = false;
  /** Holds `startRun` until released, for a stop while starting. */
  holdStart: Promise<void> | null = null;
  /** A run was asked for, held or not. */
  asked = false;
  override async startRun(
    request: StartRunRequest,
  ): Promise<{ runId: string }> {
    this.asked = true;
    if (this.holdStart) await this.holdStart;
    return await super.startRun(request);
  }
  override async follow(
    runId: string,
    onEvent: (event: RunEvent) => Promise<void> | void,
  ): Promise<void> {
    if (runId !== "run-0001") {
      // Any run after the stopped one simply answers.
      await onEvent({
        kind: "message_completed",
        text: "続きです。",
        sequence: 1,
      } as RunEvent);
      await onEvent({
        kind: "lifecycle",
        status: "completed",
        sequence: 2,
      } as RunEvent);
      return;
    }
    await onEvent({
      kind: "message_delta",
      delta: "書きかけ",
      sequence: 1,
    } as RunEvent);
    if (!this.released) {
      await new Promise<void>((resolve) => {
        this.wake = resolve;
      });
    }
    await onEvent({
      kind: "lifecycle",
      status: "interrupted",
      sequence: 2,
    } as RunEvent);
  }
  override async describe(runId: string): Promise<RunDescription | null> {
    const first = runId === "run-0001";
    return {
      runId,
      status: first ? "interrupted" : "completed",
      route: "claude-stream-json",
      text: first ? "" : "続きです。",
      error: "",
      session: {
        provider: "claude",
        threadId: "",
        sessionId: `session-${runId}`,
      },
    };
  }
  override async interrupt(runId: string): Promise<void> {
    this.interrupted.push(runId);
    if (!this.deaf) this.release();
  }
  /** Lets a deaf run end after all, late. */
  release(): void {
    this.released = true;
    this.wake?.();
  }
}

/** Processes found and ended, in order, without touching this PC. */
function fakeProcesses(found: readonly number[] = [4100, 4101]) {
  const calls: string[] = [];
  return {
    calls,
    port: {
      async find(runId: string) {
        calls.push(`find:${runId}`);
        return found;
      },
      async end(pids: readonly number[]) {
        calls.push(`end:${pids.join(",")}`);
        return pids.length;
      },
    },
  };
}

async function stoppableCompany(
  bridge: StoppableBridge,
  processes = fakeProcesses(),
  stopGraceMs = 2000,
) {
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  const store = new CompanyStore(dir);
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
    runProcesses: processes.port,
    stopGraceMs,
  });
  return {
    store,
    service,
    cleanup: () => rm(dir, { recursive: true, force: true }),
  };
}

/** Waits until the turn has a run, so the stop finds one to interrupt. */
async function runningTurn(service: CompanyService, turnId: string) {
  for (let i = 0; i < 200; i += 1) {
    const now = await service.turn(turnId);
    if (now.status === "running" && now.runId) return now;
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  throw new Error("the turn never started running");
}

test("the owner's stop interrupts the run, ends what it started, and says so (ADR 0114)", async () => {
  const bridge = new StoppableBridge();
  const processes = fakeProcesses();
  const { service, store, cleanup } = await stoppableCompany(bridge, processes);
  try {
    const sora = await service.hire(hireSora);
    const { turn, done } = await service.talk(sora.id, {
      text: "途中まで書い",
    });
    await runningTurn(service, turn.id);

    const stopped = await service.stop(sora.id);
    await done;
    assert.deepEqual(bridge.interrupted, ["run-0001"]);
    // Read before the interrupt, ended after it.
    assert.deepEqual(processes.calls, ["find:run-0001", "end:4100,4101"]);
    assert.equal(stopped.status, "failed");
    assert.equal(stopped.stopped, true);
    assert.equal(stopped.error, "社長が止めました。");
    assert.equal(stopped.reply, "書きかけ");
    const kept = await service.turn(turn.id);
    assert.equal(kept.stopped, true);
    // In the company's log and in their memory, once each.
    const log = await store.companyLog();
    assert.equal(
      log.filter((one) => one.text === "（社長が止めました）").length,
      1,
    );
    const memory = await service.memory(sora.id);
    assert.equal(
      memory.entries.filter((one) => one.text.includes("途中で止めました"))
        .length,
      1,
    );
    assert.ok(memory.entries.every((one) => one.kind !== "self"));
    // Neither carried on later nor a failure to learn from.
    assert.deepEqual(await store.schedules(), []);

    // Talking again goes on from the same conversation.
    const next = await service.talk(sora.id, { text: "やっぱり続けて" });
    await next.done;
    assert.equal(bridge.started[1]?.sessionMode, "resume");
    assert.equal(bridge.started[1]?.session?.sessionId, "session-run-0001");
    assert.equal((await service.turn(next.turn.id)).status, "completed");
  } finally {
    await cleanup();
  }
});

test("a run that does not answer the stop is not waited for, and is not recorded twice (ADR 0114)", async () => {
  const bridge = new StoppableBridge();
  bridge.deaf = true;
  const { service, store, cleanup } = await stoppableCompany(
    bridge,
    fakeProcesses(),
    20,
  );
  try {
    const sora = await service.hire(hireSora);
    const { turn, done } = await service.talk(sora.id, { text: "まちがい" });
    await runningTurn(service, turn.id);
    const stopped = await service.stop(sora.id);
    assert.equal(stopped.status, "failed");
    assert.equal(stopped.stopped, true);
    // Free at once: the next words start a new turn.
    assert.equal((await service.view()).employees[0]?.lastTurn?.stopped, true);

    bridge.release();
    await done;
    const log = await store.companyLog();
    assert.equal(
      log.filter((one) => one.text === "（社長が止めました）").length,
      1,
    );
    assert.equal((await service.turn(turn.id)).stopped, true);
  } finally {
    await cleanup();
  }
});

test("stopping somebody still starting ends the run that starts after it (ADR 0114)", async () => {
  const bridge = new StoppableBridge();
  let release: () => void = () => undefined;
  bridge.holdStart = new Promise<void>((resolve) => {
    release = resolve;
  });
  const processes = fakeProcesses();
  const { service, cleanup } = await stoppableCompany(bridge, processes);
  try {
    const sora = await service.hire(hireSora);
    const talking = service.talk(sora.id, { text: "あ" });
    // The run is being asked for, the turn still starting.
    for (let i = 0; i < 200 && !bridge.asked; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    assert.equal(bridge.asked, true);
    const stopped = await service.stop(sora.id);
    assert.equal(stopped.stopped, true);
    release();
    const { turn } = await talking;
    assert.equal(turn.stopped, true);
    assert.deepEqual(bridge.interrupted, ["run-0001"]);
    assert.deepEqual(processes.calls, ["find:run-0001", "end:4100,4101"]);
    assert.equal((await service.turn(turn.id)).status, "failed");
  } finally {
    await cleanup();
  }
});

test("nobody busy has nothing to stop, and Codex's own interrupt is enough (ADR 0114)", async () => {
  const bridge = new StoppableBridge();
  const processes = fakeProcesses();
  const { service, cleanup } = await stoppableCompany(bridge, processes);
  try {
    const sora = await service.hire(hireSora);
    await assert.rejects(
      () => service.stop(sora.id),
      (error: unknown) =>
        error instanceof ServiceRefusal && error.status === 409,
    );
    const kai = await service.hire({
      ...hireSora,
      name: "カイ",
      agency: "openai-plan",
      tool: "codex",
    });
    const { turn, done } = await service.talk(kai.id, { text: "やあ" });
    await runningTurn(service, turn.id);
    const stopped = await service.stop(kai.id);
    await done;
    assert.equal(stopped.stopped, true);
    assert.deepEqual(bridge.interrupted, ["run-0001"]);
    assert.deepEqual(processes.calls, []);
  } finally {
    await cleanup();
  }
});

test("the request list is the owner's words, read from the turns they made (CO-093, ADR 0116)", async () => {
  const bridge = new ScriptedBridge();
  bridge.events = [{ kind: "message_delta", delta: "まとめました。" }];
  bridge.final = { text: "まとめました。" };
  const { service, store, cleanup } = await company(bridge);
  try {
    const sora = await service.hire(hireSora);
    await store.setRole(sora.id, {
      title: "秘書",
      mission: "予定をまとめる",
      reportsTo: "社長",
    });
    const { done } = await service.talk(sora.id, { text: "予定をまとめて" });
    await done;

    const view = await service.requestsView();
    assert.equal(view.total, 1);
    const one = view.requests[0]!;
    assert.equal(one.employeeId, sora.id);
    assert.equal(one.employeeName, "ソラ");
    assert.equal(one.employeeTitle, "秘書");
    assert.equal(one.said, "予定をまとめて");
    assert.equal(one.state, "done");
    assert.equal(one.reply, "まとめました。");
    assert.equal(one.unread, true);
    assert.equal(one.error, "");
  } finally {
    await cleanup();
  }
});

test("CO-092 persisted inbox, exact reads and page relationships survive restart and later runs", async () => {
  const { service, store, dir, cleanup } = await company(new ScriptedBridge());
  try {
    const employee = await service.hire(hireSora);
    const base: TurnView = {
      id: "q-inbox",
      employeeId: employee.id,
      status: "completed",
      said: "修復方法は？",
      reply: "調べます",
      error: "",
      startedAt: minuteAt(0),
      finishedAt: minuteAt(1),
      runId: null,
      source: { origin: "owner" },
    };
    const a: TurnView = {
      ...base,
      id: "a-inbox",
      reply: "修復報告です",
      granted: { said: base.said, at: minuteAt(0), turnId: base.id },
      startedAt: minuteAt(1),
      finishedAt: minuteAt(3),
    };
    await store.saveTurn(base);
    await store.saveTurn(a);
    await store.savePages([
      {
        id: "p-inbox",
        kind: "report",
        employeeId: employee.id,
        turnId: a.id,
        title: "修復根拠",
        createdAt: minuteAt(2),
        file: join(dir, "report.html"),
      },
    ]);
    await writeFile(
      join(dir, "report.html"),
      "<!doctype html><title>修復根拠</title><p>根拠</p>",
    );
    const result = scheduleResultFrom({
      reason: "evidence_wait",
      state: "waiting",
      ownerAction: false,
      outcome: "none",
      current: { note: 0, x: 0 },
      daily: { note: 1, x: 0 },
      date: "2026-11-06",
      timeZone: "Asia/Tokyo",
      observedAt: minuteAt(8),
      evidence: "fixture ledger snapshot",
    })!;
    for (let n = 1; n <= 3; n++)
      await store.saveTurn({
        ...base,
        id: `scheduled-${n}`,
        reply: "今回0本",
        startedAt: minuteAt(n * 10),
        finishedAt: minuteAt(n * 10 + 1),
        source: { origin: "schedule", scheduleId: "s1", occurrenceId: `o${n}` },
        scheduleResult: result,
      });
    for (let n = 0; n < 45; n++)
      await store.saveTurn({
        ...base,
        id: `colleague-${n}`,
        from: "another",
        startedAt: minuteAt(50 + n),
        finishedAt: minuteAt(51 + n),
      });
    let view = await service.view();
    const emp = view.employees[0]!;
    assert.equal(emp.questions?.[0]?.answers[1]?.turn.id, a.id);
    assert.equal(emp.questions?.[0]?.answers[1]?.pages[0]?.id, "p-inbox");
    assert.equal(emp.scheduleDigests?.[0]?.count, 3);
    assert.deepEqual(
      attentionCalls(view)
        .filter((c) => c.kind === "reply")
        .map((c) => c.turnId)
        .sort(),
      ["a-inbox", "q-inbox", "scheduled-1"],
    );
    await service.markSeen({ turnId: "scheduled-1" });
    view = await service.view();
    assert.equal(view.employees[0]?.questions?.[0]?.answers[1]?.seen, false);
    // Independent devices can acknowledge different answers concurrently.
    await Promise.all([
      service.markSeen({ turnId: a.id }),
      service.markSeen({ turnId: base.id }),
    ]);
    const restarted = new CompanyService({
      store: new CompanyStore(dir),
      bridge: new ScriptedBridge(),
      constitution: null,
    });
    view = await restarted.view();
    assert.equal(
      view.employees[0]?.questions?.[0]?.answers.every((a) => a.seen),
      true,
    );
    assert.equal(
      view.employees[0]?.questions?.[0]?.answers[1]?.pages[0]?.turnId,
      a.id,
    );
    assert.equal((await restarted.turn(a.id)).reply, a.reply);
    assert.equal(
      attentionCalls(view).filter((c) => c.kind === "reply").length,
      0,
    );
    const served = await restarted.reportPage("p-inbox", "");
    assert.ok(served);
    assert.equal((await store.schedules()).length, 0);
  } finally {
    await cleanup();
  }
});

test("CO-092 scheduled source survives queued delivery and self-work; result persists at finish", async () => {
  let now = new Date("2026-11-06T04:00:00Z");
  const { bridge, dir, store, service } = await heldCompany({}, () => now);
  try {
    const employee = await service.hire(hireSora);
    const project = await store.addProject({
      name: "fixture",
      folder: dir,
      atlasCard: "fixture",
    });
    await store.saveSchedules([
      {
        id: "schedule-inbox",
        employeeId: employee.id,
        at: now.toISOString(),
        text: "定期の結果を確認",
        by: "owner",
        createdAt: now.toISOString(),
      },
    ]);
    await service.talk(employee.id, { text: "質問" });
    await service.runDueSchedules();
    assert.equal(
      (await store.queue())[0]?.source?.scheduleId,
      "schedule-inbox",
    );
    const waitTurn = async (
      condition: (t: TurnView) => boolean,
    ): Promise<TurnView> => {
      for (let i = 0; i < 200; i++) {
        const t = await store.latestTurn(employee.id);
        if (t && t.status === "running" && condition(t)) return t;
        await new Promise((r) => setTimeout(r, 5));
      }
      throw Error("turn did not start");
    };
    now = new Date(now.getTime() + 1000);
    bridge.release();
    const scheduled = await waitTurn((t) => t.source?.origin === "schedule");
    assert.equal(scheduled.source?.origin, "schedule");
    assert.equal(scheduled.source?.scheduleId, "schedule-inbox");
    const token = tokenOf(bridge.started.at(-1));
    const args = {
      reason: "evidence_wait",
      state: "waiting",
      ownerAction: false,
      outcome: "none",
      current: { note: 0, x: 0 },
      daily: { note: 1, x: 0 },
      date: "2026-11-06",
      timeZone: "Asia/Tokyo",
      observedAt: now.toISOString(),
      evidence: "fixture",
    };
    await service.useTool(token, { tool: "record_schedule_result", args });
    const assigned = await service.useTool(token, {
      tool: "assign_work",
      args: {
        name: employee.name,
        project: "fixture",
        request: "定期結果を調査",
      },
    });
    assert.ok(assigned);
    now = new Date(now.getTime() + 1000);
    bridge.release();
    const work = await waitTurn((t) => t.projectId === project.id);
    assert.equal(work.source?.parentTurnId, scheduled.id);
    assert.equal(work.source?.occurrenceId, scheduled.source?.occurrenceId);
    assert.equal(work.source?.scheduleId, "schedule-inbox");
    assert.equal(
      (await store.turn(scheduled.id))?.scheduleResult?.reason,
      "evidence_wait",
    );
    assert.equal(ownersOwnTurn(scheduled), false);
    assert.equal(ownersOwnTurn(work), false);
    await service.useTool(tokenOf(bridge.started.at(-1)), {
      tool: "record_schedule_result",
      args,
    });
    bridge.release();
    await service.idle();
    assert.equal((await store.turn(work.id))?.scheduleResult?.daily["note"], 1);
    now = new Date(now.getTime() + 60 * 60_000);
    const owner = await service.talk(employee.id, { text: "0本の原因は？" });
    await assert.rejects(
      service.useTool(tokenOf(bridge.started.at(-1)), {
        tool: "record_schedule_result",
        args,
      }),
    );
    assert.equal(owner.turn.source?.origin, "owner");
    bridge.release();
    await service.idle();
  } finally {
    bridge.release();
    await service.idle().catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
  }
});

// ------------------------- a result recorded from the owner's reply (CO-144)

/** A structured observation, as an employee reports it. */
const scheduleArgs = (changes: Record<string, unknown> = {}) => ({
  reason: "candidates_waiting",
  state: "waiting_owner",
  ownerAction: true,
  outcome: "none",
  current: { posts: null },
  daily: { posts: null },
  date: "2026-10-30",
  timeZone: "Asia/Tokyo",
  observedAt: "2026-10-30T00:00:00.000Z",
  evidence: "fixture",
  ...changes,
});

/**
 * One ended scheduled occurrence, as the record keeps it: waiting for the
 * owner unless another observation is given.
 */
function waitingTurn(
  employeeId: string,
  id: string,
  startedAt: string,
  changes: {
    scheduleId?: string;
    occurrenceId?: string;
    result?: Record<string, unknown>;
  } = {},
): TurnView {
  const result = scheduleResultFrom(changes.result ?? scheduleArgs());
  return {
    id,
    employeeId,
    status: "completed",
    said: "（予約していたこと）（毎日 07:30）発信の候補を出す",
    reply: "候補を出しました。社長の返事を待ちます。",
    error: "",
    startedAt,
    finishedAt: new Date(Date.parse(startedAt) + 60_000).toISOString(),
    runId: null,
    source: {
      origin: "schedule",
      scheduleId: changes.scheduleId ?? "s-morning",
      occurrenceId: changes.occurrenceId ?? `o-${id}`,
      scheduledAt: startedAt,
    },
    ...(result ? { scheduleResult: result } : {}),
  };
}

test("CO-144 the owner's reply turn records the result on the occurrence waiting for the owner", async () => {
  const now = new Date("2026-10-30T00:05:00Z");
  const { bridge, dir, store, service } = await heldCompany({}, () => now);
  try {
    const sora = await service.hire(hireSora);
    const waiting = waitingTurn(
      sora.id,
      "schedule-waiting",
      new Date(now.getTime() - 5 * 60_000).toISOString(),
    );
    await store.saveTurn(waiting);
    const asked = await service.talk(sora.id, { text: "候補のとおり公開して" });
    assert.equal(ownersOwnTurn(asked.turn), true);
    const recorded = (await service.useTool(tokenOf(bridge.started.at(-1)), {
      tool: "record_schedule_result",
      args: scheduleArgs({
        reason: "published_morning",
        state: "done",
        ownerAction: false,
        outcome: "published",
        current: { posts: 1 },
        daily: { posts: 1 },
      }),
    })) as { recorded: boolean; occurrenceId?: string };
    assert.deepEqual(recorded, {
      recorded: true,
      occurrenceId: waiting.source?.occurrenceId,
    });
    const kept = await store.turn(waiting.id);
    assert.equal(kept?.scheduleResult?.reason, "published_morning");
    assert.equal(kept?.scheduleResult?.daily["posts"], 1);
    // The owner's own turn keeps its words; only the occurrence is recorded.
    assert.equal((await store.turn(asked.turn.id))?.scheduleResult, undefined);
  } finally {
    bridge.release();
    await service.idle().catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
  }
});

test("CO-144 a settled occurrence is not recorded again from the owner's reply", async () => {
  const now = new Date("2026-10-30T00:05:00Z");
  const { bridge, dir, store, service } = await heldCompany({}, () => now);
  try {
    const sora = await service.hire(hireSora);
    const settled = waitingTurn(
      sora.id,
      "schedule-settled",
      new Date(now.getTime() - 5 * 60_000).toISOString(),
      {
        result: scheduleArgs({
          reason: "already_reported",
          state: "done",
          ownerAction: false,
          outcome: "published",
        }),
      },
    );
    await store.saveTurn(settled);
    await service.talk(sora.id, { text: "もう一度公開して" });
    await assert.rejects(
      service.useTool(tokenOf(bridge.started.at(-1)), {
        tool: "record_schedule_result",
        args: scheduleArgs({
          reason: "published_again",
          state: "done",
          ownerAction: false,
          outcome: "published",
        }),
      }),
      /記録できるのは/u,
    );
    assert.equal(
      (await store.turn(settled.id))?.scheduleResult?.reason,
      "already_reported",
    );
  } finally {
    bridge.release();
    await service.idle().catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
  }
});

test("CO-144 another employee's waiting occurrence is never written to", async () => {
  const now = new Date("2026-10-30T00:05:00Z");
  const { bridge, dir, store, service } = await heldCompany({}, () => now);
  try {
    const sora = await service.hire(hireSora);
    const nao = await service.hire({ ...hireSora, name: "ナオ" });
    const theirs = waitingTurn(
      nao.id,
      "schedule-nao",
      new Date(now.getTime() - 5 * 60_000).toISOString(),
    );
    await store.saveTurn(theirs);
    await service.talk(sora.id, { text: "公開して" });
    await assert.rejects(
      service.useTool(tokenOf(bridge.started.at(-1)), {
        tool: "record_schedule_result",
        args: scheduleArgs({
          reason: "published_morning",
          state: "done",
          ownerAction: false,
          outcome: "published",
        }),
      }),
      /記録できるのは/u,
    );
    assert.equal(
      (await store.turn(theirs.id))?.scheduleResult?.ownerAction,
      true,
    );
  } finally {
    bridge.release();
    await service.idle().catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
  }
});

test("CO-144 an occurrence older than a day is refused as old", async () => {
  const now = new Date("2026-10-30T00:05:00Z");
  const { bridge, dir, store, service } = await heldCompany({}, () => now);
  try {
    const sora = await service.hire(hireSora);
    const old = waitingTurn(
      sora.id,
      "schedule-old",
      new Date(now.getTime() - 25 * 60 * 60_000).toISOString(),
    );
    await store.saveTurn(old);
    await service.talk(sora.id, { text: "公開して" });
    await assert.rejects(
      service.useTool(tokenOf(bridge.started.at(-1)), {
        tool: "record_schedule_result",
        args: scheduleArgs({
          reason: "published_morning",
          state: "done",
          ownerAction: false,
          outcome: "published",
        }),
      }),
      /記録できるのは/u,
    );
    assert.equal(
      (await store.turn(old.id))?.scheduleResult?.reason,
      "candidates_waiting",
    );
  } finally {
    bridge.release();
    await service.idle().catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
  }
});

test("CO-144 two occurrences waiting make the owner's reply ambiguous", async () => {
  const now = new Date("2026-10-30T00:05:00Z");
  const { bridge, dir, store, service } = await heldCompany({}, () => now);
  try {
    const sora = await service.hire(hireSora);
    const morning = waitingTurn(
      sora.id,
      "schedule-morning",
      new Date(now.getTime() - 10 * 60_000).toISOString(),
      { scheduleId: "s-morning" },
    );
    const evening = waitingTurn(
      sora.id,
      "schedule-evening",
      new Date(now.getTime() - 5 * 60_000).toISOString(),
      { scheduleId: "s-evening" },
    );
    await store.saveTurn(morning);
    await store.saveTurn(evening);
    await service.talk(sora.id, { text: "公開して" });
    await assert.rejects(
      service.useTool(tokenOf(bridge.started.at(-1)), {
        tool: "record_schedule_result",
        args: scheduleArgs({
          reason: "published_morning",
          state: "done",
          ownerAction: false,
          outcome: "published",
        }),
      }),
      /どれを指すか決められない/u,
    );
    assert.equal(
      (await store.turn(morning.id))?.scheduleResult?.reason,
      "candidates_waiting",
    );
    assert.equal(
      (await store.turn(evening.id))?.scheduleResult?.reason,
      "candidates_waiting",
    );
  } finally {
    bridge.release();
    await service.idle().catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
  }
});

test("CO-144 a later occurrence waiting replaces the old one, which is not written to", async () => {
  const now = new Date("2026-10-30T00:05:00Z");
  const { bridge, dir, store, service } = await heldCompany({}, () => now);
  try {
    const sora = await service.hire(hireSora);
    const yesterday = waitingTurn(
      sora.id,
      "schedule-yesterday",
      new Date(now.getTime() - 25 * 60 * 60_000).toISOString(),
      { scheduleId: "s-morning", occurrenceId: "o-yesterday" },
    );
    const today = waitingTurn(
      sora.id,
      "schedule-today",
      new Date(now.getTime() - 5 * 60_000).toISOString(),
      { scheduleId: "s-morning", occurrenceId: "o-today" },
    );
    await store.saveTurn(yesterday);
    await store.saveTurn(today);
    await service.talk(sora.id, { text: "公開して" });
    const recorded = (await service.useTool(tokenOf(bridge.started.at(-1)), {
      tool: "record_schedule_result",
      args: scheduleArgs({
        reason: "published_morning",
        state: "done",
        ownerAction: false,
        outcome: "published",
      }),
    })) as { recorded: boolean; occurrenceId?: string };
    assert.deepEqual(recorded, { recorded: true, occurrenceId: "o-today" });
    assert.equal(
      (await store.turn(yesterday.id))?.scheduleResult?.reason,
      "candidates_waiting",
    );
    assert.equal(
      (await store.turn(today.id))?.scheduleResult?.reason,
      "published_morning",
    );
  } finally {
    bridge.release();
    await service.idle().catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
  }
});

test("CO-144 an occurrence is old once its schedule has come round again", async () => {
  const now = new Date("2026-10-30T03:05:00Z");
  const { bridge, dir, store, service } = await heldCompany({}, () => now);
  try {
    const sora = await service.hire(hireSora);
    const occurrence = waitingTurn(
      sora.id,
      "schedule-hourly",
      new Date(now.getTime() - 2 * 60 * 60_000).toISOString(),
    );
    await store.saveTurn(occurrence);
    await store.saveSchedules([
      {
        id: "s-morning",
        employeeId: sora.id,
        at: now.toISOString(),
        text: "発信の候補を出す",
        by: "owner",
        createdAt: new Date(now.getTime() - 3 * 60 * 60_000).toISOString(),
        repeat: { every: "hours", hours: 1 },
        timeZone: "Asia/Tokyo",
      },
    ]);
    await service.talk(sora.id, { text: "公開して" });
    await assert.rejects(
      service.useTool(tokenOf(bridge.started.at(-1)), {
        tool: "record_schedule_result",
        args: scheduleArgs({
          reason: "published_morning",
          state: "done",
          ownerAction: false,
          outcome: "published",
        }),
      }),
      /記録できるのは/u,
    );
    assert.equal(
      (await store.turn(occurrence.id))?.scheduleResult?.reason,
      "candidates_waiting",
    );
  } finally {
    bridge.release();
    await service.idle().catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
  }
});

// -------------------- a work turn continuing the owner's reply (CO-159)

/** The owner's own conversation turn, as the record keeps it. */
function ownerReplyTurn(
  employeeId: string,
  id: string,
  startedAt: string,
  said = "候補のとおり公開して",
): TurnView {
  return {
    id,
    employeeId,
    status: "completed",
    said,
    reply: "了解です。",
    error: "",
    startedAt,
    finishedAt: new Date(Date.parse(startedAt) + 60_000).toISOString(),
    runId: null,
  };
}

/** A running work turn continued from another turn. */
function continuedWorkTurn(
  employeeId: string,
  id: string,
  startedAt: string,
  changes: {
    projectId: string;
    grantedTurnId?: string;
    grantedSaid?: string;
    resumeOf?: string;
  },
): TurnView {
  return {
    id,
    employeeId,
    status: "running",
    said: "候補のとおり公開して、結果を記録する",
    reply: "",
    error: "",
    startedAt,
    finishedAt: null,
    runId: null,
    projectId: changes.projectId,
    ...(changes.grantedTurnId
      ? {
          granted: {
            said: changes.grantedSaid ?? "候補のとおり公開して",
            at: startedAt,
            turnId: changes.grantedTurnId,
          },
        }
      : {}),
    ...(changes.resumeOf ? { resumeOf: changes.resumeOf } : {}),
    ...(changes.grantedTurnId
      ? {
          source: {
            origin: "owner",
            parentTurnId: changes.grantedTurnId,
          },
        }
      : {}),
  };
}

test("CO-159 the work turn that starts from the owner's reply records the result on the waiting occurrence", async () => {
  let now = new Date("2026-10-30T00:05:00Z");
  const { bridge, dir, store, service } = await heldCompany({}, () => now);
  try {
    const sora = await service.hire(hireSora);
    const project = await store.addProject({
      name: "fixture",
      folder: dir,
      atlasCard: "fixture",
    });
    const waiting = waitingTurn(
      sora.id,
      "schedule-waiting",
      new Date(now.getTime() - 5 * 60_000).toISOString(),
    );
    await store.saveTurn(waiting);
    const asked = await service.talk(sora.id, {
      text: "候補のとおり公開して",
    });
    assert.equal(ownersOwnTurn(asked.turn), true);
    const assigned = await service.useTool(tokenOf(bridge.started.at(-1)), {
      tool: "assign_work",
      args: {
        name: sora.name,
        project: "fixture",
        request: "公開して結果を記録",
      },
    });
    assert.ok(assigned);
    now = new Date(now.getTime() + 1000);
    bridge.release();
    await asked.done;
    let work: TurnView | null = null;
    for (let i = 0; i < 200 && !work; i += 1) {
      const latest = await store.latestTurn(sora.id);
      if (
        latest &&
        latest.status === "running" &&
        latest.projectId === project.id
      )
        work = latest;
      else await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.ok(work);
    assert.notEqual(work.id, asked.turn.id);
    assert.equal(work.granted?.turnId, asked.turn.id);
    assert.equal(work.source?.origin, "owner");
    assert.equal(work.source?.parentTurnId, asked.turn.id);
    assert.equal(ownersOwnTurn(work), false);
    const recorded = (await service.useTool(tokenOf(bridge.started.at(-1)), {
      tool: "record_schedule_result",
      args: scheduleArgs({
        reason: "published_morning",
        state: "done",
        ownerAction: false,
        outcome: "published",
        current: { posts: 1 },
        daily: { posts: 1 },
      }),
    })) as { recorded: boolean; occurrenceId?: string };
    assert.deepEqual(recorded, {
      recorded: true,
      occurrenceId: waiting.source?.occurrenceId,
    });
    const kept = await store.turn(waiting.id);
    assert.equal(kept?.scheduleResult?.reason, "published_morning");
    assert.equal(kept?.scheduleResult?.daily["posts"], 1);
    // Only the occurrence is recorded; the work turn stays as it was.
    assert.equal((await store.turn(work.id))?.scheduleResult, undefined);
    // Now settled: a second final record from the same work turn is refused.
    await assert.rejects(
      service.useTool(tokenOf(bridge.started.at(-1)), {
        tool: "record_schedule_result",
        args: scheduleArgs({
          reason: "published_again",
          state: "done",
          ownerAction: false,
          outcome: "published",
          current: { posts: 1 },
          daily: { posts: 1 },
        }),
      }),
      /記録できるのは/u,
    );
    assert.equal(
      (await store.turn(waiting.id))?.scheduleResult?.reason,
      "published_morning",
    );
    bridge.release();
    await service.idle();
  } finally {
    bridge.release();
    await service.idle().catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
  }
});

test("CO-159 a continuation work turn is refused when its granted turn is not the owner's own", async () => {
  const now = new Date("2026-10-30T00:05:00Z");
  const { dir, store, service } = await heldCompany({}, () => now);
  try {
    const sora = await service.hire(hireSora);
    const project = await store.addProject({
      name: "fixture",
      folder: dir,
      atlasCard: "fixture",
    });
    const waiting = waitingTurn(
      sora.id,
      "schedule-waiting",
      new Date(now.getTime() - 5 * 60_000).toISOString(),
    );
    await store.saveTurn(waiting);
    const token = await store.toolToken(sora.id);
    const sources: TurnView[] = [
      {
        id: "ask-colleague",
        employeeId: sora.id,
        status: "completed",
        said: "公開して",
        reply: "",
        error: "",
        startedAt: new Date(now.getTime() - 4 * 60_000).toISOString(),
        finishedAt: new Date(now.getTime() - 3.5 * 60_000).toISOString(),
        runId: null,
        from: "colleague-id",
      },
      {
        id: "ask-system",
        employeeId: sora.id,
        status: "completed",
        said: "OpenCEO の連絡",
        reply: "",
        error: "",
        startedAt: new Date(now.getTime() - 3 * 60_000).toISOString(),
        finishedAt: new Date(now.getTime() - 2.5 * 60_000).toISOString(),
        runId: null,
        system: true,
      },
      {
        id: "ask-schedule-words",
        employeeId: sora.id,
        status: "completed",
        said: "（予約していたこと）発信の候補を出す",
        reply: "",
        error: "",
        startedAt: new Date(now.getTime() - 2 * 60_000).toISOString(),
        finishedAt: new Date(now.getTime() - 1.5 * 60_000).toISOString(),
        runId: null,
      },
    ];
    for (let i = 0; i < sources.length; i += 1) {
      const source = sources[i]!;
      await store.saveTurn(source);
      const current = continuedWorkTurn(
        sora.id,
        `work-not-own-${String(i)}`,
        new Date(now.getTime() - 60_000 + i * 10_000).toISOString(),
        { projectId: project.id, grantedTurnId: source.id },
      );
      await store.saveTurn(current);
      await assert.rejects(
        service.useTool(token, {
          tool: "record_schedule_result",
          args: scheduleArgs({
            reason: "published_morning",
            state: "done",
            ownerAction: false,
            outcome: "published",
            current: { posts: 1 },
            daily: { posts: 1 },
          }),
        }),
        /記録できるのは/u,
      );
      assert.equal(
        (await store.turn(waiting.id))?.scheduleResult?.reason,
        "candidates_waiting",
      );
      assert.equal((await store.turn(current.id))?.scheduleResult, undefined);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("CO-159 a continuation work turn granted from another employee's owner turn is refused", async () => {
  const now = new Date("2026-10-30T00:05:00Z");
  const { dir, store, service } = await heldCompany({}, () => now);
  try {
    const sora = await service.hire(hireSora);
    const nao = await service.hire({ ...hireSora, name: "ナオ" });
    const project = await store.addProject({
      name: "fixture",
      folder: dir,
      atlasCard: "fixture",
    });
    const waiting = waitingTurn(
      sora.id,
      "schedule-waiting",
      new Date(now.getTime() - 5 * 60_000).toISOString(),
    );
    const theirs = ownerReplyTurn(
      nao.id,
      "nao-owner",
      new Date(now.getTime() - 3 * 60_000).toISOString(),
    );
    const current = continuedWorkTurn(
      sora.id,
      "work-other-grant",
      new Date(now.getTime() - 60_000).toISOString(),
      { projectId: project.id, grantedTurnId: theirs.id },
    );
    await store.saveTurn(waiting);
    await store.saveTurn(theirs);
    await store.saveTurn(current);
    await assert.rejects(
      service.useTool(await store.toolToken(sora.id), {
        tool: "record_schedule_result",
        args: scheduleArgs({
          reason: "published_morning",
          state: "done",
          ownerAction: false,
          outcome: "published",
          current: { posts: 1 },
          daily: { posts: 1 },
        }),
      }),
      /記録できるのは/u,
    );
    assert.equal(
      (await store.turn(waiting.id))?.scheduleResult?.reason,
      "candidates_waiting",
    );
    assert.equal((await store.turn(current.id))?.scheduleResult, undefined);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("CO-159 a continuation work turn does not record on a settled or old occurrence", async () => {
  const now = new Date("2026-10-30T00:05:00Z");
  const { dir, store, service } = await heldCompany({}, () => now);
  try {
    const sora = await service.hire(hireSora);
    const project = await store.addProject({
      name: "fixture",
      folder: dir,
      atlasCard: "fixture",
    });
    const owner = ownerReplyTurn(
      sora.id,
      "owner-reply",
      new Date(now.getTime() - 30_000).toISOString(),
    );
    const settled = waitingTurn(
      sora.id,
      "schedule-settled",
      new Date(now.getTime() - 5 * 60_000).toISOString(),
      {
        result: scheduleArgs({
          reason: "already_reported",
          state: "done",
          ownerAction: false,
          outcome: "published",
        }),
      },
    );
    const old = waitingTurn(
      sora.id,
      "schedule-old",
      new Date(now.getTime() - 25 * 60 * 60_000).toISOString(),
    );
    await store.saveTurn(owner);
    await store.saveTurn(settled);
    await store.saveTurn(old);
    const token = await store.toolToken(sora.id);
    const args = scheduleArgs({
      reason: "published_morning",
      state: "done",
      ownerAction: false,
      outcome: "published",
      current: { posts: 1 },
      daily: { posts: 1 },
    });
    for (const [index, occurrence] of [settled, old].entries()) {
      const current = continuedWorkTurn(
        sora.id,
        `work-${occurrence.id}`,
        new Date(now.getTime() - 10_000 + index * 1000).toISOString(),
        { projectId: project.id, grantedTurnId: owner.id },
      );
      await store.saveTurn(current);
      await assert.rejects(
        service.useTool(token, { tool: "record_schedule_result", args }),
        /記録できるのは/u,
      );
      assert.equal(
        (await store.turn(occurrence.id))?.scheduleResult?.reason,
        occurrence === settled ? "already_reported" : "candidates_waiting",
      );
      assert.equal((await store.turn(current.id))?.scheduleResult, undefined);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("CO-159 a continuation work turn whose owner turn is older than a day is refused", async () => {
  const now = new Date("2026-10-30T00:05:00Z");
  const { dir, store, service } = await heldCompany({}, () => now);
  try {
    const sora = await service.hire(hireSora);
    const project = await store.addProject({
      name: "fixture",
      folder: dir,
      atlasCard: "fixture",
    });
    const waiting = waitingTurn(
      sora.id,
      "schedule-waiting",
      new Date(now.getTime() - 5 * 60_000).toISOString(),
    );
    const oldOwner = ownerReplyTurn(
      sora.id,
      "owner-old",
      new Date(now.getTime() - 25 * 60 * 60_000).toISOString(),
    );
    const current = continuedWorkTurn(
      sora.id,
      "work-old-grant",
      new Date(now.getTime() - 10_000).toISOString(),
      { projectId: project.id, grantedTurnId: oldOwner.id },
    );
    await store.saveTurn(waiting);
    await store.saveTurn(oldOwner);
    await store.saveTurn(current);
    await assert.rejects(
      service.useTool(await store.toolToken(sora.id), {
        tool: "record_schedule_result",
        args: scheduleArgs({
          reason: "published_morning",
          state: "done",
          ownerAction: false,
          outcome: "published",
          current: { posts: 1 },
          daily: { posts: 1 },
        }),
      }),
      /記録できるのは/u,
    );
    assert.equal(
      (await store.turn(waiting.id))?.scheduleResult?.reason,
      "candidates_waiting",
    );
    assert.equal((await store.turn(current.id))?.scheduleResult, undefined);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("CO-159 a work turn carried on after a plan limit from the owner's turn records the result", async () => {
  const now = new Date("2026-10-30T00:05:00Z");
  const { dir, store, service } = await heldCompany({}, () => now);
  try {
    const sora = await service.hire(hireSora);
    const project = await store.addProject({
      name: "fixture",
      folder: dir,
      atlasCard: "fixture",
    });
    const waiting = waitingTurn(
      sora.id,
      "schedule-waiting",
      new Date(now.getTime() - 5 * 60_000).toISOString(),
    );
    const ownerWork: TurnView = {
      id: "owner-work",
      employeeId: sora.id,
      status: "failed",
      said: "公開して結果を記録",
      reply: "",
      error: "利用枠の上限で止まりました。",
      startedAt: new Date(now.getTime() - 10 * 60_000).toISOString(),
      finishedAt: new Date(now.getTime() - 9 * 60_000).toISOString(),
      runId: null,
      projectId: project.id,
      granted: {
        said: "公開して結果を記録",
        at: new Date(now.getTime() - 10 * 60_000).toISOString(),
      },
    };
    assert.equal(ownersOwnTurn(ownerWork), true);
    const current = continuedWorkTurn(
      sora.id,
      "work-resumed",
      new Date(now.getTime() - 10_000).toISOString(),
      {
        projectId: project.id,
        grantedTurnId: ownerWork.id,
        resumeOf: ownerWork.id,
      },
    );
    assert.equal(ownersOwnTurn(current), false);
    await store.saveTurn(waiting);
    await store.saveTurn(ownerWork);
    await store.saveTurn(current);
    const recorded = (await service.useTool(await store.toolToken(sora.id), {
      tool: "record_schedule_result",
      args: scheduleArgs({
        reason: "published_morning",
        state: "done",
        ownerAction: false,
        outcome: "published",
        current: { posts: 1 },
        daily: { posts: 1 },
      }),
    })) as { recorded: boolean; occurrenceId?: string };
    assert.deepEqual(recorded, {
      recorded: true,
      occurrenceId: waiting.source?.occurrenceId,
    });
    assert.equal(
      (await store.turn(waiting.id))?.scheduleResult?.reason,
      "published_morning",
    );
    assert.equal((await store.turn(current.id))?.scheduleResult, undefined);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// ------------------------------------------------- the state of a turn (0129)

const STATE_REPLY = [
  "計測を足しました。",
  "",
  "くわしくはカードに。",
  "",
  "```state",
  "いま: 計測を足した",
  "次: 検索の窓を試す",
  "残り: 試す ／ テスト",
  "理由: 一番時間を食っていたから",
  "```",
].join("\n");

test("the state at the end of a reply is kept, and shown or remembered nowhere", async () => {
  const bridge = new ScriptedBridge();
  bridge.final = { text: STATE_REPLY };
  const { service, store, cleanup } = await company(bridge);
  try {
    const sora = await service.hire(hireSora);
    const { turn, done } = await service.talk(sora.id, {
      text: "ラグを\n全部 直して",
    });
    await done;
    const kept = await store.turn(turn.id);
    assert.equal(kept?.reply, "計測を足しました。\n\nくわしくはカードに。");
    assert.doesNotMatch(
      (await store.memory(sora.id)).at(-1)?.text ?? "",
      /```state|検索の窓/u,
    );
    assert.doesNotMatch(
      (await store.companyLog()).at(-1)?.text ?? "",
      /```state|検索の窓/u,
    );
    const [state] = await store.workStates();
    assert.equal(state?.id, `talk-${sora.id}`);
    assert.equal(state?.via, "block");
    assert.equal(state?.current, "計測を足した");
    assert.equal(state?.next, "検索の窓を試す");
    assert.deepEqual(state?.remaining, ["試す", "テスト"]);
    assert.equal(state?.reason, "一番時間を食っていたから");
    // The owner's words as they were said; the evidence from the record.
    assert.match(state?.goal ?? "", /^社長（[^）]+）: ラグを\n全部 直して$/u);
    assert.match(state?.evidence[0] ?? "", /^turn .+（run run-0001）$/u);

    // The room's brief asks for it and never holds it (ADR 0113).
    const room = store.roomOf(sora.id);
    const brief = await readFile(join(room, "CLAUDE.md"), "utf8");
    assert.match(brief, /```state/u);
    assert.doesNotMatch(brief, /検索の窓/u);

    // A new conversation starts from it, before a short memory.
    await store.clearSession(sora.id);
    await (
      await service.talk(sora.id, { text: "続きを" })
    ).done;
    const prompt = bridge.started.at(-1)?.prompt ?? "";
    assert.match(prompt, /^# あなたが持っている仕事の状態/u);
    assert.match(prompt, /次: 検索の窓を試す/u);
    assert.match(prompt, /理由: 一番時間を/u);
    assert.ok(
      prompt.indexOf("次: 検索の窓") < prompt.indexOf("# あなたの記憶"),
    );
    assert.equal(wordsOf(prompt), "社長: 続きを");
  } finally {
    await service.idle();
    await cleanup();
  }
});

test("a turn with no state block leaves the minimum from the records, marked not confirmed", async () => {
  const bridge = new ScriptedBridge();
  bridge.final = { text: "直しました。\n細かいことはこのあとに。" };
  const { service, store, cleanup } = await company(bridge);
  try {
    const sora = await service.hire(hireSora);
    await (
      await service.talk(sora.id, { text: "ラグを直して" })
    ).done;
    const [state] = await store.workStates();
    assert.equal(state?.via, "machine");
    assert.equal(state?.current, "（未確認）返事の頭: 直しました。");
    assert.match(state?.goal ?? "", /: ラグを直して$/u);
    await store.clearSession(sora.id);
    await (
      await service.talk(sora.id, { text: "続きを" })
    ).done;
    assert.match(
      bridge.started.at(-1)?.prompt ?? "",
      /いまの会話（id: talk-[^、]+、version 1、waiting、未確認）/u,
    );
    // One rolling state for a conversation, whatever the number of turns.
    assert.equal((await store.workStates()).length, 1);
    assert.equal((await store.workStates())[0]?.version, 2);
  } finally {
    await service.idle();
    await cleanup();
  }
});

test("a state block that reads as nothing is still not shown, and the turn counts as without one", async () => {
  const bridge = new ScriptedBridge();
  bridge.final = { text: "はい。\n\n```state\nてきとうな行\n```" };
  const { service, store, cleanup } = await company(bridge);
  try {
    const sora = await service.hire(hireSora);
    const { turn, done } = await service.talk(sora.id, { text: "おはよう" });
    await done;
    assert.equal((await store.turn(turn.id))?.reply, "はい。");
    assert.equal((await store.workStates())[0]?.via, "machine");
  } finally {
    await service.idle();
    await cleanup();
  }
});

test("a reply that is only a state block says what is being done, and is not a failure", async () => {
  const bridge = new ScriptedBridge();
  bridge.final = { text: "```state\nいま: 待っている\n次: 確かめる\n```" };
  const { service, store, cleanup } = await company(bridge);
  try {
    const sora = await service.hire(hireSora);
    const { turn, done } = await service.talk(sora.id, { text: "どう？" });
    await done;
    const kept = await store.turn(turn.id);
    assert.equal(kept?.status, "completed");
    assert.equal(kept?.reply, "待っている");
  } finally {
    await service.idle();
    await cleanup();
  }
});

test("saying nothing is next and nothing is left finishes the work", async () => {
  const bridge = new ScriptedBridge();
  bridge.final = {
    text: "終えました。\n\n```state\nいま: 終えた\n次: なし\n残り: なし\n```",
  };
  const { service, store, cleanup } = await company(bridge);
  try {
    const sora = await service.hire(hireSora);
    await (
      await service.talk(sora.id, { text: "やって" })
    ).done;
    assert.equal((await store.workStates())[0]?.status, "done");
    await store.clearSession(sora.id);
    await (
      await service.talk(sora.id, { text: "次" })
    ).done;
    assert.doesNotMatch(
      bridge.started.at(-1)?.prompt ?? "",
      /仕事の状態（ADR/u,
    );
  } finally {
    await service.idle();
    await cleanup();
  }
});

/** A company whose runs wait until opened, so a run's tools can be used. */
async function stateCompany(bridge: OpenedBridge) {
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  const store = new CompanyStore(dir);
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
    colleagueServer: {
      command: "node",
      args: ["colleague-mcp.js"],
      origin: "http://127.0.0.1:3000",
    },
  });
  return {
    store,
    service,
    cleanup: () => rm(dir, { recursive: true, force: true }),
  };
}

test("work leaves a state of its own, with the commits of its time; the same state carries through a named id", async () => {
  const bridge = new ScriptedBridge();
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  const folder = await mkdtemp(join(tmpdir(), "openceo-project-"));
  const store = new CompanyStore(dir);
  const seen: string[] = [];
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
    workFolder: {
      async changes(where) {
        seen.push(where);
        return {
          commits: ["abc1234 直した"],
          files: ["M src/a.ts", "?? src/b.ts"],
        };
      },
    },
  });
  try {
    const sora = await service.hire(hireSora);
    const project = await service.addProject({ text: `野菜カード\n${folder}` });
    bridge.final = { text: "テストを直しました。" };
    const first = await service.work(sora.id, {
      projectId: project.id,
      text: "テストを直して",
    });
    await first.done;
    await service.idle();
    assert.deepEqual(seen, [folder]);
    const state = (await store.workStates()).find((one) =>
      one.id.startsWith("run-"),
    );
    assert.equal(state?.id, `run-${first.turn.id}`);
    assert.equal(state?.via, "machine");
    assert.equal(state?.where.project, "野菜カード");
    assert.ok(state?.evidence.includes("同じ時間のコミット abc1234 直した"));
    assert.ok(
      state?.evidence.some((one) =>
        one.startsWith("作業フォルダの差分 2 件: M src/a.ts"),
      ),
    );
    assert.match(state?.done[0] ?? "", /テストを直しました。$/u);
    // The next work starts from it, told how to keep it while it runs.
    bridge.final = {
      text: `続きました。\n\n\`\`\`state\nid: ${state?.id ?? ""}\nいま: 続けた\n次: 仕上げる\n\`\`\``,
    };
    const second = await service.work(sora.id, {
      projectId: project.id,
      text: "続きをやって",
    });
    const brief = bridge.started.at(-1)?.instructions ?? "";
    assert.match(brief, /未確認/u);
    assert.match(brief, /コミットするたびに write_work_state/u);
    await second.done;
    await service.idle();
    const after = (await store.workStates()).filter((one) =>
      one.id.startsWith("run-"),
    );
    assert.equal(after.length, 1);
    assert.equal(after[0]?.via, "block");
    assert.equal(after[0]?.version, 2);
    // Its goal stays the words that first asked for it.
    assert.match(after[0]?.goal ?? "", /テストを直して/u);
    assert.doesNotMatch(after[0]?.goal ?? "", /続きをやって/u);
  } finally {
    await service.idle();
    await rm(dir, { recursive: true, force: true });
    await rm(folder, { recursive: true, force: true });
  }
});

test("a state block does not write over work somebody else holds", async () => {
  const bridge = new OpenedBridge();
  bridge.final = { status: "completed", text: "はい。" };
  const { service, store, cleanup } = await stateCompany(bridge);
  try {
    const nao = await service.hire({ ...hireSora, name: "ナオ" });
    const mitsuki = await service.hire({ ...hireSora, name: "ミツキ" });
    const talk = await service.talk(mitsuki.id, { text: "状態を残して" });
    await service.useTool(tokenOf(bridge.started.at(-1)), {
      tool: "write_work_state",
      args: {
        id: "co-104-lag",
        based_on: 0,
        title: "ラグ",
        goal: "ラグを直して",
        current: "ミツキが直している",
      },
    });
    bridge.open();
    await talk.done;
    await service.idle();
    bridge.final = {
      status: "completed",
      text: "直しました。\n\n```state\nid: co-104-lag\nいま: ナオが書き換えた\n```",
    };
    await (
      await service.talk(nao.id, { text: "ラグは？" })
    ).done;
    await service.idle();
    const states = await store.workStates();
    assert.equal(
      states.find((one) => one.id === "co-104-lag")?.current,
      "ミツキが直している",
    );
    assert.equal(
      states.find((one) => one.id === `talk-${nao.id}`)?.current,
      "ナオが書き換えた",
    );
  } finally {
    await service.idle();
    await cleanup();
  }
});

test("a state written with the tool during a turn stands; OpenCEO only adds its evidence", async () => {
  const bridge = new OpenedBridge();
  bridge.final = { status: "completed", text: "はい。" };
  const { service, store, cleanup } = await stateCompany(bridge);
  try {
    const sora = await service.hire(hireSora);
    const talk = await service.talk(sora.id, { text: "長い仕事" });
    await service.useTool(tokenOf(bridge.started.at(-1)), {
      tool: "write_work_state",
      args: {
        id: "co-110-long",
        based_on: 0,
        title: "長い仕事",
        goal: "長い仕事をして",
        current: "コミットした",
        reason: "利用枠で止まるかもしれない",
      },
    });
    bridge.open();
    await talk.done;
    await service.idle();
    const states = await store.workStates();
    assert.equal(states.length, 1);
    const [state] = states;
    assert.equal(state?.id, "co-110-long");
    assert.equal(state?.current, "コミットした");
    assert.equal(state?.reason, "利用枠で止まるかもしれない");
    assert.equal(state?.via, undefined);
    assert.equal(state?.version, 2);
    assert.match(state?.evidence[0] ?? "", /^turn /u);
  } finally {
    await service.idle();
    await cleanup();
  }
});

test("the child's room writes no state, and is not asked for one", async () => {
  const bridge = new ScriptedBridge();
  bridge.final = { text: "できたよ。\n\n```state\nいま: 作った\n```" };
  const { service, store, profile, cleanup } = await childCompany(bridge);
  try {
    const { turn, done } = await service.talk(profile.id, { text: "作って" });
    await done;
    assert.deepEqual(await store.workStates(), []);
    assert.match((await store.turn(turn.id))?.reply ?? "", /```state/u);
    const brief = await readFile(
      join(store.roomOf(profile.id), "CLAUDE.md"),
      "utf8",
    );
    assert.doesNotMatch(brief, /state/u);
  } finally {
    await service.idle();
    await cleanup();
  }
});

test("how a conversation goes on is the owner's to set; the default carries on", async () => {
  const bridge = new ScriptedBridge();
  bridge.final = { text: "はい。" };
  const { service, store, cleanup } = await company(bridge);
  try {
    const sora = await service.hire(hireSora);
    const row = async () =>
      (await service.permissionsView()).employees.find(
        (one) => one.id === sora.id,
      );
    assert.equal((await row())?.conversation, "continue");
    await (
      await service.talk(sora.id, { text: "一" })
    ).done;
    await (
      await service.talk(sora.id, { text: "二" })
    ).done;
    assert.equal(bridge.started.at(-1)?.sessionMode, "resume");

    await assert.rejects(
      service.setPermission(
        { employeeId: sora.id, permission: "conversation", value: "state" },
        "PC",
      ),
      /続ける・増えたら新しく・毎回新しく/u,
    );
    await service.setPermission(
      { employeeId: sora.id, permission: "conversation", value: "fresh" },
      "PC",
    );
    assert.equal((await row())?.conversation, "fresh");
    await (
      await service.talk(sora.id, { text: "三" })
    ).done;
    await (
      await service.talk(sora.id, { text: "四" })
    ).done;
    assert.equal(bridge.started.at(-1)?.sessionMode, "new");
    assert.match(
      await readFile(join(store.roomOf(sora.id), "CLAUDE.md"), "utf8"),
      /会話の続け方: 毎回新しく/u,
    );
  } finally {
    await service.idle();
    await cleanup();
  }
});

test("a conversation under `grown` begins again once its calls read past the limit", async () => {
  const bridge = new ScriptedBridge();
  const { service, cleanup } = await company(bridge);
  try {
    const sora = await service.hire(hireSora);
    await service.setPermission(
      { employeeId: sora.id, permission: "conversation", value: "grown" },
      "PC",
    );
    const said = (input: number): Omit<RunEvent, "sequence">[] => [
      { kind: "message_completed", text: "はい。" },
      {
        kind: "usage_updated",
        usage: {
          inputTokens: input,
          outputTokens: 1,
          totalTokens: input + 1,
          calls: 1,
        },
      } as Omit<RunEvent, "sequence">,
      { kind: "lifecycle", status: "completed" },
    ];
    bridge.final = { text: "はい。" };
    bridge.events = said(60_000);
    await (
      await service.talk(sora.id, { text: "一" })
    ).done;
    bridge.events = said(70_000);
    await (
      await service.talk(sora.id, { text: "二" })
    ).done;
    assert.equal(bridge.started.at(-1)?.sessionMode, "resume");
    bridge.events = said(90_000);
    await (
      await service.talk(sora.id, { text: "三" })
    ).done;
    assert.equal(bridge.started.at(-1)?.sessionMode, "resume");
    await (
      await service.talk(sora.id, { text: "四" })
    ).done;
    assert.equal(bridge.started.at(-1)?.sessionMode, "new");
  } finally {
    await service.idle();
    await cleanup();
  }
});

test("every ended turn is measured once, counts and ids only, and set side by side", async () => {
  const bridge = new ScriptedBridge();
  bridge.final = { text: STATE_REPLY };
  const { service, store, cleanup } = await company(bridge);
  try {
    const sora = await service.hire(hireSora);
    const { turn, done } = await service.talk(sora.id, { text: "秘密の言葉" });
    await done;
    await service.idle();
    bridge.final = { text: "はい。" };
    await (
      await service.talk(sora.id, { text: "次" })
    ).done;
    await service.idle();
    const measures = await store.turnMeasures();
    assert.equal(measures.length, 2);
    assert.equal(measures[0]?.turnId, turn.id);
    assert.equal(measures[0]?.mode, "continue");
    assert.equal(measures[0]?.outcome, "completed");
    assert.equal(measures[0]?.stateWay, "block");
    assert.equal(measures[1]?.stateWay, "machine");
    assert.doesNotMatch(
      JSON.stringify(measures),
      /秘密の言葉|計測を足しました/u,
    );
    const { comparison } = await service.permissionsView();
    const talk = comparison.figures.find((one) => one.group === "continue");
    assert.equal(talk?.turns, 2);
    assert.equal(talk?.completed, 2);
    assert.equal(talk?.stateBlock, 1);
    assert.equal(talk?.stateMachine, 1);
    assert.equal(talk?.employees, 1);
  } finally {
    await service.idle();
    await cleanup();
  }
});

test("CO-145 the work graph and learning candidate tools are gone, and the file they kept is left as it was (ADR 0157)", async () => {
  const { bridge, store, service, cleanup } = await talkingCompany();
  try {
    const leader = await service.hire(hireSora);
    const conversation = await service.talk(leader.id, { text: "おはよう" });
    await conversation.done;
    const token = tokenOf(bridge.started[0]);
    const kept = join(store.dataDir, "coordination.json");
    const before = JSON.stringify({
      schemaVersion: 1,
      graphs: [],
      episodes: [],
      candidates: [],
      cursor: 0,
    });
    await writeFile(kept, before, "utf8");
    for (const tool of [
      "create_work_graph",
      "read_work_graph",
      "advance_work_graph",
      "check_work_graph_node",
      "link_work_graph_run",
      "write_learning_candidate",
      "read_learning_batch",
      "promote_learning_candidate",
      "retire_learning_candidate",
    ])
      await assert.rejects(
        service.useTool(token, { tool, args: {} }),
        /そんな道具はありません/u,
      );
    const project = await mkdtemp(join(tmpdir(), "openceo-no-graph-"));
    try {
      await service.addProject({ text: `No graph\n${project}` });
      await service.assignWork(token, {
        name: leader.name,
        project: "No graph",
        request: "片付けて",
      });
      await service.idle();
    } finally {
      await rm(project, { recursive: true, force: true });
    }
    assert.equal(await readFile(kept, "utf8"), before);
  } finally {
    await cleanup();
  }
});

// ------------------------------------------- stalled work starts (ADR 0155)

/** Lets every held run go until nothing is left running. */
async function drainHeld(
  bridge: HeldBridge,
  service: CompanyService,
): Promise<void> {
  let idle = false;
  const settled = service.idle().then(() => {
    idle = true;
  });
  while (!idle) {
    bridge.release();
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  await settled;
}

test("work given to oneself in the middle of work starts when that work ends, and what waited for them is said after it (ADR 0155)", async () => {
  const { bridge, dir, store, service } = await heldCompany();
  try {
    const riku = await service.hire({ ...hireSora, name: "リク" });
    const project = await store.addProject({
      name: "r10",
      folder: dir,
      atlasCard: "R10",
    });
    const slot = await service.work(riku.id, {
      projectId: project.id,
      text: "13時の枠で note を8本出して",
    });
    const token = tokenOf(bridge.started[0]);
    const given = (await service.useTool(token, {
      tool: "assign_work",
      args: { name: "リク", project: "r10", request: "8本の公開の続き" },
    })) as { answered: boolean };
    assert.equal(given.answered, true);
    // Words for them while they work wait for them, as before.
    const kept = await service.talk(riku.id, { text: "R10 は空いた？" });
    assert.equal(kept.turn.queued, true);
    bridge.release();
    await slot.done;
    // The work they gave themselves starts first, in the project's folder,
    // with the words the slot had.
    for (let tries = 0; tries < 400 && bridge.started.length < 2; tries += 1)
      await new Promise((resolve) => setTimeout(resolve, 5));
    assert.match(bridge.started[1]?.prompt ?? "", /8本の公開の続き/u);
    assert.equal(bridge.started[1]?.workspace, dir);
    const carried = await store.latestTurn(riku.id);
    assert.equal(carried?.projectId, project.id);
    assert.equal(carried?.granted?.said, "13時の枠で note を8本出して");
    // Then the words that waited.
    await drainHeld(bridge, service);
    assert.match(bridge.started.at(-1)?.prompt ?? "", /R10 は空いた？/u);
    assert.equal((await store.queue()).length, 0);
  } finally {
    bridge.release();
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});

test("work given to oneself after the turn has ended (a run woken by its background task) is kept and started when they are free (ADR 0155)", async () => {
  const { bridge, store, service, cleanup } = await talkingCompany();
  const folder = await mkdtemp(join(tmpdir(), "openceo-project-"));
  try {
    const riku = await service.hire({ ...hireSora, name: "リク" });
    const project = await store.addProject({
      name: "r10",
      folder,
      atlasCard: "R10",
    });
    const slot = await service.work(riku.id, {
      projectId: project.id,
      text: "13時の枠で note を8本出して",
    });
    await slot.done;
    await service.idle();
    assert.equal(bridge.started.length, 1);
    // The same run, woken after its turn ended, gives itself the rest.
    const given = (await service.useTool(tokenOf(bridge.started[0]), {
      tool: "assign_work",
      args: { name: "リク", project: "r10", request: "8本の公開の続き" },
    })) as { answered: boolean; reply: string };
    assert.equal(given.answered, true);
    assert.match(given.reply, /手が空きしだい/u);
    const queue = await store.queue();
    assert.equal(queue.length, 1);
    assert.equal(queue[0]?.workProjectId, project.id);
    // Not under the old run that is still answering: on the next look.
    assert.equal(bridge.started.length, 1);
    assert.equal(await service.deliverWaiting(), 1);
    await service.idle();
    assert.equal(bridge.started.length, 2);
    assert.match(bridge.started[1]?.prompt ?? "", /8本の公開の続き/u);
    assert.equal(bridge.started[1]?.workspace, folder);
    const carried = await store.latestTurn(riku.id);
    assert.equal(carried?.projectId, project.id);
    // The approval the slot had goes with it: it is the same work.
    assert.equal(carried?.granted?.said, "13時の枠で note を8本出して");
    assert.equal(carried?.source?.parentTurnId, slot.turn.id);
  } finally {
    await cleanup();
    await rm(folder, { recursive: true, force: true });
  }
});

test("a freed foundation tells everybody who waited, and one left by work that ended is given back (ADR 0155)", async () => {
  const { bridge, dir, store, service } = await heldCompany();
  try {
    const hikari = await service.hire({ ...hireSora, name: "ヒカリ" });
    const riku = await service.hire({ ...hireSora, name: "リク" });
    const sui = await service.hire({ ...hireSora, name: "スイ" });
    const r10 = await store.addProject({
      name: "r10",
      folder: dir,
      atlasCard: "R10",
    });
    await service.setProjectShared({ projectId: r10.id, shared: true });
    await service.setProjectShared({ projectId: r10.id, oneAtATime: true });
    const hikariTalk = await service.talk(hikari.id, { text: "X に出して" });
    const rikuWork = await service.work(riku.id, {
      projectId: r10.id,
      text: "選定して",
    });
    const suiWork = await service.work(sui.id, {
      projectId: r10.id,
      text: "投稿して",
    });
    const [hikariToken, rikuToken, suiToken] = bridge.started.map(tokenOf);
    const reserve = (token: string | undefined) =>
      service.useTool(token ?? "", {
        tool: "reserve_foundation",
        args: { project: "r10" },
      }) as Promise<{ granted: boolean }>;
    assert.equal((await reserve(hikariToken)).granted, true);
    assert.equal((await reserve(rikuToken)).granted, false);
    assert.equal((await reserve(suiToken)).granted, false);
    await service.useTool(hikariToken ?? "", {
      tool: "release_foundation",
      args: { project: "r10" },
    });
    // Both are told, not only the one who waited longest.
    const told = (await store.queue()).filter((one) =>
      /「r10」が空きました/u.test(one.text),
    );
    assert.deepEqual(
      told.map((one) => one.to).sort(),
      [riku.id, sui.id].sort(),
    );
    assert.deepEqual((await store.foundations()).waits, []);
    bridge.release();
    await hikariTalk.done;
    await drainHeld(bridge, service);
    await rikuWork.done;
    await suiWork.done;

    // A turn left by a run that ended without giving it back (OpenCEO or
    // the PC stopped): whoever waits is told on the next look.
    await store.saveFoundations({
      holds: [
        {
          projectId: r10.id,
          employeeId: hikari.id,
          turnId: hikariTalk.turn.id,
          at: "2026-12-12T11:56:27.000Z",
        },
      ],
      waits: [
        {
          projectId: r10.id,
          employeeId: riku.id,
          at: "2026-12-12T12:01:31.000Z",
        },
      ],
    });
    const before = bridge.started.length;
    assert.equal(await service.tendFoundations(), 1);
    assert.deepEqual(await store.foundations(), { holds: [], waits: [] });
    for (
      let tries = 0;
      tries < 400 && bridge.started.length === before;
      tries += 1
    )
      await new Promise((resolve) => setTimeout(resolve, 5));
    assert.match(bridge.started.at(-1)?.prompt ?? "", /「r10」が空きました/u);
    // Nobody waiting, nothing to do.
    await drainHeld(bridge, service);
    assert.equal(await service.tendFoundations(), 0);
  } finally {
    bridge.release();
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});

test("repeats and once are counted apart: a day full of repeats still leaves room for a check later (ADR 0155)", async () => {
  const clock = new Date("2026-12-12T12:00:00.000Z").getTime();
  const { bridge, dir, service } = await heldCompany({}, () => new Date(clock));
  try {
    const riku = await service.hire({ ...hireSora, name: "リク" });
    const asked = await service.talk(riku.id, { text: "毎日の枠を作って" });
    const token = tokenOf(bridge.started[0]);
    const book = (args: Record<string, unknown>) =>
      service.useTool(token, { tool: "schedule_later", args }) as Promise<{
        scheduled: boolean;
        reason?: string;
      }>;
    for (const time of ["03:00", "07:30", "13:00", "19:00", "21:00"]) {
      assert.equal(
        (await book({ text: `枠 ${time}`, repeat: `毎日 ${time}` })).scheduled,
        true,
      );
    }
    const sixth = await book({ text: "枠 23:00", repeat: "毎日 23:00" });
    assert.equal(sixth.scheduled, false);
    assert.match(sixth.reason ?? "", /繰り返しの予定は1人5件まで/u);
    // A once still fits: R10 was busy, look again later.
    assert.equal(
      (await book({ text: "選定の続きを見る", after_minutes: 45 })).scheduled,
      true,
    );
    for (let one = 0; one < 4; one += 1)
      await book({ text: `確認 ${String(one)}`, after_minutes: 60 + one });
    const tooMany = await book({ text: "もう一つ", after_minutes: 90 });
    assert.equal(tooMany.scheduled, false);
    assert.match(tooMany.reason ?? "", /一度きりの予約は1人5件まで/u);
    bridge.release();
    await asked.done;
  } finally {
    bridge.release();
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});

test("a run is offered the tools and brief its role uses (CO-139)", async () => {
  const { bridge, store, service, cleanup } = await talkingCompany();
  try {
    const sora = await service.hire(hireSora);
    const ken = await store.hire({
      name: "ケン",
      look: "look-a",
      agency: "deepseek-api",
      tool: "claude-code",
      model: "",
      effort: "",
    });
    await service.saveTeams({
      basedOn: "",
      teams: [
        { name: "開発チーム", members: [sora.id, ken.id], leaders: [ken.id] },
      ],
    });
    const offOf = (index: number) =>
      (
        bridge.started[index]?.extraMcpServers?.[0]?.env["OPENCEO_TOOLS_OFF"] ??
        ""
      ).split(",");

    // A member who does not post: neither the company-shaping tools nor
    // Publisher's, and no Publisher paragraph in the room's brief.
    await (
      await service.talk(sora.id, { text: "おはよう" })
    ).done;
    const member = offOf(0);
    assert.ok(member.includes("set_team"));
    assert.ok(member.includes("hire_colleague"));
    assert.ok(member.includes("add_project"));
    assert.ok(member.includes("publisher_publish"));
    assert.ok(
      !member.includes("assign_work"),
      "everybody gives work to themselves",
    );
    const room = await readFile(
      join(store.roomOf(sora.id), "CLAUDE.md"),
      "utf8",
    );
    assert.doesNotMatch(room, /^# Publisher/mu);

    // Allowed to post: Publisher's tools and paragraph come back.
    await store.savePostingLevel(sora.id, {
      level: "ask",
      setAt: "2026-12-14T00:00:00.000Z",
      setFrom: "PC",
    });
    await (
      await service.talk(sora.id, { text: "投稿の話" })
    ).done;
    const posting = offOf(1);
    assert.ok(!posting.includes("publisher_publish"));
    assert.ok(posting.includes("set_team"), "still not a leader");
    const after = await readFile(
      join(store.roomOf(sora.id), "CLAUDE.md"),
      "utf8",
    );
    assert.match(after, /^# Publisher/mu);

    // The leader shapes the company; not posting, Publisher's stay off.
    await (
      await service.talk(ken.id, { text: "おはよう" })
    ).done;
    const leader = offOf(2);
    assert.ok(!leader.includes("set_team"));
    assert.ok(!leader.includes("hire_colleague"));
    assert.ok(leader.includes("publisher_publish"));
  } finally {
    await cleanup();
  }
});

// ------------------------------------- what the tools can do (ADR 0163)

/** A bridge whose report of the tools and models the test changes. */
class ToolkitBridge extends ScriptedBridge {
  extraModel = false;
  private readonly listing = new ModelBridge();
  async modelOptions() {
    const listed = await this.listing.modelOptions();
    const plan: {
      model: string;
      label: string;
      vendor: string;
      efforts: string[];
    }[] = listed.claudePlan.map((one) => ({
      ...one,
      efforts: [...one.efforts],
    }));
    if (this.extraModel) {
      plan.push({
        model: "claude-fable-5-2",
        label: "Claude Fable 5.2",
        vendor: "anthropic",
        efforts: ["low", "high"],
      });
    }
    return { ...listed, claudePlan: plan };
  }
}

test("each start says once what the tools can do that they could not before (ADR 0163)", async () => {
  const bridge = new ToolkitBridge();
  bridge.capabilityList = [
    {
      provider: "claude",
      route: "claude-stream-json",
      available: true,
      reason: "",
      version: "2.1.340",
      supports: ["streaming"],
      tools: ["Bash", "mcp__openceo__assign_work"],
      permissionModes: ["default"],
    },
  ];
  const { dir, store, service, cleanup } = await company(bridge);
  try {
    let help: Record<string, string[]> = { claude: ["--print"] };
    // The bridge is down at first: nothing is kept, and it is tried again.
    bridge.unreachable = true;
    assert.equal(await service.checkToolkit(), null);
    assert.equal(await store.companyRecord("toolkit"), null);
    bridge.unreachable = false;
    // The first start only writes down what there is.
    const first = new CompanyService({
      store,
      bridge,
      constitution: "",
      settleMs: 1,
      cliOptions: { read: async () => help },
    });
    assert.deepEqual(await first.checkToolkit(), []);
    // Once a start.
    assert.deepEqual(await first.checkToolkit(), []);
    assert.equal(
      (await store.companyLog()).filter((one) => one.from === "openceo").length,
      0,
    );
    // Claude Code was updated, and a model came to the plan.
    bridge.capabilityList = [
      {
        ...bridge.capabilityList[0]!,
        version: "2.1.341",
        tools: ["Bash", "Monitor", "mcp__openceo__assign_work"],
      },
    ];
    bridge.extraModel = true;
    help = { claude: ["--print", "--allow-account-switch"] };
    const next = new CompanyService({
      store: new CompanyStore(dir),
      bridge,
      constitution: "",
      settleMs: 1,
      cliOptions: { read: async () => help },
    });
    const lines = (await next.checkToolkit()) ?? [];
    assert.deepEqual(lines, [
      "Claude Code が 2.1.340 から 2.1.341 になりました",
      "Claude Code の新しい道具: Monitor",
      "Claude Code の新しいオプション: --allow-account-switch",
      "Anthropic（月額プラン）の新しいモデル: claude-fable-5-2（本気度 high・low）",
    ]);
    const said = (await store.companyLog()).filter(
      (one) => one.from === "openceo",
    );
    assert.equal(said.length, 1);
    assert.equal(said[0]?.to, "owner");
    assert.match(said[0]?.text ?? "", /起動時の点検/u);
    assert.match(said[0]?.text ?? "", /・Claude Code の新しい道具: Monitor/u);
  } finally {
    await cleanup();
  }
});

test("a session Claude Code will not continue on this sign-in is begun again, and the owner is told (ADR 0163)", async () => {
  // As Claude Code 2.1.341 words it in print mode.
  const bridge = new LostSessionBridge(
    "Nothing was sent: this session can't continue on your current sign-in. To continue it here, sign in again with the account or API key it began with. To keep your current sign-in, start a new session.",
  );
  const { service, store, cleanup } = await company(bridge);
  try {
    const sora = await service.hire(hireSora);
    await (
      await service.talk(sora.id, { text: "おはよう" })
    ).done;
    const second = await service.talk(sora.id, { text: "元気？" });
    await second.done;
    assert.deepEqual(
      bridge.started.map((one) => one.sessionMode),
      ["new", "resume", "new"],
    );
    assert.equal((await store.turn(second.turn.id))?.reply, "はい。");
    const told = (await store.companyLog()).filter(
      (one) => one.from === "openceo" && one.to === "owner",
    );
    assert.equal(told.length, 1);
    assert.match(told[0]?.text ?? "", /別のアカウントか API キー/u);
  } finally {
    await cleanup();
  }
});

test("linked directory survives owner saves and management renames", async () => {
  const { service, cleanup } = await company(new ScriptedBridge());
  try {
    const person = await service.hire(hireSora);
    const initial = await service.orgTable();
    const { table } = await service.saveOrgTable({
      table: initial.table,
      basedOn: "",
      syncDirectory: true,
    });
    const r = table.rows.findIndex((row) => row.link === person.id + ":");
    assert.ok(r > 0);
    const k = r + ",1";
    const changed = await service.saveOrgTable({
      table: { ...table, cells: { ...table.cells, [k]: { text: "Birch" } } },
      basedOn: table.updatedAt,
    });
    assert.equal(
      (await service.teams()).employees.find((p) => p.id === person.id)?.name,
      "Birch",
    );
    await service.rename(person.id, { name: "Cedar" });
    assert.equal((await service.orgTable()).table.cells[k]?.text, "Cedar");
    await assert.rejects(
      service.saveOrgTable({ table, basedOn: changed.table.updatedAt }),
      ServiceRefusal,
    );
  } finally {
    await cleanup();
  }
});

test("owner reviews existing rows before linking and stale reviews never save", async () => {
  const { service, cleanup } = await company(new ScriptedBridge());
  try {
    const person = await service.hire(hireSora);
    const initial = (await service.orgTable()).table;
    const r = initial.rows.length;
    const k = r + ",1";
    const { table } = await service.saveOrgTable({
      basedOn: "",
      table: {
        ...initial,
        rows: [...initial.rows, {}],
        cells: { ...initial.cells, [k]: { text: "ソラ", bold: true } },
      },
    });
    const request = {
      basedOn: table.updatedAt,
      details: String(r + 1),
      formal: "",
    };
    for (const details of [
      "",
      "0",
      "1-999",
      "a",
      request.details + "," + request.details,
    ])
      await assert.rejects(
        service.linkOrgRows({ ...request, details }),
        ServiceRefusal,
      );
    await assert.rejects(
      service.linkOrgRows({ ...request, formal: request.details }),
      ServiceRefusal,
    );
    const { review } = await service.linkOrgRows(request);
    assert.deepEqual((await service.orgTable()).table, table);
    await service.rename(person.id, { name: "Cedar" });
    await assert.rejects(
      service.linkOrgRows({ ...request, review }),
      ServiceRefusal,
    );
    await service.rename(person.id, { name: "ソラ" });
    await service.hire({ ...hireSora, name: "Birch" });
    await assert.rejects(
      service.linkOrgRows({ ...request, review }),
      ServiceRefusal,
    );
    assert.deepEqual((await service.orgTable()).table, table);
    const fresh = await service.linkOrgRows(request);
    const result = await service.linkOrgRows({
      ...request,
      review: fresh.review,
    });
    assert.deepEqual(result.table.cells, fresh.table.cells);
    assert.deepEqual(result.table.cells[k], table.cells[k]);
    await assert.rejects(
      service.linkOrgRows({ ...request, review: fresh.review }),
      ServiceRefusal,
    );
    await service.rename(person.id, { name: "Cedar" });
    const reloaded = (await service.orgTable()).table;
    assert.equal(reloaded.cells[k]?.text, "Cedar");
    assert.ok(reloaded.rows[r]?.link?.includes(person.id));
    await service.saveOrgTable({
      basedOn: reloaded.updatedAt,
      table: {
        ...reloaded,
        cells: { ...reloaded.cells, [k]: { text: "Ash" } },
      },
    });
    assert.equal(
      (await service.teams()).employees.find((p) => p.id === person.id)?.name,
      "Ash",
    );
  } finally {
    await cleanup();
  }
});

test("a decision is asked with its context and once, answered once, withdrawn when settled, and shown on its own page (ADR 0171)", async () => {
  const bridge = new ScriptedBridge();
  bridge.events = [
    { kind: "message_completed", text: "了解しました。進めます。" },
    { kind: "lifecycle", status: "completed" },
  ];
  bridge.final = { status: "completed", text: "了解しました。進めます。" };
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  const folder = await mkdtemp(join(tmpdir(), "openceo-project-"));
  const store = new CompanyStore(dir);
  let at = new Date("2026-12-16T02:00:00.000Z");
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
    now: () => at,
    timeZone: "Asia/Tokyo",
  });
  try {
    const worker = await service.hire({ ...hireSora, name: "ワーカー" });
    const other = await service.hire({ ...hireSora, name: "ほか" });
    await store.addProject({
      name: "例のプロジェクト",
      folder,
      atlasCard: "例",
    });
    const token = await store.toolToken(worker.id);
    const otherToken = await store.toolToken(other.id);
    const room = store.roomOf(worker.id);
    await mkdir(room, { recursive: true });
    const before = join(room, "before.png");
    const bytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47]);
    await writeFile(before, bytes);
    const background =
      "見出しの案が2つあり、どちらで公開するかで記事の印象が変わります。今日の夕方に公開したいので、いま決めたいです。";
    const context = {
      project: "例のプロジェクト",
      background,
      recommend_reason: "見出しが短く読みやすいため",
      needs_owner_approval: false,
    };
    // Without what the owner needs to decide it, refused before the desk.
    const bare = (await service.useTool(token, {
      tool: "ask_owner",
      args: {
        question: "見出しはどちらにしますか？",
        options: ["案A", "案B"],
        default: "案A",
      },
    })) as { asked: boolean; reply: string };
    assert.equal(bare.asked, false);
    assert.match(bare.reply, /project に/u);
    assert.match(bare.reply, /準備してから/u);
    const noImage = (await service.useTool(token, {
      tool: "ask_owner",
      args: {
        ...context,
        question: "見出しはどちらにしますか？",
        options: ["案A", "案B"],
        default: "案A",
        effects: ["案Aの見出しで公開します", "案Bの見出しで公開します"],
        recommend: "案A",
      },
    })) as { asked: boolean; reply: string };
    assert.equal(noImage.asked, false);
    assert.match(noImage.reply, /images に、判断に要る画面の絵/u);
    const askArgs = {
      ...context,
      question: "見出しはどちらにしますか？",
      options: ["案A", "案B"],
      default: "案A",
      effects: ["案Aの見出しで公開します", "案Bの見出しで公開します"],
      recommend: "案A",
      images: [before],
      deadline_minutes: 120,
    };
    const asked = (await service.useTool(token, {
      tool: "ask_owner",
      args: askArgs,
    })) as { asked: boolean; id: string };
    assert.equal(asked.asked, true);
    // The same question again: not asked twice; the open one is returned.
    const twice = (await service.useTool(token, {
      tool: "ask_owner",
      args: askArgs,
    })) as { asked: boolean; id: string; reply: string };
    assert.equal(twice.asked, false);
    assert.equal(twice.id, asked.id);
    assert.match(twice.reply, /もう出しています/u);

    const view = await service.view();
    assert.deepEqual(
      view.decisions?.map((one) => [
        one.question,
        one.project,
        one.background,
        one.recommend,
        one.images,
      ]),
      [["見出しはどちらにしますか？", "例のプロジェクト", background, 0, 1]],
    );
    assert.ok(
      attentionCalls(view).some(
        (one) => one.kind === "decision" && one.project === "例のプロジェクト",
      ),
    );

    // Its page: context, the effects, the recommendation, the picture and
    // the buttons (ADR 0171).
    const page = await service.reportPage(asked.id, "");
    assert.equal(page.status, 200);
    assert.equal(page.type, "text/html; charset=utf-8");
    const html = String(page.body);
    assert.match(html, /例のプロジェクト/u);
    assert.match(html, /見出しの案が2つあり/u);
    assert.match(html, /おすすめ: 見出しが短く読みやすいため/u);
    assert.match(html, /案Aの見出しで公開します/u);
    assert.match(html, new RegExp(`data-openceo-decision="${asked.id}"`, "u"));
    assert.match(html, /data-openceo-option="0"/u);
    assert.match(html, new RegExp(`src="image/${asked.id}/0"`, "u"));
    const picture = await service.reportPage(asked.id, `image/${asked.id}/0`);
    assert.equal(picture.status, 200);
    assert.equal(picture.type, "image/png");
    assert.deepEqual(picture.body, bytes);
    assert.equal((await service.reportPage(asked.id, "elsewhere")).status, 404);

    // Another question of the same employee on the same project is on the
    // same page; another employee's or another project's is not.
    const rest: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(askArgs))
      if (key !== "images" && key !== "deadline_minutes") rest[key] = value;
    const sibling = (await service.useTool(token, {
      tool: "ask_owner",
      args: {
        ...rest,
        question: "公開の時刻は何時にしますか？",
        options: ["18時", "21時"],
        default: "18時",
        effects: ["18時に公開します", "21時に公開します"],
        recommend: "18時",
        no_image_reason: "時刻だけの話で、画面の見た目には関係しないため",
      },
    })) as { asked: boolean; id: string };
    assert.equal(sibling.asked, true);
    const otherAsked = (await service.useTool(otherToken, {
      tool: "ask_owner",
      args: {
        ...rest,
        question: "別の社員の問いを出しますか？",
        options: ["はい", "いいえ"],
        default: "いいえ",
        effects: ["出します", "出しません"],
        recommend: "はい",
        no_image_reason: "進め方だけの判断で画面に関係しないため",
      },
    })) as { asked: boolean; id: string };
    assert.equal(otherAsked.asked, true);
    const elsewhere = (await service.useTool(token, {
      tool: "ask_owner",
      args: {
        ...rest,
        project: "別のプロジェクト",
        question: "別のプロジェクトの問いを出しますか？",
        options: ["はい", "いいえ"],
        default: "いいえ",
        effects: ["出します", "出しません"],
        recommend: "はい",
        no_image_reason: "進め方だけの判断で画面に関係しないため",
      },
    })) as { asked: boolean; id: string };
    assert.equal(elsewhere.asked, true);
    const withSibling = String((await service.reportPage(asked.id, "")).body);
    assert.match(withSibling, /見出しはどちらにしますか？/u);
    assert.match(withSibling, /公開の時刻は何時にしますか？/u);
    assert.doesNotMatch(withSibling, /別の社員の問いを出しますか/u);
    assert.doesNotMatch(withSibling, /別のプロジェクトの問いを出しますか/u);

    // Pressing the answer reaches the employee once, as the owner's words,
    // with when it was asked so later words of the owner stand over it.
    at = new Date(at.getTime() + 60_000);
    await service.answerDecision(asked.id, { option: 0 });
    await service.idle();
    const answersOf = async () =>
      (await store.turnsOf(worker.id)).filter((one) =>
        one.said.startsWith("社長の答え"),
      );
    assert.equal((await answersOf()).length, 1);
    const answerTurn = (await answersOf())[0]!;
    assert.equal(answerTurn.source?.origin, "owner");
    assert.equal(answerTurn.source?.answerTo, `decision:${asked.id}`);
    assert.match(answerTurn.said, /この問いは/u);
    assert.match(answerTurn.said, /新しいほうの社長の言葉に従ってください/u);
    // Pressed again: quiet, no error and no second message.
    await service.answerDecision(asked.id, { option: 1 });
    await service.idle();
    assert.equal((await answersOf()).length, 1);
    const kept = (await store.companyRecord("decisions")) as {
      decisions: { id: string; status: string; answer?: number }[];
    };
    assert.equal(kept.decisions.find((one) => one.id === asked.id)?.answer, 0);
    assert.ok(
      !(await service.view()).decisions?.some((one) => one.id === asked.id),
    );

    // Asked again after it was answered: the answer already given is returned.
    const answeredAgain = (await service.useTool(token, {
      tool: "ask_owner",
      args: askArgs,
    })) as { asked: boolean; id: string; reply: string };
    assert.equal(answeredAgain.asked, false);
    assert.equal(answeredAgain.id, asked.id);
    assert.match(answeredAgain.reply, /もう「案A」と答えています/u);

    // Withdrawn when the owner settled it elsewhere (ADR 0171).
    const withdrawn = (await service.useTool(token, {
      tool: "withdraw_decision",
      args: {
        id: sibling.id,
        reason: "社長が会話で18時にすると決めました",
      },
    })) as { withdrawn: boolean; reply: string };
    assert.equal(withdrawn.withdrawn, true);
    const after = (await store.companyRecord("decisions")) as {
      decisions: { id: string; status: string; withdrawnWhy?: string }[];
    };
    const gone = after.decisions.find((one) => one.id === sibling.id);
    assert.equal(gone?.status, "withdrawn");
    assert.equal(gone?.withdrawnWhy, "社長が会話で18時にすると決めました");
    assert.ok(
      !(await service.view()).decisions?.some((one) => one.id === sibling.id),
    );
    // A withdrawn question may be asked again, as a new one.
    const fresh = (await service.useTool(token, {
      tool: "ask_owner",
      args: {
        ...rest,
        question: "公開の時刻は何時にしますか？",
        options: ["18時", "21時"],
        default: "18時",
        effects: ["18時に公開します", "21時に公開します"],
        recommend: "18時",
        no_image_reason: "時刻だけの話で、画面の見た目には関係しないため",
      },
    })) as { asked: boolean; id: string };
    assert.equal(fresh.asked, true);
    assert.notEqual(fresh.id, sibling.id);
  } finally {
    await service.idle().catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
    await rm(folder, { recursive: true, force: true });
  }
});

test("what would call the owner is sorted first: the rule keeps settled runs, the secretary passes, keeps or returns, and the kept list stays readable (ADR 0171)", async () => {
  const bridge = new ScriptedBridge();
  bridge.events = [
    { kind: "message_completed", text: "仕分けました。" },
    { kind: "lifecycle", status: "completed" },
  ];
  bridge.final = { status: "completed", text: "仕分けました。" };
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  const folder = await mkdtemp(join(tmpdir(), "openceo-project-"));
  const store = new CompanyStore(dir);
  let at = new Date("2026-12-16T01:00:00.000Z");
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
    now: () => at,
    timeZone: "Asia/Tokyo",
    colleagueServer: {
      command: "node",
      args: ["colleague-mcp.js"],
      origin: "http://127.0.0.1:3000",
    },
  });
  try {
    const koharu = await service.hire({ ...hireSora, name: "コハル" });
    const worker = await service.hire({ ...hireSora, name: "ワーカー" });
    await service.saveTeams({
      basedOn: "",
      teams: [
        { name: "秘書チーム", members: [koharu.id], leaders: [koharu.id] },
      ],
    });
    await store.addProject({
      name: "例のプロジェクト",
      folder,
      atlasCard: "例",
    });
    // Sorting begins when the record is first read.
    await service.view();
    at = new Date(at.getTime() + 60_000);
    const workerToken = await store.toolToken(worker.id);
    const koharuToken = await store.toolToken(koharu.id);
    const result = (ownerAction: boolean) => ({
      reason: "none",
      state: "ok",
      ownerAction,
      outcome: "none",
      current: { posts: 0 },
      daily: { posts: 2 },
      date: "2026-12-16",
      timeZone: "Asia/Tokyo",
      observedAt: at.toISOString(),
      evidence: "the record",
    });
    await store.saveTurn({
      id: "t-sked",
      employeeId: worker.id,
      status: "completed",
      said: "（予約していたこと）朝の確認",
      reply: "変化はありませんでした。",
      error: "",
      startedAt: at.toISOString(),
      finishedAt: at.toISOString(),
      runId: "r-sked",
      source: {
        origin: "schedule",
        scheduleId: "s1",
        occurrenceId: "o1",
        scheduledAt: at.toISOString(),
      },
      scheduleResult: result(false),
    });
    await store.saveTurn({
      id: "t-acknow",
      employeeId: worker.id,
      status: "completed",
      said: "社長の答え（あなたの質問「…」に）: 進める",
      reply: "受け取りました。進めます。",
      error: "",
      startedAt: at.toISOString(),
      finishedAt: at.toISOString(),
      runId: "r-ack",
      source: { origin: "owner", answerTo: "decision:d0" },
    });
    await store.saveTurn({
      id: "t-needed",
      employeeId: worker.id,
      status: "completed",
      said: "（予約していたこと）夜の確認",
      reply: "確認が止まりました。対応をお願いします。",
      error: "",
      startedAt: at.toISOString(),
      finishedAt: at.toISOString(),
      runId: "r-needed",
      source: {
        origin: "schedule",
        scheduleId: "s2",
        occurrenceId: "o2",
        scheduledAt: at.toISOString(),
      },
      scheduleResult: result(true),
    });
    await service.runRoutines();
    const opened = await service.view();
    const heldOf = (turnId: string): string | undefined => {
      const employee = opened.employees.find((one) => one.id === worker.id);
      return [
        ...(employee?.questions ?? []).flatMap((q) => q.answers),
        ...(employee?.scheduleDigests ?? []).flatMap((d) => d.entries),
      ].find((a) => a.turn.id === turnId)?.held;
    };
    assert.equal(heldOf("t-sked"), "hold");
    assert.equal(heldOf("t-acknow"), "hold");
    assert.equal(heldOf("t-needed"), "pending");
    assert.equal(bridge.started.length, 0, "the rule used no secretary turn");
    const calls = attentionCalls(opened);
    assert.ok(
      !calls.some(
        (one) =>
          one.turnId === "t-sked" ||
          one.turnId === "t-acknow" ||
          one.turnId === "t-needed",
      ),
    );
    const keptIds = (opened.kept ?? []).map((one) => one.id);
    assert.ok(keptIds.includes("reply:t-sked"));
    assert.ok(keptIds.includes("reply:t-acknow"));
    assert.ok(!keptIds.includes("reply:t-needed"));
    assert.equal(
      opened.kept?.find((one) => one.id === "reply:t-sked")?.verdict,
      "hold",
    );

    // What leads outside goes straight to the owner, not to the secretary.
    const askBase = {
      project: "例のプロジェクト",
      background:
        "記事の公開を進めるかどうかで、読者に見える内容が変わります。今日中に決めたいです。",
      recommend_reason: "確認が取れたため",
      effects: ["公開します", "公開しません"],
      recommend: "はい",
      no_image_reason: "進め方だけの判断で、画面の見た目には関係しないため",
    };
    const outward = (await service.useTool(workerToken, {
      tool: "ask_owner",
      args: {
        ...askBase,
        question: "記事を公開してよいですか？",
        options: ["はい", "いいえ"],
        default: "いいえ",
        needs_owner_approval: true,
      },
    })) as { asked: boolean; id: string; reply: string };
    assert.equal(outward.asked, true);
    assert.match(outward.reply, /文脈つきの判断ページとして出しました/u);
    // A question that only chooses how to go on waits for the secretary.
    const hiddenAnswer = {
      ...askBase,
      question: "題は案Aと案Bのどちらにしますか？",
      options: ["案A", "案B"],
      default: "案A",
      effects: ["案Aの題で進めます", "案Bの題で進めます"],
      recommend: "案A",
      needs_owner_approval: false,
    };
    const hidden = (await service.useTool(workerToken, {
      tool: "ask_owner",
      args: hiddenAnswer,
    })) as { asked: boolean; id: string; reply: string };
    assert.equal(hidden.asked, true);
    assert.match(hidden.reply, /先に秘書が見て/u);
    const hiddenAgain = (await service.useTool(workerToken, {
      tool: "ask_owner",
      args: hiddenAnswer,
    })) as { asked: boolean; id: string; reply: string };
    assert.equal(hiddenAgain.asked, false);
    assert.equal(hiddenAgain.id, hidden.id);
    assert.match(hiddenAgain.reply, /もう出しています/u);
    const beforeBatch = await service.view();
    assert.deepEqual(
      beforeBatch.decisions?.map((one) => one.id),
      [outward.id],
    );
    assert.equal(
      beforeBatch.sorting,
      2,
      "the scheduled run and the decision wait",
    );

    // After the gathering time the secretary is given one batch.
    at = new Date(at.getTime() + 3 * 60_000);
    await service.runRoutines();
    await service.idle();
    assert.equal(bridge.started.length, 1, "one batch, one secretary turn");
    const prompt = bridge.started[0]?.prompt ?? "";
    assert.match(prompt, /社長あての報告・判断・待ちが 2 件あります/u);
    assert.match(prompt, /id: reply:t-needed/u);
    assert.match(prompt, new RegExp(`id: decision:${hidden.id}`, "u"));
    assert.match(prompt, /sort_for_owner/u);
    assert.ok(!prompt.includes(outward.id), "outward is not the secretary's");
    assert.equal((await store.latestTurn(koharu.id))?.sorting, true);
    const duringBatch = await service.view();
    const koharuEntries = (
      duringBatch.employees.find((one) => one.id === koharu.id)?.questions ?? []
    ).flatMap((q) => q.answers);
    assert.ok(koharuEntries.every((a) => a.turn.sorting !== true));

    // The secretary answers all at once: pass with a reason, a decision is
    // never kept, and unknown ids are refused.
    const sorted = (await service.useTool(koharuToken, {
      tool: "sort_for_owner",
      args: {
        verdicts: [
          {
            id: "reply:t-needed",
            verdict: "pass",
            reason: "確認が止まっていて社長の操作が要ります",
          },
          { id: `decision:${hidden.id}`, verdict: "hold" },
          {
            id: `decision:${hidden.id}`,
            verdict: "pass",
            reason: "題を決めるのは社長だけです",
          },
          { id: "reply:nope", verdict: "pass", reason: "x" },
        ],
      },
    })) as { sorted: number; refused: string[]; left: number };
    assert.equal(sorted.sorted, 2);
    assert.equal(sorted.refused.length, 2);
    assert.match(sorted.refused.join("\n"), /判断は預かれません/u);
    assert.match(sorted.refused.join("\n"), /待っているものの中にありません/u);
    const afterSort = await service.view();
    const passedDecision = afterSort.decisions?.find(
      (one) => one.id === hidden.id,
    );
    assert.ok(passedDecision);
    assert.equal(passedDecision?.passedWhy, "題を決めるのは社長だけです");
    assert.equal(
      attentionCalls(afterSort).filter((one) => one.kind === "decision").length,
      2,
    );
    const replyCalls = attentionCalls(afterSort).filter(
      (one) => one.kind === "reply",
    );
    assert.ok(replyCalls.some((one) => one.turnId === "t-needed"));
    assert.ok(
      !replyCalls.some(
        (one) => one.turnId === "t-sked" || one.turnId === "t-acknow",
      ),
    );
    const workerNow = afterSort.employees.find((one) => one.id === worker.id);
    assert.equal(
      [
        ...(workerNow?.questions ?? []).flatMap((q) => q.answers),
        ...(workerNow?.scheduleDigests ?? []).flatMap((d) => d.entries),
      ].find((a) => a.turn.id === "t-needed")?.held,
      undefined,
    );

    // Given back: withdrawn, and the employee is told the secretary's words
    // as OpenCEO's, never as the owner's approval.
    const returnAsk = (await service.useTool(workerToken, {
      tool: "ask_owner",
      args: {
        ...askBase,
        question: "記事の題を赤にしますか？",
        options: ["赤", "青"],
        default: "青",
        effects: ["赤にします", "青にします"],
        recommend: "赤",
        needs_owner_approval: false,
      },
    })) as { asked: boolean; id: string };
    assert.equal(returnAsk.asked, true);
    at = new Date(at.getTime() + 9 * 60_000);
    await service.runRoutines();
    await service.idle();
    assert.equal(bridge.started.length, 2);
    assert.match(
      bridge.started[1]?.prompt ?? "",
      new RegExp(`id: decision:${returnAsk.id}`, "u"),
    );
    const returned = (await service.useTool(koharuToken, {
      tool: "sort_for_owner",
      args: {
        verdicts: [
          {
            id: `decision:${returnAsk.id}`,
            verdict: "return",
            message: "社長はもう青と決めています。青で進めてください。",
          },
        ],
      },
    })) as { sorted: number };
    assert.equal(returned.sorted, 1);
    const record = (await store.companyRecord("decisions")) as {
      decisions: {
        id: string;
        status: string;
        withdrawnBy?: string;
        withdrawnWhy?: string;
      }[];
    };
    const given = record.decisions.find((one) => one.id === returnAsk.id);
    assert.equal(given?.status, "withdrawn");
    assert.equal(given?.withdrawnBy, koharu.id);
    assert.equal(
      given?.withdrawnWhy,
      "社長はもう青と決めています。青で進めてください。",
    );
    const queued = (await store.queue()).find((one) => one.to === worker.id);
    assert.ok(queued);
    assert.match(queued?.text ?? "", /秘書のコハルから/u);
    assert.match(queued?.text ?? "", /社長の答えでも承認でもありません/u);
    await service.deliverWaiting();
    await service.idle();
    const told = (await store.turnsOf(worker.id)).find((one) =>
      one.said.includes("秘書のコハルから"),
    );
    assert.ok(told);
    assert.equal(told?.system, true, "never the owner's words");
  } finally {
    await service.idle().catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
    await rm(folder, { recursive: true, force: true });
  }
});

test("when nobody can sort, nothing waits: a plain report is kept and one that asks reaches the owner (ADR 0171)", async () => {
  const bridge = new ScriptedBridge();
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  const store = new CompanyStore(dir);
  let at = new Date("2026-12-16T03:00:00.000Z");
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
    now: () => at,
    timeZone: "Asia/Tokyo",
  });
  try {
    const worker = await service.hire({ ...hireSora, name: "ワーカー" });
    await service.view();
    at = new Date(at.getTime() + 60_000);
    const base = {
      employeeId: worker.id,
      status: "completed" as const,
      error: "",
      startedAt: at.toISOString(),
      finishedAt: at.toISOString(),
      runId: null,
      source: { origin: "colleague" as const },
    };
    await store.saveTurn({
      ...base,
      id: "t-plain",
      said: "記事を直して",
      reply: "終わりました。テストは通っています。",
    });
    await store.saveTurn({
      ...base,
      id: "t-asks",
      said: "記事を直して",
      reply: "どちらにしますか？",
    });
    await service.runRoutines();
    const view = await service.view();
    const answers = (
      view.employees.find((one) => one.id === worker.id)?.questions ?? []
    ).flatMap((q) => q.answers);
    assert.equal(
      answers.find((a) => a.turn.id === "t-plain")?.held,
      "hold",
      "a plain report is kept, not lost",
    );
    assert.equal(
      answers.find((a) => a.turn.id === "t-asks")?.held,
      undefined,
      "one that asks reaches the owner",
    );
    assert.deepEqual(
      (view.kept ?? []).map((one) => one.id),
      ["reply:t-plain"],
    );
    assert.ok(
      attentionCalls(view).some(
        (one) => one.kind === "reply" && one.turnId === "t-asks",
      ),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("an answer pressed on a report page reaches the employee once (ADR 0171)", async () => {
  const bridge = new ScriptedBridge();
  bridge.events = [
    { kind: "message_completed", text: "受け取りました。" },
    { kind: "lifecycle", status: "completed" },
  ];
  bridge.final = { status: "completed", text: "受け取りました。" };
  const dir = await mkdtemp(join(tmpdir(), "openceo-company-"));
  const store = new CompanyStore(dir);
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
  });
  try {
    const worker = await service.hire({ ...hireSora, name: "ワーカー" });
    const room = store.roomOf(worker.id);
    await mkdir(room, { recursive: true });
    const file = join(room, "report.html");
    await writeFile(
      file,
      '<!doctype html><body><button data-openceo-answer="はい">はい</button></body>',
    );
    await store.savePages([
      {
        id: "p-answer",
        kind: "report",
        employeeId: worker.id,
        turnId: "t-page-turn",
        title: "報告",
        createdAt: new Date("2026-12-16T04:00:00.000Z").toISOString(),
        file,
      },
    ]);
    assert.deepEqual(await service.answerPage("p-answer", { text: "はい" }), {
      sent: true,
    });
    await service.idle();
    assert.deepEqual(await service.answerPage("p-answer", { text: "はい" }), {
      sent: true,
    });
    await service.idle();
    const turns = (await store.turnsOf(worker.id)).filter(
      (one) => one.said === "はい",
    );
    assert.equal(turns.length, 1, "the same answer is sent once");
    assert.equal(turns[0]?.source?.answerTo, "page:p-answer");
    const pages = await store.pages();
    assert.deepEqual(
      pages
        .find((one) => one.id === "p-answer")
        ?.answers?.map((one) => one.text),
      ["はい"],
    );
    const served = await service.reportPage("p-answer", "");
    assert.equal(served.status, 200);
    assert.match(
      String(served.body),
      /\/api\/company\/pages\/p-answer\/answer/u,
    );
    assert.match(String(served.body), /"はい"/u);
    await assert.rejects(
      service.answerPage("nope", { text: "はい" }),
      /見つかりません/u,
    );
  } finally {
    await service.idle().catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
  }
});

test("native delegation reaches existing resumed sessions and new employees, never an employee switch", async () => {
  const bridge = new ScriptedBridge();
  bridge.final = { text: "了解です。" };
  const { service, store, cleanup } = await company(bridge);
  try {
    const first = await service.hire(hireSora);
    await (
      await service.talk(first.id, { text: "一回目" })
    ).done;
    await assert.rejects(
      service.useTool(tokenOf(bridge.started[0]), {
        tool: "setConversations",
        args: { on: true },
      }),
    );
    assert.equal((await service.conversationPort().status()).on, false);
    await service.setConversations({ on: true });
    await (
      await service.talk(first.id, { text: "二回目" })
    ).done;
    assert.equal(bridge.started[1]?.sessionMode, "resume");
    assert.match(bridge.started[1]!.prompt, /自分で考え、計画し、レビュー/u);
    const second = await service.hire({ ...hireSora, name: "リク" });
    await (
      await service.talk(second.id, { text: "初回" })
    ).done;
    for (const p of [first, second]) {
      const brief = await readFile(
        join(store.roomOf(p.id), "AGENTS.md"),
        "utf8",
      );
      assert.match(brief, /talk_to_colleague/u);
      assert.doesNotMatch(brief, /assign_work を使って自分に/u);
    }
  } finally {
    await cleanup();
  }
});
