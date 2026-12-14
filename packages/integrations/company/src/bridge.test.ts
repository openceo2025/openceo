import assert from "node:assert/strict";
import test from "node:test";
import { HttpBridge, type StartRunRequest } from "./bridge.ts";

test("the Claude run journal receives the same mode as the launch settings", async (t) => {
  const runId = "c2a50837-d30b-4ddd-aeda-615c3cc7ca1f";
  const requests: Record<string, unknown>[] = [];
  t.mock.method(globalThis, "fetch", (_url: string, init: RequestInit) => {
    requests.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    return Promise.resolve(Response.json({ manifest: { runId } }));
  });
  const bridge = new HttpBridge("http://127.0.0.1:8787");
  const base: StartRunRequest = {
    provider: "claude",
    workspace: "C:/work/veg",
    prompt: "読んで",
    title: "作業",
    agentLabel: "社員",
    model: "",
    effort: "",
    sandboxMode: "",
    approvalPolicy: "",
    sessionMode: "new",
    session: null,
    clientRunId: "fixture",
    claudeSettings: {},
  };
  for (const mode of ["default", "bypassPermissions"]) {
    const result = await bridge.startRun({
      ...base,
      claudeSettings: { authMode: "api", permissionMode: mode },
    });
    assert.equal(result.runId, runId);
    assert.equal(requests.at(-1)?.["permissionMode"], mode);
    assert.deepEqual(requests.at(-1)?.["claudeSettings"], {
      authMode: "api",
      permissionMode: mode,
    });
  }
});

test("an employee's Codex run asks the bridge to keep its thread out of the owner's Codex app", async (t) => {
  const runId = "c2a50837-d30b-4ddd-aeda-615c3cc7ca1f";
  const requests: Record<string, unknown>[] = [];
  t.mock.method(globalThis, "fetch", (_url: string, init: RequestInit) => {
    requests.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    return Promise.resolve(Response.json({ manifest: { runId } }));
  });
  const bridge = new HttpBridge("http://127.0.0.1:8787");
  const base: StartRunRequest = {
    provider: "codex",
    workspace: "C:/work/veg",
    prompt: "読んで",
    title: "作業",
    agentLabel: "社員",
    model: "",
    effort: "",
    sandboxMode: "",
    approvalPolicy: "",
    sessionMode: "resume",
    session: { provider: "codex", threadId: "t-1", sessionId: "t-1" },
    clientRunId: "fixture",
    claudeSettings: {},
  };
  await bridge.startRun(base);
  assert.equal(requests.at(-1)?.["archiveCodexThread"], true);
  await bridge.startRun({ ...base, provider: "claude", session: null });
  assert.equal(requests.at(-1)?.["archiveCodexThread"], undefined);
});

test("the bridge's report of each tool gives its features, tools and permission modes (ADR 0163)", async (t) => {
  t.mock.method(globalThis, "fetch", () =>
    Promise.resolve(
      Response.json({
        providers: [
          {
            provider: "claude",
            route: "claude-stream-json",
            available: true,
            runtimeVersion: "2.1.341",
            supports: { streaming: true, browser: false, resume: true },
            tools: ["Bash", "mcp__openceo__assign_work", 3],
            permissionModes: [{ id: "default", label: "default" }, "auto"],
          },
          {
            provider: "codex",
            route: "codex-app-server",
            available: false,
            supports: ["not", "an", "object"],
          },
        ],
      }),
    ),
  );
  const [claude, codex] = await new HttpBridge(
    "http://127.0.0.1:8787",
  ).capabilities();
  assert.deepEqual(claude?.supports, ["streaming", "resume"]);
  assert.deepEqual(claude?.tools, ["Bash", "mcp__openceo__assign_work"]);
  assert.deepEqual(claude?.permissionModes, ["default", "auto"]);
  assert.equal(claude?.version, "2.1.341");
  assert.equal(codex?.supports, undefined);
  assert.equal(codex?.tools, undefined);
});
