import assert from "node:assert/strict";
import { test } from "node:test";

import { optionsOfHelp } from "./cli-options.ts";
import {
  isToolkitSnapshot,
  keptToolkit,
  toolkitChanges,
  toolkitLines,
  toolkitReading,
} from "./toolkit.ts";

const claude = (over: Record<string, unknown> = {}) => ({
  provider: "claude",
  available: true,
  version: "2.1.340",
  supports: ["streaming", "resume"],
  tools: ["Bash", "Read", "mcp__openceo__assign_work"],
  permissionModes: ["default", "auto"],
  ...over,
});

const plan = (
  options: { model: string; efforts?: string[] }[],
  detail = "",
) => ({
  agency: "anthropic-plan",
  detail,
  options: [{ model: "" }, ...options],
});

const label = (agency: string) =>
  agency === "anthropic-plan" ? "Anthropic（プラン）" : agency;

test("the first start keeps a record and reports nothing new (ADR 0163)", () => {
  const now = toolkitReading(
    "2026-12-14T05:00:00.000Z",
    [claude()],
    [plan([{ model: "claude-opus-5-5", efforts: ["low", "high"] }])],
    { claude: ["--print", "--model"] },
  );
  assert.deepEqual(toolkitChanges(null, now), []);
  // MCP servers' tools are the owner's setup, not what the tool can do.
  assert.deepEqual(now.tools["claude"]?.builtins, ["Bash", "Read"]);
  // The picker's default (model "") is not a model.
  assert.deepEqual(Object.keys(now.models["anthropic-plan"] ?? {}), [
    "claude-opus-5-5",
  ]);
  assert.deepEqual(now.options["claude"], ["--model", "--print"]);
  assert.ok(isToolkitSnapshot(now));
});

test("what was added since the start before is reported, one line each", () => {
  const before = toolkitReading(
    "2026-12-07T00:00:00.000Z",
    [claude()],
    [plan([{ model: "claude-opus-5-5", efforts: ["low", "high"] }])],
    { claude: ["--print"] },
  );
  const now = toolkitReading(
    "2026-12-14T00:00:00.000Z",
    [
      claude({
        version: "2.1.341",
        supports: ["streaming", "resume", "browser"],
        tools: ["Bash", "Read", "Monitor", "mcp__x__y"],
        permissionModes: ["default", "auto", "plan"],
      }),
    ],
    [
      plan([
        { model: "claude-opus-5-5", efforts: ["low", "high", "max"] },
        { model: "claude-fable-5-2", efforts: ["low", "high"] },
      ]),
    ],
    { claude: ["--print", "--allow-account-switch"] },
  );
  const lines = toolkitLines(toolkitChanges(before, now), label);
  assert.deepEqual(lines, [
    "Claude Code が 2.1.340 から 2.1.341 になりました",
    "Claude Code の新しい道具: Monitor",
    "Claude Code で新しくできること: browser",
    "Claude Code の新しい権限の型: plan",
    "Claude Code の新しいオプション: --allow-account-switch",
    "Anthropic（プラン）の claude-opus-5-5 に新しい本気度: max",
    "Anthropic（プラン）の新しいモデル: claude-fable-5-2（本気度 high・low）",
  ]);
});

test("what could not be read this start is neither gone nor new later", () => {
  const before = toolkitReading(
    "2026-12-07T00:00:00.000Z",
    [claude()],
    [plan([{ model: "claude-opus-5-5" }])],
    { claude: ["--print"] },
  );
  // The bridge could not list the models, Codex was down, no --help read.
  const unread = toolkitReading(
    "2026-12-14T00:00:00.000Z",
    [claude(), { provider: "codex", available: false }],
    [plan([], "モデルの一覧を読めませんでした。")],
  );
  assert.deepEqual(toolkitChanges(before, unread), []);
  const kept = keptToolkit(before, unread);
  assert.deepEqual(kept.models, before.models);
  assert.deepEqual(kept.options, before.options);
  assert.equal(kept.at, "2026-12-14T00:00:00.000Z");
  // Read again later, the same list is nothing new.
  const again = toolkitReading(
    "2026-12-21T00:00:00.000Z",
    [claude()],
    [plan([{ model: "claude-opus-5-5" }])],
    { claude: ["--print"] },
  );
  assert.deepEqual(toolkitChanges(kept, again), []);
});

test("a tool or agency seen for the first time is not listed piece by piece", () => {
  const before = toolkitReading("2026-12-07T00:00:00.000Z", [claude()], []);
  const now = toolkitReading(
    "2026-12-14T00:00:00.000Z",
    [
      claude(),
      {
        provider: "codex",
        available: true,
        version: "0.177.4",
        supports: ["steer"],
      },
    ],
    [plan([{ model: "claude-opus-5-5" }])],
  );
  assert.deepEqual(toolkitChanges(before, now), []);
});

test("a stored record of another shape is not taken for one", () => {
  assert.equal(isToolkitSnapshot(null), false);
  assert.equal(isToolkitSnapshot({ at: "x", tools: {}, models: {} }), false);
  assert.equal(
    isToolkitSnapshot({
      at: "x",
      tools: { claude: { version: 1 } },
      models: {},
      options: {},
    }),
    false,
  );
});

test("the long options of a --help text are read from its option column", () => {
  const text = [
    "Usage: claude [options] [command] [prompt]",
    "",
    "Options:",
    "  --add-dir <directories...>            Additional directories",
    "  --allowedTools, --allowed-tools <tools...>  Comma or space-separated",
    "  -p, --print                           Print response and exit",
    "                                        (only works with --print)",
    "  -h, --help                            Display help",
    "Commands:",
    "  mcp                                   Configure MCP servers",
  ].join("\n");
  assert.deepEqual(optionsOfHelp(text), [
    "--add-dir",
    "--allowedTools",
    "--help",
    "--print",
  ]);
  assert.deepEqual(optionsOfHelp(""), []);
});
