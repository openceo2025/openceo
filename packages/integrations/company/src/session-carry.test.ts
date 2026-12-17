/**
 * An employee's conversation goes on in the same provider session, on every
 * route the company runs: Claude Code on the plan, Claude Code pointed at
 * DeepSeek, and Codex (CO-166, ADR 0176).
 *
 * Mind Atlas's bridge resumes a session when it is asked to (`sessionMode`
 * "resume" with the session it gave back), so a continued conversation is
 * told only what is new, not its brief and memory again. These tests hold
 * OpenCEO's half of that: what it asks for, what it sends on the wire, what it
 * reads back, and what it records, so a change elsewhere cannot quietly turn
 * every conversation into a new one.
 *
 * Nothing here opens a socket (INV-018).
 */

import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  HttpBridge,
  type BridgeCapability,
  type BridgePort,
  type RunDescription,
  type RunEvent,
  type StartRunRequest,
} from "./bridge.ts";
import { CompanyService, DEEPSEEK_ANTHROPIC_BASE_URL } from "./service.ts";
import { CompanyStore } from "./store.ts";

/**
 * A bridge that answers as Mind Atlas does about sessions: a new run gets a
 * session of its own, and a resumed run keeps the one it was given.
 */
class SessionBridge implements BridgePort {
  started: StartRunRequest[] = [];
  private readonly given = new Map<string, StartRunRequest>();

  async capabilities(): Promise<readonly BridgeCapability[]> {
    return [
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
  }

  async startRun(request: StartRunRequest): Promise<{ runId: string }> {
    this.started.push(request);
    const runId = `run-${String(this.started.length).padStart(4, "0")}`;
    this.given.set(runId, request);
    return { runId };
  }

  async follow(
    _runId: string,
    onEvent: (event: RunEvent) => Promise<void> | void,
  ): Promise<void> {
    await onEvent({
      sequence: 1,
      kind: "usage_updated",
      usage: {
        scope: "turn",
        inputTokens: 10,
        cachedInputTokens: 900,
        cacheWriteInputTokens: 90,
        outputTokens: 20,
        numTurns: 1,
      },
    } as unknown as RunEvent);
  }

  async describe(runId: string): Promise<RunDescription | null> {
    const request = this.given.get(runId);
    if (!request) return null;
    const kept =
      request.sessionMode === "resume" && request.session
        ? request.session
        : null;
    const id = kept
      ? kept.provider === "codex"
        ? kept.threadId
        : kept.sessionId
      : `${request.provider}-session-${runId}`;
    return {
      runId,
      status: "completed",
      route:
        request.provider === "codex"
          ? "codex-app-server"
          : "claude-stream-json",
      text: "はい。",
      error: "",
      session:
        request.provider === "codex"
          ? { provider: "codex", threadId: id, sessionId: id }
          : { provider: "claude", threadId: "", sessionId: id },
    };
  }

  async resolveApproval(): Promise<void> {}
  async answerQuestion(): Promise<void> {}
  async interrupt(): Promise<void> {}
}

type Hiring = Parameters<CompanyStore["hire"]>[0];

interface Route {
  readonly label: string;
  readonly agency: Hiring["agency"];
  readonly tool: Hiring["tool"];
  readonly model: string;
  readonly provider: "claude" | "codex";
  /** The id the bridge gave the first run, as OpenCEO sends it back. */
  readonly kept: (session: StartRunRequest["session"]) => string;
  /** What else every run on this route carries, resumed or not. */
  readonly settings?: (request: StartRunRequest) => void;
}

const ROUTES: readonly Route[] = [
  {
    label: "Claude Code on the Anthropic plan",
    agency: "anthropic-plan",
    tool: "claude-code",
    model: "",
    provider: "claude",
    kept: (session) => session?.sessionId ?? "",
    settings: (request) => {
      assert.equal(request.claudeSettings["authMode"], "subscription");
      assert.equal(request.claudeSettings["baseUrl"], undefined);
    },
  },
  {
    label: "Claude Code on DeepSeek",
    agency: "deepseek-api",
    tool: "claude-code",
    model: "deepseek-flash",
    provider: "claude",
    kept: (session) => session?.sessionId ?? "",
    settings: (request) => {
      assert.equal(request.claudeSettings["authMode"], "api");
      assert.equal(
        request.claudeSettings["baseUrl"],
        DEEPSEEK_ANTHROPIC_BASE_URL,
      );
    },
  },
  {
    label: "Codex on the OpenAI plan",
    agency: "openai-plan",
    tool: "codex",
    model: "",
    provider: "codex",
    kept: (session) => session?.threadId ?? "",
  },
];

async function company() {
  const bridge = new SessionBridge();
  const dir = await mkdtemp(join(tmpdir(), "openceo-session-carry-"));
  const store = new CompanyStore(dir);
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
  });
  return {
    bridge,
    store,
    service,
    cleanup: () => rm(dir, { recursive: true, force: true }),
  };
}

for (const route of ROUTES) {
  test(`${route.label}: the next conversation resumes the first one's session and is told only what is new`, async () => {
    const { bridge, store, service, cleanup } = await company();
    try {
      const hired = await store.hire({
        name: "ソラ",
        look: "look-a",
        agency: route.agency,
        tool: route.tool,
        model: route.model,
        effort: "",
      });
      for (const said of ["一回目", "二回目", "三回目"]) {
        await (
          await service.talk(hired.id, { text: said })
        ).done;
      }
      const [first, second, third] = bridge.started;
      assert.ok(first && second && third);
      for (const request of [first, second, third]) {
        assert.equal(request.provider, route.provider);
        route.settings?.(request);
      }

      // The first begins a session, with its brief's lead and memory.
      assert.equal(first.sessionMode, "new");
      assert.equal(first.session, null);
      assert.notEqual(first.prompt, "社長: 一回目");
      assert.match(first.prompt, /社長: 一回目$/u);

      // Each one after goes on in that same session, and is told only its
      // words: what it heard before is in the session already.
      const session = `${route.provider}-session-run-0001`;
      for (const [request, said] of [
        [second, "二回目"],
        [third, "三回目"],
      ] as const) {
        assert.equal(request.sessionMode, "resume");
        assert.equal(request.session?.provider, route.provider);
        assert.equal(route.kept(request.session), session);
        assert.equal(request.prompt, `社長: ${said}`);
      }

      // Kept as the employee's, so a restart goes on from it too.
      const kept = await store.session(hired.id);
      assert.equal(kept?.provider, route.provider);
      assert.equal(kept?.agency, route.agency);
      assert.equal(
        route.provider === "codex" ? kept?.threadId : kept?.sessionId,
        session,
      );

      // And recorded per run, which is how the real data is checked.
      const runs = (
        await readFile(
          join(store.roomOf(hired.id), "..", "usage-runs.jsonl"),
          "utf8",
        )
      )
        .trim()
        .split("\n")
        .map(
          (line) => JSON.parse(line) as { purpose: string; session: string },
        );
      assert.deepEqual(
        runs.map((one) => [one.purpose, one.session]),
        [
          ["conversation", "new"],
          ["conversation", "resume"],
          ["conversation", "resume"],
        ],
      );
    } finally {
      await service.idle().catch(() => undefined);
      await cleanup();
    }
  });
}

test("a resume reaches Mind Atlas under the names its bridge reads", async (t) => {
  // Mind Atlas reads `sessionMode` and `session` (runtime-manager.mjs
  // normalizeSessionMode), then `session.sessionId` for Claude Code's
  // `--resume` and `session.threadId` for Codex's `thread/resume`.
  const runId = "c2a50837-d30b-4ddd-aeda-615c3cc7ca1f";
  const sent: Record<string, unknown>[] = [];
  t.mock.method(globalThis, "fetch", (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    return Promise.resolve(Response.json({ manifest: { runId } }));
  });
  const bridge = new HttpBridge("http://127.0.0.1:8787");
  const base: StartRunRequest = {
    provider: "claude",
    workspace: "C:/rooms/sora",
    prompt: "社長: 二回目",
    title: "OpenCEO: ソラ との会話",
    agentLabel: "ソラ",
    model: "",
    effort: "",
    sandboxMode: "",
    approvalPolicy: "",
    sessionMode: "resume",
    session: { provider: "claude", threadId: "", sessionId: "claude-1" },
    clientRunId: "openceo-turn-2",
    claudeSettings: { authMode: "api", baseUrl: DEEPSEEK_ANTHROPIC_BASE_URL },
  };
  await bridge.startRun(base);
  assert.equal(sent.at(-1)?.["sessionMode"], "resume");
  assert.deepEqual(sent.at(-1)?.["session"], {
    provider: "claude",
    threadId: "",
    sessionId: "claude-1",
  });
  assert.equal(
    (sent.at(-1)?.["claudeSettings"] as Record<string, unknown>)["baseUrl"],
    DEEPSEEK_ANTHROPIC_BASE_URL,
  );

  await bridge.startRun({
    ...base,
    provider: "codex",
    session: { provider: "codex", threadId: "thread-1", sessionId: "thread-1" },
    claudeSettings: {},
  });
  assert.equal(sent.at(-1)?.["sessionMode"], "resume");
  assert.equal(
    (sent.at(-1)?.["session"] as Record<string, unknown>)["threadId"],
    "thread-1",
  );

  await bridge.startRun({ ...base, sessionMode: "new", session: null });
  assert.equal(sent.at(-1)?.["sessionMode"], "new");
  assert.equal(sent.at(-1)?.["session"], null);
});

test("the session a run ended in is read back from Mind Atlas, from its end or its manifest", async (t) => {
  const answers: unknown[] = [
    {
      manifest: { provider: "claude", status: "completed", session: null },
      final: {
        status: "completed",
        text: "はい。",
        session: {
          provider: "claude",
          threadId: "",
          sessionId: "claude-1",
          action: "resume",
          fellBack: false,
        },
      },
    },
    {
      manifest: {
        provider: "codex",
        status: "running",
        session: { threadId: "thread-1", sessionId: "thread-1" },
      },
      final: null,
    },
  ];
  t.mock.method(globalThis, "fetch", () =>
    Promise.resolve(Response.json(answers.shift())),
  );
  const bridge = new HttpBridge("http://127.0.0.1:8787");
  const claude = await bridge.describe("c2a50837-d30b-4ddd-aeda-615c3cc7ca1f");
  assert.deepEqual(claude?.session, {
    provider: "claude",
    threadId: "",
    sessionId: "claude-1",
  });
  const codex = await bridge.describe("d2a50837-d30b-4ddd-aeda-615c3cc7ca1f");
  assert.deepEqual(codex?.session, {
    provider: "codex",
    threadId: "thread-1",
    sessionId: "thread-1",
  });
});
