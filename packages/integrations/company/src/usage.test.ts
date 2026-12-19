import assert from "node:assert/strict";
import test from "node:test";

import {
  employeeUsage,
  formatUsd,
  microUsdOf,
  parseUsd,
  roomUsage,
  usageView,
} from "./usage.ts";

/**
 * The strip at the room's edge (ADR 0061). Fixed here: money is whole
 * micro-dollars typed or reported; a window that has started again since it
 * was reported shows as unknown, not as its old figure; an API with no budget
 * says so; and an estimate says it is one.
 */

const NOW = new Date("2026-10-10T12:00:00.000Z");

test("dollars as typed become whole micro-dollars, and back", () => {
  assert.equal(parseUsd("50"), 50_000_000);
  assert.equal(parseUsd("$1,200.5"), 1_200_500_000);
  assert.equal(parseUsd("１２．３４"), 12_340_000);
  for (const bad of ["", "abc", "-5", "1.2.3", "1.1234567", null]) {
    assert.equal(parseUsd(bad), null, String(bad));
  }
  assert.equal(microUsdOf(0.123456789), 123_457);
  assert.equal(microUsdOf(-1), null);
  assert.equal(microUsdOf("1"), null);
  assert.equal(formatUsd(33_631_000), "$33.63");
  assert.equal(formatUsd(-1_500_000), "-$1.50");
});

test("plan windows show what is left until they start again", () => {
  const view = usageView(
    [
      {
        id: "openai-rate-primary",
        available: true,
        value: 0,
        resetAt: "2026-10-10T12:09:07.000Z",
      },
      {
        id: "openai-rate-secondary",
        available: true,
        value: 45,
        resetAt: "2026-10-16T10:26:38.000Z",
      },
      // Reported in August; that window has long since started again.
      {
        id: "claude-plan-five-hour",
        available: true,
        value: 0,
        resetAt: "2026-08-10T01:20:00.000Z",
      },
      {
        id: "deepseek-balance",
        available: true,
        value: 33.63,
        unit: "USD",
        barPercent: 100,
      },
    ],
    [],
    NOW,
  );
  const byId = Object.fromEntries(view.items.map((one) => [one.id, one]));
  assert.equal(byId["openai-rate-primary"]?.value, "0%");
  assert.equal(byId["openai-rate-secondary"]?.percentLeft, 45);
  // Started again since: full again, as an estimate (ADR 0080).
  assert.equal(byId["claude-plan-five-hour"]?.value, "100%");
  assert.equal(byId["claude-plan-five-hour"]?.percentLeft, 100);
  assert.equal(byId["claude-plan-five-hour"]?.estimated, true);
  assert.equal(byId["claude-plan-seven-day"]?.value, "?");
  assert.equal(byId["deepseek"]?.value, "$33.63");
  assert.equal(byId["deepseek"]?.estimated, false);
});

test("an API's left is an estimate from the owner's budget, or says there is none", () => {
  const view = usageView(
    [],
    [
      {
        vendor: "anthropic",
        budgetMicroUsd: 50_000_000,
        spentMicroUsd: 12_500_000,
        setAt: "2026-10-10T00:00:00.000Z",
      },
    ],
    NOW,
  );
  const claude = view.items.find((one) => one.id === "anthropic-api");
  assert.equal(claude?.value, "$37.50");
  assert.equal(claude?.percentLeft, 75);
  assert.equal(claude?.estimated, true);
  assert.match(claude?.note ?? "", /推定/u);
  const openai = view.items.find((one) => one.id === "openai-api");
  assert.equal(openai?.value, "予算なし");
});

test("without the bridge, nothing is made up", () => {
  const view = usageView(null, [], NOW);
  for (const item of view.items.filter((one) => one.kind === "window")) {
    assert.equal(item.value, "?");
    assert.match(item.note, /ブリッジ/u);
  }
});

test("room without a share is said as room, not as a number (ADR 0085)", () => {
  const view = usageView(
    [
      {
        id: "claude-plan-five-hour",
        available: true,
        status: "allowed",
        resetAt: "2026-10-10T15:00:00.000Z",
      },
    ],
    [],
    NOW,
  );
  const item = view.items.find((one) => one.id === "claude-plan-five-hour");
  assert.equal(item?.value, "余裕あり");
  assert.equal(item?.percentLeft, null);
  assert.match(item?.note ?? "", /警告が出るまで/u);
});

test("the plan window read as /usage reads it says so (ADR 0087)", () => {
  const view = usageView(
    [
      {
        id: "claude-plan-five-hour",
        available: true,
        value: 76.5,
        resetAt: "2026-10-10T15:00:00.000Z",
        source: "claude-oauth-usage",
      },
    ],
    [],
    NOW,
  );
  const item = view.items.find((one) => one.id === "claude-plan-five-hour");
  assert.equal(item?.value, "77%");
  assert.match(item?.note ?? "", /\/usage と同じところ/u);
});

test("each employee's use over the days: turns and tokens as reported, API money from the ledger only (ADR 0161)", () => {
  const since = "2026-12-07T00:00:00.000Z";
  const measures = [
    {
      at: "2026-12-06T23:59:59.000Z",
      employeeId: "kai",
      runId: "old",
      inputTokens: 999,
      outputTokens: 999,
    },
    {
      at: "2026-12-08T01:00:00.000Z",
      employeeId: "kai",
      runId: "k1",
      inputTokens: 1000,
      outputTokens: 10,
    },
    {
      at: "2026-12-09T01:00:00.000Z",
      employeeId: "kai",
      runId: "k2",
      inputTokens: 2000,
      outputTokens: null,
    },
    {
      at: "2026-12-09T02:00:00.000Z",
      employeeId: "nao",
      runId: "n1",
      inputTokens: 50,
      outputTokens: 5,
    },
    {
      at: "2026-12-09T03:00:00.000Z",
      employeeId: "nao",
      runId: null,
      inputTokens: null,
      outputTokens: null,
    },
    {
      at: "2026-12-09T03:00:00.000Z",
      employeeId: "gone",
      runId: "g1",
      inputTokens: 1,
      outputTokens: 1,
    },
  ];
  const charges = [
    { reference: "run:n1:charge", microUsd: 493_455 },
    { reference: "run:n1:reserve", microUsd: 493_455 },
    { reference: "run:k1:charge", microUsd: 7 },
    { reference: "budget:anthropic:2026-12-01", microUsd: 50_000_000 },
  ];
  const people = [
    { id: "nao", name: "ナオ", agencyLabel: "Anthropic（API）", metered: true },
    {
      id: "kai",
      name: "カイ",
      agencyLabel: "Anthropic（月額プラン）",
      metered: false,
    },
    { id: "idle", name: "アオイ", agencyLabel: "OpenAI（API）", metered: true },
  ];
  const rows = employeeUsage(measures, charges, people, since);
  assert.deepEqual(rows, [
    {
      employeeId: "kai",
      name: "カイ",
      agency: "Anthropic（月額プラン）",
      turns: 2,
      inputTokens: 3000,
      outputTokens: 10,
      // A monthly plan has no per-token bill, even if a charge names its run.
      spentMicroUsd: null,
    },
    {
      employeeId: "nao",
      name: "ナオ",
      agency: "Anthropic（API）",
      turns: 2,
      inputTokens: 50,
      outputTokens: 5,
      spentMicroUsd: 493_455,
    },
  ]);
});

test("each room's use is counted where the work was done, and adds up to the company's (CO-187)", () => {
  const turn = (
    at: string,
    tokens: number | null,
    room?: string,
  ): Parameters<typeof roomUsage>[0][number] => ({
    at,
    // The same person, who moved rooms between their turns.
    employeeId: "kai",
    runId: null,
    inputTokens: tokens,
    outputTokens: tokens === null ? null : 1,
    ...(room ? { room } : {}),
  });
  const rows = roomUsage(
    [
      turn("2026-10-01T00:00:00.000Z", 999),
      turn("2026-10-05T00:00:00.000Z", 100),
      turn("2026-10-10T01:00:00.000Z", 20),
      turn("2026-10-10T02:00:00.000Z", 300, "atelier"),
      turn("2026-10-10T03:00:00.000Z", null, "atelier"),
      turn("2026-10-06T00:00:00.000Z", 7, "gone"),
    ],
    [
      { id: "main", name: "オフィス" },
      { id: "atelier", name: "工房" },
      { id: "new", name: "新しい部屋" },
    ],
    "main",
    { day: "2026-10-09T15:00:00.000Z", week: "2026-10-03T12:00:00.000Z" },
  );
  assert.deepEqual(rows, [
    {
      room: "main",
      name: "オフィス",
      day: { turns: 1, tokens: 21 },
      week: { turns: 2, tokens: 122 },
    },
    {
      room: "atelier",
      name: "工房",
      day: { turns: 2, tokens: 301 },
      week: { turns: 2, tokens: 301 },
    },
    {
      room: "new",
      name: "新しい部屋",
      day: { turns: 0, tokens: 0 },
      week: { turns: 0, tokens: 0 },
    },
    {
      room: null,
      name: "",
      day: { turns: 0, tokens: 0 },
      week: { turns: 1, tokens: 8 },
    },
  ]);
  // No row for removed rooms when none of them used any.
  assert.equal(
    roomUsage([], [{ id: "main", name: "オフィス" }], "main", {
      day: "",
      week: "",
    }).length,
    1,
  );
});
