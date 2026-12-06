import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  parseProfiles,
  scopedRunTools,
  type ScopedProfile,
} from "./scoped-tools.ts";
import { ScopedPolicy } from "./scoped-policy.ts";

const profile = (
  root: string,
  extra: Partial<ScopedProfile> = {},
): ScopedProfile => ({
  id: "example",
  kind: "codegraph",
  root,
  command: process.execPath,
  args: ["codegraph.js", "serve", "--mcp"],
  packageJson: join(root, "package.json"),
  employees: ["worker"],
  projects: ["project"],
  maxCalls: 5,
  maxChars: 20000,
  ...extra,
});
test("run tools are opt-in and select the exact employee, project and canonical work folder", async () => {
  const root = await mkdtemp(join(tmpdir(), "openceo-tools-"));
  try {
    const file = join(root, "profiles.json");
    await writeFile(
      file,
      JSON.stringify({ schemaVersion: 1, profiles: [profile(root)] }),
    );
    const select = scopedRunTools(file);
    assert.deepEqual(await select("worker", undefined, "run-1"), []);
    assert.deepEqual(
      await select("other", { id: "project", folder: root }, "run-1"),
      [],
    );
    const selected = await select(
      "worker",
      { id: "project", folder: root },
      "run-1",
    );
    assert.equal(selected[0]?.name, "work-example");
    await assert.rejects(
      select("worker", { id: "project", folder: tmpdir() }, "run-1"),
      /workspace_mismatch/u,
    );
    assert.deepEqual(
      await scopedRunTools("")(
        "worker",
        { id: "project", folder: root },
        "run-1",
      ),
      [],
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
test("invalid config and browser desktop profiles fail closed", () => {
  const root = process.cwd();
  assert.throws(() => parseProfiles({ schemaVersion: 2, profiles: [] }));
  assert.throws(() =>
    parseProfiles({
      schemaVersion: 1,
      profiles: [
        profile(root, {
          kind: "desktop-fixture",
          app: "chrome.exe",
          windowId: "w-123",
        }),
      ],
    }),
  );
  assert.throws(() =>
    parseProfiles({
      schemaVersion: 1,
      profiles: [profile(root, { maxCalls: 999 })],
    }),
  );
});
test("CodeGraph scope, returned context and call count are bounded; tools cannot initialize or change another project", () => {
  const policy = new ScopedPolicy(profile(process.cwd(), { maxCalls: 2 }));
  assert.equal(policy.allowed("codegraph_init"), false);
  assert.throws(() =>
    policy.before("codegraph_explore", { query: "x", projectPath: tmpdir() }),
  );
  const args = policy.before("codegraph_explore", {
    query: "x",
    maxFiles: 100,
  });
  assert.equal(args["maxFiles"], 3);
  assert.equal(args["projectPath"], process.cwd());
  assert.equal(
    (
      policy.after("codegraph_explore", {
        content: [{ type: "text", text: "a".repeat(20000) }],
      }) as { truncated: boolean }
    ).truncated,
    true,
  );
  assert.throws(() => policy.before("codegraph_explore", { query: "x" }));
});
test("Astra feedback and execution are excluded; retrieval never starts embeddings", () => {
  const policy = new ScopedPolicy(
    profile(process.cwd(), { kind: "r10-astra" }),
  );
  assert.equal(policy.allowed("r10_submit_feedback"), false);
  assert.equal(policy.allowed("execute"), false);
  assert.deepEqual(
    policy.before("r10_search_memory", { query: "work", mode: "semantic" }),
    { query: "work", mode: "keyword", limit: 5 },
  );
});
test("desktop actions require a fresh ref from the fixed fixture window and consume it even on uncertainty", () => {
  let clock = 100;
  const policy = new ScopedPolicy(
    profile(process.cwd(), {
      kind: "desktop-fixture",
      app: "notepad.exe",
      windowId: "w-abc",
      maxCalls: 20,
    }),
    () => clock,
  );
  assert.equal(policy.allowed("desktop_type"), false);
  assert.equal(policy.allowed("desktop_clipboard_set"), false);
  assert.throws(() => policy.before("desktop_click", { ref_id: "@sabc:e1" }));
  assert.throws(() => policy.before("desktop_snapshot", { app: "chrome.exe" }));
  assert.equal(policy.before("desktop_snapshot", {})["window_id"], "w-abc");
  const result = {
    content: [
      {
        type: "text",
        text: JSON.stringify({ ok: true, data: { ref: "@sabc:e1" } }),
      },
    ],
  };
  policy.after("desktop_snapshot", result);
  assert.equal(
    policy.before("desktop_set_value", {
      ref_id: "@sabc:e1",
      value: "fixture",
    })["timeout_ms"],
    3000,
  );
  assert.throws(() => policy.before("desktop_click", { ref_id: "@sabc:e1" }));
  policy.after("desktop_snapshot", result);
  clock += 10001;
  assert.throws(() => policy.before("desktop_click", { ref_id: "@sabc:e1" }));
});
