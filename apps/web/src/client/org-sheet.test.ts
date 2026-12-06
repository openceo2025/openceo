import assert from "node:assert/strict";
import { test } from "node:test";

import type { OrgTable } from "@openceo/integration-company";
import {
  clearText,
  columnName,
  columnValues,
  fillDown,
  grown,
  insert,
  merge,
  mergeAt,
  parseTsv,
  paste,
  remove,
  setStyle,
  setText,
  setWidth,
  toHtmlTable,
  toTsv,
  viewOrder,
} from "./org-sheet.ts";

/**
 * The organization table's screen (ADR 0108). Fixed here: rows and columns
 * move their cells, merges and header with them as a spreadsheet does; a
 * merge keeps its text; and nothing makes a table the server would refuse.
 */

function sheet(rows: number, cols: number): OrgTable {
  return {
    version: 1,
    columns: Array.from({ length: cols }, () => ({ width: 100 })),
    rows: Array.from({ length: rows }, () => ({})),
    header: 0,
    cells: {},
    merges: [],
    updatedAt: "",
  };
}

test("text is set and emptied without leaving blank cells behind", () => {
  let t = setText(sheet(2, 2), 1, 1, "ナオ");
  assert.equal(t.cells["1,1"]?.text, "ナオ");
  t = setText(t, 1, 1, "");
  assert.equal(t.cells["1,1"], undefined);
  t = setStyle(
    t,
    { r1: 0, c1: 0, r2: 0, c2: 1 },
    { bg: "#ffeeaa", bold: true },
  );
  t = clearText(setText(t, 0, 0, "x"), { r1: 0, c1: 0, r2: 0, c2: 0 });
  assert.deepEqual(t.cells["0,0"], { text: "", bg: "#ffeeaa", bold: true });
  t = setStyle(t, { r1: 0, c1: 0, r2: 0, c2: 1 }, { bg: null, bold: false });
  assert.deepEqual(t.cells, {});
});

test("a merge keeps the first text and takes in merges it touches", () => {
  let t = setText(setText(sheet(3, 3), 1, 1, "下"), 2, 2, "右下");
  t = merge(t, { r1: 0, c1: 0, r2: 1, c2: 1 });
  assert.deepEqual(t.merges, [{ r: 0, c: 0, rows: 2, cols: 2 }]);
  assert.equal(t.cells["0,0"]?.text, "下");
  assert.equal(t.cells["1,1"], undefined);
  assert.equal(mergeAt(t, 1, 0)?.r, 0);
  assert.deepEqual(grown(t, { r1: 1, c1: 1, r2: 2, c2: 2 }), {
    r1: 0,
    c1: 0,
    r2: 2,
    c2: 2,
  });
  t = merge(t, { r1: 1, c1: 1, r2: 2, c2: 2 });
  assert.deepEqual(t.merges, [{ r: 0, c: 0, rows: 3, cols: 3 }]);
  assert.equal(t.cells["0,0"]?.text, "下");
});

test("rows put in move cells, merges and the header down", () => {
  let t = setText(sheet(4, 2), 2, 0, "ナオ");
  t = { ...t, header: 1, merges: [{ r: 1, c: 1, rows: 2, cols: 1 }] };
  const before = insert(t, "rows", 0);
  assert.equal(before.header, 2);
  assert.equal(before.cells["3,0"]?.text, "ナオ");
  assert.deepEqual(before.merges, [{ r: 2, c: 1, rows: 2, cols: 1 }]);
  const inside = insert(t, "rows", 2);
  assert.deepEqual(
    inside.merges,
    [{ r: 1, c: 1, rows: 3, cols: 1 }],
    "spans grow",
  );
  assert.equal(inside.rows.length, 5);
});

test("rows taken out move cells up, shrink merges and keep their text", () => {
  let t = setText(sheet(5, 2), 1, 0, "グループ");
  t = setText(t, 4, 1, "最後");
  t = { ...t, header: 3, merges: [{ r: 1, c: 0, rows: 3, cols: 1 }] };
  const top = remove(t, "rows", 1);
  assert.deepEqual(top.merges, [{ r: 1, c: 0, rows: 2, cols: 1 }]);
  assert.equal(
    top.cells["1,0"]?.text,
    "グループ",
    "the text moves to the new top",
  );
  assert.equal(top.cells["3,1"]?.text, "最後");
  assert.equal(top.header, 2);
  const most = remove(t, "rows", 1, 2);
  assert.deepEqual(most.merges, [], "one cell left is no merge");
  assert.equal(most.cells["1,0"]?.text, "グループ");
  const header = remove(t, "rows", 3);
  assert.equal(header.header, 3, "the row that took the header's place");
  assert.equal(
    remove(sheet(1, 1), "rows", 0).rows.length,
    1,
    "never the last row",
  );
});

test("columns go in and out with their cells and widths", () => {
  let t = setText(sheet(1, 3), 0, 2, "メモ");
  t = setWidth(t, 2, 2, 300);
  const wider = insert(t, "columns", 3);
  assert.equal(wider.columns.length, 4);
  assert.equal(
    wider.columns[3]?.width,
    300,
    "a new column is as wide as its neighbour",
  );
  const fewer = remove(insert(t, "columns", 0), "columns", 0);
  assert.deepEqual(fewer, t);
  assert.equal(
    setWidth(t, 0, 0, 1).columns[0]?.width,
    40,
    "kept inside the limits",
  );
});

test("column names run as a spreadsheet's do", () => {
  assert.deepEqual([0, 25, 26, 27].map(columnName), ["A", "Z", "AA", "AB"]);
});

test("cells copied from Excel come back as the same cells", () => {
  const rows = [
    ["ナオ", "毎日 21:00"],
    ["改行\nあり", '引用 "と" タブ\tも'],
  ];
  assert.deepEqual(parseTsv(toTsv(rows)), rows);
  assert.deepEqual(
    parseTsv('トワ\troblox_games\r\n"1行目\r\n2行目"\t\r\n'),
    [
      ["トワ", "roblox_games"],
      ["1行目\n2行目", ""],
    ],
    "Excel's line ends, a quoted cell with a break, the last line end",
  );
  assert.ok(toHtmlTable([["<b>&"]]).includes("<td>&lt;b&gt;&amp;</td>"));
});

test("a paste grows the table, and one value fills the chosen block", () => {
  const t = sheet(2, 2);
  const all = [0, 1];
  const grown = paste(t, all, { r1: 1, c1: 1, r2: 1, c2: 1 }, [
    ["a", "b"],
    ["c", "d"],
  ]);
  assert.equal(grown.table.rows.length, 3);
  assert.equal(grown.table.columns.length, 3);
  assert.equal(grown.table.cells["2,2"]?.text, "d");
  assert.deepEqual(grown.block, { r1: 1, c1: 1, r2: 2, c2: 2 });
  const filled = paste(t, all, { r1: 0, c1: 0, r2: 1, c2: 1 }, [["毎日"]]);
  assert.equal(Object.keys(filled.table.cells).length, 4);
  const shown = paste(sheet(3, 1), [0, 2], { r1: 1, c1: 0, r2: 1, c2: 0 }, [
    ["x"],
    ["y"],
  ]);
  assert.equal(shown.table.cells["2,0"]?.text, "x", "lands in the shown row");
  assert.equal(shown.table.rows.length, 3, "a filtered view does not grow");
});

test("sorting and filtering only change the rows shown", () => {
  let t = sheet(5, 2);
  t = setText(t, 0, 0, "担当");
  ["トワ", "ナオ", "カイ", ""].forEach((name, i) => {
    t = setText(t, i + 1, 0, name);
  });
  t = setText(t, 1, 1, "roblox_games");
  t = setText(t, 3, 1, "manga_maker");
  assert.deepEqual(viewOrder(t, null, {}), [0, 1, 2, 3, 4]);
  assert.deepEqual(
    viewOrder(t, { c: 0, dir: 1 }, {}),
    [0, 3, 1, 2, 4],
    "the header stays on top; empty cells go last",
  );
  assert.deepEqual(viewOrder(t, { c: 0, dir: -1 }, {}), [0, 2, 1, 3, 4]);
  assert.deepEqual(
    viewOrder(t, null, { 1: ["manga_maker", ""] }),
    [0, 2, 3, 4],
  );
  assert.deepEqual(columnValues(t, 1), ["manga_maker", "roblox_games", ""]);
  const merged = merge(t, { r1: 1, c1: 1, r2: 2, c2: 1 });
  assert.deepEqual(
    viewOrder(merged, null, { 1: ["roblox_games"] }),
    [0, 1, 2],
    "a merged cell's text counts for every row it covers",
  );
});

test("fill down copies the top row into the rows under it", () => {
  let t = setStyle(
    setText(sheet(3, 1), 0, 0, "毎日"),
    { r1: 0, c1: 0, r2: 0, c2: 0 },
    { bold: true },
  );
  t = fillDown(t, [0, 1, 2], { r1: 0, c1: 0, r2: 2, c2: 0 });
  assert.deepEqual(t.cells["2,0"], { text: "毎日", bold: true });
});
