import assert from "node:assert/strict";
import test from "node:test";

import {
  addressAt,
  addressOf,
  applyEdit,
  editFrom,
  rangeOf,
  type EmployeeEdit,
} from "./org-edit.ts";
import { cellKey, orgTableFrom, textGrid, type OrgTable } from "./org-table.ts";

/**
 * What an employee the owner asked changes in the organization table
 * (CO-084, ADR 0108). Fixed here: cells are named as a spreadsheet names
 * them; rows go in and out with merges growing and shrinking as a
 * spreadsheet's do; text is written only where it shows; and anything the
 * tool was not given (looks, columns, merges) is left as the owner made it.
 */

const AT = "2026-11-04T00:00:00.000Z";

function sheet(): OrgTable {
  const out = orgTableFrom(
    {
      columns: [{ width: 100 }, { width: 100 }, { width: 100 }],
      rows: [{}, {}, {}, {}, {}],
      header: 0,
      cells: {
        "0,0": { text: "グループ", bold: true },
        "0,1": { text: "担当" },
        "0,2": { text: "やること" },
        "1,0": { text: "発信", bg: "#fff2cc" },
        "1,1": { text: "ナオ" },
        "1,2": { text: "note" },
        "2,2": { text: "X" },
        "3,1": { text: "カイ" },
      },
      merges: [{ r: 1, c: 0, rows: 3, cols: 1 }],
    },
    AT,
  );
  assert.notEqual(typeof out, "string", String(out));
  return out as OrgTable;
}

function edited(edit: EmployeeEdit): OrgTable {
  const out = applyEdit(sheet(), edit);
  assert.notEqual(typeof out, "string", String(out));
  return out as OrgTable;
}

test("cells are named as a spreadsheet names them", () => {
  assert.equal(addressOf(4, 1), "B5");
  assert.equal(addressOf(0, 26), "AA1");
  assert.deepEqual(addressAt("b5"), { r: 4, c: 1 });
  assert.deepEqual(addressAt("AA1"), { r: 0, c: 26 });
  assert.equal(addressAt("5B"), null);
  assert.equal(addressAt("B0"), null);
  assert.equal(rangeOf({ r: 1, c: 0, rows: 3, cols: 1 }), "A2:A4");
});

test("what the tool is given is checked before anything changes", () => {
  assert.match(String(editFrom({})), /変えることがありません/u);
  assert.match(
    String(editFrom({ insert_rows_after: 2, delete_rows: "3" })),
    /別々に/u,
  );
  assert.match(String(editFrom({ delete_rows: "3-4" })), /7:9/u);
  assert.match(
    String(editFrom({ cells: { 五: "x" } })),
    /セルの名前ではありません/u,
  );
  assert.match(String(editFrom({ cells: { B2: 3 } })), /文字で/u);
  assert.match(String(editFrom({ insert_rows_after: 1, count: 99 })), /count/u);
  assert.deepEqual(editFrom({ cells: { b2: "ミツキ" } }), {
    cells: { B2: "ミツキ" },
  });
});

test("a cell is written, and keeps the look the owner gave it", () => {
  const out = edited({ cells: { A2: "発信チーム", C3: "" } });
  assert.deepEqual(out.cells[cellKey(1, 0)], {
    text: "発信チーム",
    bg: "#fff2cc",
  });
  assert.equal(
    out.cells[cellKey(2, 2)],
    undefined,
    "an empty string empties it",
  );
});

test("rows put in inside a merged group join it; under it, they do not", () => {
  const inside = edited({ insertRowsAfter: 2, cells: { B4: "ミツキ" } });
  assert.deepEqual(inside.merges, [{ r: 1, c: 0, rows: 4, cols: 1 }]);
  assert.equal(textGrid(inside)[3]?.[0], "発信", "the new row is in the group");
  assert.equal(textGrid(inside)[3]?.[1], "ミツキ");
  assert.equal(inside.rows.length, 6);

  const under = edited({ insertRowsAfter: 4, count: 2 });
  assert.deepEqual(under.merges, [{ r: 1, c: 0, rows: 3, cols: 1 }]);
  assert.equal(under.rows.length, 7);

  const top = edited({ insertRowsAfter: 0 });
  assert.equal(top.header, 1, "the header row moves down with its row");
});

test("rows taken out take their cells, and the merge shrinks", () => {
  const out = edited({ deleteRows: "3:4" });
  assert.equal(out.rows.length, 3);
  assert.deepEqual(out.merges, [], "one cell left is no merge");
  assert.equal(textGrid(out)[1]?.[1], "ナオ");
  assert.match(
    String(applyEdit(sheet(), { deleteRows: "9" })),
    /表の中にありません/u,
  );
  assert.match(
    String(applyEdit(sheet(), { deleteRows: "1:5" })),
    /すべて消す/u,
  );
});

test("text is written only where it shows", () => {
  assert.match(
    String(applyEdit(sheet(), { cells: { A3: "x" } })),
    /A3 は A2:A4 の結合の中です。書くなら A2/u,
  );
  assert.match(String(applyEdit(sheet(), { cells: { D1: "x" } })), /表の外/u);
  assert.match(String(applyEdit(sheet(), { cells: { A9: "x" } })), /表の外/u);
  assert.match(
    String(applyEdit(sheet(), { insertRowsAfter: 9 })),
    /それより後には足せません/u,
  );
  assert.match(
    String(applyEdit(sheet(), { cells: { B2: "あ".repeat(2001) } })),
    /2000 文字/u,
  );
});
