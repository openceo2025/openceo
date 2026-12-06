import assert from "node:assert/strict";
import test from "node:test";

import {
  ORG_LIMITS,
  amountIn,
  cellKey,
  frequencyIn,
  orgTableFrom,
  seedOrgTable,
  textGrid,
  type OrgSeed,
  type OrgTable,
} from "./org-table.ts";

/**
 * The organization table (ADR 0108). Fixed here: only a well-formed table is
 * kept, whatever the screen sent; merged cells read as their text in every
 * cell they cover; employees read rows below the header as "column: value";
 * and the first table is made from the role tree's records, by name, with
 * nothing about any one company written into the code.
 */

const AT = "2026-11-03T00:00:00.000Z";

function small(over: Partial<Record<string, unknown>> = {}): unknown {
  return {
    columns: [{ width: 100 }, { width: 100 }, { width: 100 }],
    rows: [{}, {}, {}],
    header: 0,
    cells: {
      "0,0": { text: "担当", bold: true },
      "0,1": { text: "やること" },
      "0,2": { text: "頻度" },
      "1,0": { text: "ナオ" },
      "1,1": { text: "note を公開" },
      "1,2": { text: "毎日21時" },
      "2,1": { text: "X で告知" },
    },
    merges: [{ r: 1, c: 0, rows: 2, cols: 1 }],
    ...over,
  };
}

function ok(value: unknown): OrgTable {
  const table = orgTableFrom(value, AT);
  assert.notEqual(typeof table, "string", String(table));
  return table as OrgTable;
}

test("a well-formed table is kept with the time it was saved", () => {
  const table = ok(small());
  assert.equal(table.updatedAt, AT);
  assert.equal(table.version, 1);
  assert.equal(table.cells["0,0"]?.bold, true);
  assert.equal(table.merges.length, 1);
});

test("what the screen cannot be trusted with is refused", () => {
  const refused = (over: Record<string, unknown>) =>
    typeof orgTableFrom(small(over), AT) === "string";
  assert.ok(refused({ columns: [] }), "no columns");
  assert.ok(
    refused({
      columns: Array.from({ length: ORG_LIMITS.columns + 1 }, () => ({
        width: 100,
      })),
    }),
    "too many columns",
  );
  assert.ok(refused({ columns: [{ width: 5 }] }), "too narrow");
  assert.ok(refused({ header: 3 }), "header outside");
  assert.ok(refused({ cells: { "5,0": { text: "x" } } }), "cell outside");
  assert.ok(refused({ cells: { "a,b": { text: "x" } } }), "bad key");
  assert.ok(
    refused({
      cells: { "0,0": { text: "x".repeat(ORG_LIMITS.cellText + 1) } },
    }),
    "long text",
  );
  assert.ok(refused({ cells: { "0,0": { text: "x", bg: "red" } } }), "colour");
  assert.ok(
    refused({ cells: { "0,0": { text: "x", bg: "url(evil)" } } }),
    "css",
  );
  assert.ok(refused({ merges: [{ r: 2, c: 0, rows: 2, cols: 1 }] }), "spills");
  assert.ok(
    refused({
      merges: [
        { r: 0, c: 0, rows: 2, cols: 2 },
        { r: 1, c: 1, rows: 2, cols: 1 },
      ],
    }),
    "overlap",
  );
  assert.ok(
    refused({ merges: [{ r: 0, c: 0, rows: 1, cols: 1 }] }),
    "one cell",
  );
});

test("empty cells are not kept, styled empty cells are", () => {
  const table = ok(
    small({
      cells: { "0,0": { text: "" }, "0,1": { text: "", bg: "#FFEEDD" } },
    }),
  );
  assert.equal(table.cells["0,0"], undefined);
  assert.deepEqual(table.cells["0,1"], { text: "", bg: "#ffeedd" });
});

test("a merged block reads as its text in every cell it covers", () => {
  const grid = textGrid(ok(small()));
  assert.equal(grid[2]?.[0], "ナオ");
});

test("frequency and amount are taken from how a duty is worded", () => {
  assert.equal(
    frequencyIn("にっちの note を毎日最大20本公開する。毎日 21:00 JST に予約"),
    "毎日 21:00",
  );
  assert.equal(frequencyIn("月曜と金曜の朝 9:05"), "月曜 金曜 09:05");
  assert.equal(frequencyIn("2026-11-02 に頼まれた"), "");
  assert.equal(amountIn("にっちの note を毎日最大20本公開する"), "最大20本");
  assert.equal(amountIn("作品集を育てる"), "");
});

const SEED: OrgSeed = {
  employees: [
    { id: "a", name: "アオイ" },
    { id: "n", name: "ナオ" },
    { id: "m", name: "ミツキ" },
    { id: "k", name: "カイ" },
  ],
  organization: {
    roles: {
      n: {
        title: "openceo担当",
        mission: "発信を担当する。",
        reportsTo: "owner",
      },
      m: { title: "コーディング担当", mission: "ナオと組む。", reportsTo: "n" },
      k: { title: "ロブロックス担当", mission: "", reportsTo: "owner" },
    },
    secretary: "a",
  },
  duties: {
    n: [
      {
        duty: "にっちの note を毎日最大20本公開する",
        project: "openceo-publisher",
        where: "README を見る。毎日 21:00 JST に予約",
        updatedAt: AT,
      },
      {
        duty: "OpenCEO の発信を回す",
        project: "openceo-publisher",
        where: "手順カード",
        updatedAt: AT,
      },
    ],
  },
  assignments: [{ projectId: "p1", employeeId: "k" }],
  projects: [{ id: "p1", name: "roblox_games" }],
  onLeave: ["k"],
};

/** The rows under the header, by the header's words, merges filled in. */
function rowsOf(table: OrgTable): Record<string, string>[] {
  const grid = textGrid(table);
  const names = grid[table.header] ?? [];
  return grid
    .slice(table.header + 1)
    .map((cells) =>
      Object.fromEntries(
        cells.flatMap((value, c) => (value ? [[names[c] ?? "", value]] : [])),
      ),
    );
}

test("the first table is made from the role tree's records", () => {
  const table = seedOrgTable(SEED);
  assert.equal(typeof orgTableFrom(table, AT), "object", "it is a valid table");
  assert.equal(table.updatedAt, "");
  assert.equal(table.header, 1);
  assert.equal(table.cells[cellKey(0, 0)]?.text, "OpenCEO 組織表");

  const rows = rowsOf(table);
  assert.deepEqual(
    rows.map((one) => [one["グループ"], one["担当"]]),
    [
      ["社長直属", "アオイ"],
      ["社長直属", "カイ"],
      ["ナオのチーム", "ナオ"],
      ["ナオのチーム", "ナオ"],
      ["ナオのチーム", "ナオ"],
      ["ナオのチーム", "ミツキ"],
    ],
    "reporting order, the role then each duty, a team under a lead, each group together",
  );
  assert.equal(rows[0]?.["役職"], "秘書", "the secretary is named as one");
  assert.equal(
    rows[2]?.["やること"],
    "発信を担当する。",
    "the role's work in the owner's words comes first, so the table carries it",
  );
  assert.equal(rows[3]?.["頻度・時刻"], "毎日 21:00");
  assert.equal(rows[3]?.["量・目標"], "最大20本");
  assert.equal(rows[3]?.["プロジェクト"], "openceo-publisher");
  assert.equal(rows[5]?.["やること"], "ナオと組む。", "no duties: the mission");
  assert.equal(rows[1]?.["プロジェクト"], "roblox_games");
  assert.equal(rows[1]?.["メモ（見るところ）"], "休み中");
  assert.equal(
    rows.some((one) => one["作るもの"] !== undefined),
    false,
    "what the records do not say is left empty, not guessed",
  );
  assert.deepEqual(
    [5, 8, 9].map((c) => table.cells[cellKey(1, c)]?.text),
    ["作るもの", "できあがりの形", "社長の承認が要ること"],
    "columns any kind of work fits, not only posting",
  );
  assert.ok(
    table.merges.some(
      (one) => one.r === 4 && one.c === 1 && one.rows === 3 && one.cols === 1,
    ),
    "the person is merged down their own rows",
  );
});

test("an empty company still gets a table to write in", () => {
  const table = seedOrgTable({
    employees: [],
    organization: { roles: {} },
    duties: {},
    assignments: [],
    projects: [],
    onLeave: [],
  });
  assert.equal(table.rows.length, 2);
  assert.deepEqual(rowsOf(table), []);
});
