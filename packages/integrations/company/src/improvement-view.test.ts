import assert from "node:assert/strict";
import test from "node:test";

import { improvementView } from "./improvement-view.ts";
import { toolTrialsView } from "./tool-trials.ts";

const AT = "2026-12-23T01:00:00.000Z";

test("the screen sets the three loops side by side and changes nothing", () => {
  const view = improvementView({
    toolkit: {
      at: "2026-12-22T00:00:00.000Z",
      tools: {
        codex: { version: "0.180.0", supports: [], builtins: [], modes: [] },
        claude: { version: "2.1.400", supports: [], builtins: [], modes: [] },
      },
      models: {},
      options: {},
    },
    trials: toolTrialsView({ trials: [] }),
    content: [
      {
        id: "employee-1",
        name: "ツムギ",
        title: "発信",
        account: "にっち",
        kpi: "impressions",
        goal: "インプレッションを稼ぐ",
        principlesVersion: 2,
        principlesAt: AT,
        tryNext: ["題を短くする"],
        templates: [{ template: "記事テンプレA v3", posts: 3, measured: 2 }],
        posts: 3,
        unmeasured: 1,
      },
      {
        id: "employee-2",
        name: "レン",
        title: "",
        account: "にっち",
        kpi: "followers",
        goal: "",
        principlesVersion: null,
        principlesAt: null,
        tryNext: [],
        templates: [],
        posts: 1,
        unmeasured: 1,
      },
      {
        id: "employee-3",
        name: "ミツキ",
        title: "",
        account: "",
        kpi: null,
        goal: "",
        principlesVersion: null,
        principlesAt: null,
        tryNext: [],
        templates: [],
        posts: 0,
        unmeasured: 0,
      },
    ],
    at: AT,
    timeZone: "Asia/Tokyo",
  });
  assert.deepEqual(view.tools.rows, [
    { provider: "claude", version: "2.1.400" },
    { provider: "codex", version: "0.180.0" },
  ]);
  assert.equal(view.tools.at, "2026-12-22T00:00:00.000Z");
  assert.equal(view.content.length, 3);
  assert.equal(view.content[0]?.templates[0]?.template, "記事テンプレA v3");
  // One account with two posters who recorded different KPIs: both shown.
  assert.deepEqual(view.accounts, [
    {
      account: "にっち",
      kpis: ["followers", "impressions"],
      goal: "インプレッションを稼ぐ",
      people: ["ツムギ", "レン"],
      posts: 4,
    },
  ]);
});

test("before the first start the tools are empty, not guessed", () => {
  const view = improvementView({
    toolkit: null,
    trials: toolTrialsView({ trials: [] }),
    content: [],
    at: AT,
    timeZone: "Asia/Tokyo",
  });
  assert.equal(view.tools.at, null);
  assert.deepEqual(view.tools.rows, []);
  assert.deepEqual(view.accounts, []);
});
