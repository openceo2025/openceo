import assert from "node:assert/strict";
import test from "node:test";

import { orgTableFrom, type OrgTable } from "./org-table.ts";
import {
  cellsNaming,
  orgTableBrief,
  orgTableRead,
  sheetLines,
} from "./org-reading.ts";

/**
 * How an employee reads the organization table (CO-084, ADR 0108). Fixed
 * here: the sheet is shown as written, under spreadsheet names, whatever its
 * layout; a merge's other cells say where its text is and every merge is
 * listed; colours are told; the clue to their own place is where their name
 * is written; and the brief says the table is not approval, who may change
 * it, and to ask when it is unclear.
 */

const AT = "2026-11-04T00:00:00.000Z";

function table(raw: Record<string, unknown>): OrgTable {
  const out = orgTableFrom(
    {
      columns: [{ width: 100 }, { width: 100 }, { width: 100 }, { width: 100 }],
      rows: [{}, {}, {}, {}, {}, {}],
      header: 1,
      ...raw,
    },
    AT,
  );
  assert.notEqual(typeof out, "string", String(out));
  return out as OrgTable;
}

/** Groups down the side, people beside them, a title across the top. */
const COMPANY = table({
  cells: {
    "0,0": { text: "組織表", bg: "#1f3a5f", color: "#ffffff", bold: true },
    "1,0": { text: "グループ", bg: "#dbe7f5" },
    "1,1": { text: "担当", bg: "#dbe7f5" },
    "1,2": { text: "やること", bg: "#dbe7f5" },
    "2,0": { text: "発信" },
    "2,1": { text: "ナオ" },
    "2,2": { text: "note を毎日\n最大20本" },
    "3,2": { text: "X で告知 | 毎日" },
    "4,1": { text: "サクラ冠" },
    "4,2": { text: "冠の Web アプリ", bg: "#fff2cc" },
  },
  merges: [
    { r: 0, c: 0, rows: 1, cols: 3 },
    { r: 2, c: 0, rows: 3, cols: 1 },
    { r: 2, c: 1, rows: 2, cols: 1 },
  ],
});

test("the sheet reads as written: letters and numbers, merges pointing to their text", () => {
  const lines = sheetLines(COMPANY);
  assert.deepEqual(lines.slice(0, 7), [
    "|   | A | B | C |",
    "|---|---|---|---|",
    "| 1 | 組織表 | ← | ← |",
    "| 2 | グループ | 担当 | やること |",
    "| 3 | 発信 | ナオ | note を毎日<br>最大20本 |",
    "| 4 | ↑ | ↑ | X で告知 \\| 毎日 |",
    "| 5 | ↑ | サクラ冠 | 冠の Web アプリ |",
  ]);
  assert.ok(
    !lines.some((line) => line.startsWith("| 6 ")),
    "rows and columns nobody wrote in are left out",
  );
  assert.ok(!lines[0]?.includes(" D "), "the empty fourth column too");
  assert.ok(lines.includes("- A1:C1「組織表」"));
  assert.ok(
    lines.includes("- A3:A5「発信」"),
    "every merge is listed with its text",
  );
  assert.ok(lines.includes("- B3:B4「ナオ」"));
});

test("a block merged both ways points up and left from its inside", () => {
  const block = table({
    cells: { "0,0": { text: "まとめ" } },
    merges: [{ r: 0, c: 0, rows: 2, cols: 2 }],
  });
  assert.deepEqual(sheetLines(block).slice(2, 4), [
    "| 1 | まとめ | ← |",
    "| 2 | ↑ | ↖ |",
  ]);
});

test("colours are told as a person sees them, in blocks", () => {
  const lines = sheetLines(COMPANY);
  assert.ok(lines.includes("- 塗り 紺（#1f3a5f）: A1"));
  assert.ok(lines.includes("- 塗り 薄い青（#dbe7f5）: A2:C2"));
  assert.ok(lines.includes("- 塗り 黄（#fff2cc）: C5"));
  assert.ok(lines.includes("- 文字の色 白（#ffffff）: A1"));
});

test("a name is found where it is written alone first, then where it is part of a cell", () => {
  assert.deepEqual(cellsNaming(COMPANY, "ナオ"), [
    { address: "B3", range: "B3:B4", exact: true, rows: [2, 3] },
  ]);
  assert.deepEqual(
    cellsNaming(COMPANY, "冠").map((one) => one.address),
    ["B5", "C5"],
    "nobody called just 冠: the cells that contain it, as a clue only",
  );
  assert.equal(cellsNaming(COMPANY, "サクラ冠")[0]?.exact, true);
  assert.deepEqual(cellsNaming(COMPANY, "ミツキ"), []);
  assert.deepEqual(cellsNaming(COMPANY, "  "), []);
});

test("what a merge hides is not read: only its top-left shows", () => {
  // The first table writes the name in every row before merging them.
  const kept = table({
    cells: {
      "2,1": { text: "ナオ" },
      "3,1": { text: "ナオ", bg: "#fff2cc" },
      "4,1": { text: "ナオ" },
    },
    merges: [{ r: 2, c: 1, rows: 3, cols: 1 }],
  });
  assert.deepEqual(
    cellsNaming(kept, "ナオ").map((one) => one.address),
    ["B3"],
  );
  assert.ok(!sheetLines(kept).some((line) => line.startsWith("- 塗り")));
});

test("a sheet with people across the top is read the same way", () => {
  const matrix = table({
    header: 0,
    cells: {
      "0,1": { text: "ナオ" },
      "0,2": { text: "カイ" },
      "1,0": { text: "note" },
      "1,1": { text: "毎日" },
      "2,0": { text: "マンガ" },
      "2,2": { text: "週1" },
    },
  });
  assert.equal(cellsNaming(matrix, "カイ")[0]?.address, "C1");
  assert.deepEqual(sheetLines(matrix).slice(2, 5), [
    "| 1 |  | ナオ | カイ |",
    "| 2 | note | 毎日 |  |",
    "| 3 | マンガ |  | 週1 |",
  ]);
});

test("the brief tells how to read it, where they are, and that it approves nothing", () => {
  const brief = orgTableBrief({
    table: COMPANY,
    seeded: false,
    name: "ナオ",
  }).join("\n");
  assert.match(brief, /^# 組織表/u);
  assert.match(brief, /人が表を見るように/u);
  assert.match(brief, /B3（B3:B4 に結合）/u);
  assert.match(brief, /勝手に決めずに社長に聞いて/u);
  assert.match(brief, /承認ではありません/u);
  assert.match(brief, /自動で予定を作ることはありません/u);
  assert.match(brief, /schedule_later の繰り返し/u);
  assert.match(brief, /edit_org_table/u);
  assert.match(brief, new RegExp(`based_on にこの文字.*|版: ${AT}`, "u"));
  assert.doesNotMatch(
    brief,
    /\| 5 \| ↑ \| サクラ冠 \|/u,
    "another person's row is left to read_org_table (CO-139)",
  );

  const lost = orgTableBrief({
    table: COMPANY,
    seeded: true,
    name: "ミツキ",
  }).join("\n");
  assert.match(lost, /「ミツキ」が見つかりません/u);
  assert.match(lost, /社長に聞いてください/u);
  assert.match(lost, /まだ社長が保存していない/u);
});

test("the brief keeps the header and their own rows only, and points to the rest (CO-139)", () => {
  const brief = orgTableBrief({
    table: COMPANY,
    seeded: false,
    name: "サクラ冠",
  });
  const text = brief.join("\n");
  assert.match(text, /read_org_table/u);
  assert.ok(brief.includes("| 2 | グループ | 担当 | やること |"));
  assert.ok(brief.some((line) => line.startsWith("| 5 | ↑ | サクラ冠")));
  assert.ok(
    !brief.some((line) => line.startsWith("| 3 ")),
    "another person's rows are left to read_org_table",
  );
  assert.match(text, /edit_org_table/u, "offered when not said otherwise");

  const member = orgTableBrief({
    table: COMPANY,
    seeded: false,
    name: "サクラ冠",
    mayEdit: false,
  }).join("\n");
  assert.doesNotMatch(member, /edit_org_table/u, "not told of a tool it lacks");
  assert.match(member, /秘書かチームのリーダー/u);
});

test("read_org_table answers the whole sheet, or says where to go on", () => {
  const whole = orgTableRead(COMPANY, false);
  assert.match(whole, /組織表（5 行、C 列まで）/u);
  assert.match(whole, /\| 5 \| ↑ \| サクラ冠/u);
  assert.doesNotMatch(whole, /from_row/u);

  const first = orgTableRead(COMPANY, false, 1, 60);
  assert.match(first, /from_row: \d/u);
  const next = Number(/from_row: (\d+)/u.exec(first)?.[1]);
  const rest = orgTableRead(COMPANY, false, next, 60_000);
  assert.match(rest, /\| 5 \| ↑ \| サクラ冠/u);
});
