import {
  ORG_LIMITS,
  cellKey,
  type OrgCell,
  type OrgMerge,
  type OrgTable,
} from "./org-table.ts";

/**
 * Changes to the organization table that both its writers make (ADR 0108):
 * the owner's screen, and an employee the owner asked (`edit_org_table`).
 *
 * Every change returns a new table: rows and columns go in and out with the
 * cells, merges and header moving with them, the way a spreadsheet moves
 * them. Cells are named as a spreadsheet names them, "B5". The server checks
 * the result again before it is kept. Pure.
 */

export type Axis = "rows" | "columns";

export function parseKey(key: string): [number, number] {
  const [r, c] = key.split(",").map(Number);
  return [r ?? 0, c ?? 0];
}

/** The cells with one changed; a cell left with nothing in it is not kept. */
export function withCell(
  cells: Readonly<Record<string, OrgCell>>,
  key: string,
  cell: OrgCell | null,
): Record<string, OrgCell> {
  const out = { ...cells };
  if (cell && (cell.text || Object.keys(cell).length > 1)) out[key] = cell;
  else delete out[key];
  return out;
}

export function setText(
  table: OrgTable,
  r: number,
  c: number,
  text: string,
): OrgTable {
  const key = cellKey(r, c);
  const current = table.cells[key] ?? { text: "" };
  return {
    ...table,
    cells: withCell(table.cells, key, {
      ...current,
      text: text.slice(0, ORG_LIMITS.cellText),
    }),
  };
}

/**
 * Puts `count` empty rows or columns in before index `at` (at the end when
 * `at` is the length). A merge that spans the place grows; the header row
 * moves down with its row.
 */
export function insert(
  table: OrgTable,
  axis: Axis,
  at: number,
  count = 1,
): OrgTable {
  const byRow = axis === "rows";
  const limit = byRow ? ORG_LIMITS.rows : ORG_LIMITS.columns;
  const length = byRow ? table.rows.length : table.columns.length;
  const n = Math.max(0, Math.min(count, limit - length));
  if (n === 0) return table;
  const cells: Record<string, OrgCell> = {};
  for (const [key, cell] of Object.entries(table.cells)) {
    const [r, c] = parseKey(key);
    const index = byRow ? r : c;
    const moved = index >= at ? index + n : index;
    cells[byRow ? cellKey(moved, c) : cellKey(r, moved)] = cell;
  }
  const merges = table.merges.map((one) => {
    const start = byRow ? one.r : one.c;
    const size = byRow ? one.rows : one.cols;
    if (start >= at) {
      return byRow ? { ...one, r: one.r + n } : { ...one, c: one.c + n };
    }
    if (start + size > at) {
      return byRow
        ? { ...one, rows: one.rows + n }
        : { ...one, cols: one.cols + n };
    }
    return one;
  });
  const blank = Array.from({ length: n }, () => ({}));
  if (byRow) {
    return {
      ...table,
      rows: [...table.rows.slice(0, at), ...blank, ...table.rows.slice(at)],
      header: table.header >= at ? table.header + n : table.header,
      cells,
      merges,
    };
  }
  const width =
    table.columns[Math.min(at, table.columns.length - 1)]?.width ?? 120;
  return {
    ...table,
    columns: [
      ...table.columns.slice(0, at),
      ...blank.map(() => ({ width })),
      ...table.columns.slice(at),
    ],
    cells,
    merges,
  };
}

/**
 * Takes out rows or columns `from`..`from + count - 1`, never the last one.
 * A merge loses what was taken out of it, and goes when one cell is left;
 * when its top-left goes, its text and look move to its new top-left. The
 * header stays on its row, or moves to where that row was.
 */
export function remove(
  table: OrgTable,
  axis: Axis,
  from: number,
  count = 1,
): OrgTable {
  const byRow = axis === "rows";
  const length = byRow ? table.rows.length : table.columns.length;
  const to = Math.min(length, from + count);
  const n = to - from;
  if (n <= 0 || n >= length) return table;
  const shift = (index: number) => (index >= to ? index - n : index);
  const gone = (index: number) => index >= from && index < to;

  // Merges first, so a merge whose top-left goes can keep that cell.
  const carried: Record<string, OrgCell> = {};
  const merges: OrgMerge[] = [];
  for (const one of table.merges) {
    const start = byRow ? one.r : one.c;
    const size = byRow ? one.rows : one.cols;
    const end = start + size;
    const cut = Math.max(0, Math.min(end, to) - Math.max(start, from));
    const left = size - cut;
    if (left <= 0) continue;
    const newStart = start < from ? start : start < to ? from : start - n;
    const next = byRow
      ? { ...one, r: newStart, rows: left }
      : { ...one, c: newStart, cols: left };
    if (gone(start)) {
      const cell = table.cells[cellKey(one.r, one.c)];
      if (cell) carried[cellKey(next.r, next.c)] = cell;
    }
    if (next.rows * next.cols >= 2) merges.push(next);
  }
  const cells: Record<string, OrgCell> = {};
  for (const [key, cell] of Object.entries(table.cells)) {
    const [r, c] = parseKey(key);
    const index = byRow ? r : c;
    if (gone(index)) continue;
    const moved = shift(index);
    cells[byRow ? cellKey(moved, c) : cellKey(r, moved)] = cell;
  }
  for (const [key, cell] of Object.entries(carried)) {
    if (!cells[key]?.text) cells[key] = cell;
  }
  if (byRow) {
    return {
      ...table,
      rows: [...table.rows.slice(0, from), ...table.rows.slice(to)],
      header: gone(table.header)
        ? Math.min(from, length - n - 1)
        : shift(table.header),
      cells,
      merges,
    };
  }
  return {
    ...table,
    columns: [...table.columns.slice(0, from), ...table.columns.slice(to)],
    cells,
    merges,
  };
}

/** The spreadsheet name of a column: A, B, … Z, AA. */
export function columnName(c: number): string {
  let n = c + 1;
  let out = "";
  while (n > 0) {
    const rest = (n - 1) % 26;
    out = String.fromCharCode(65 + rest) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/** "B5" for row 4, column 1 (both from 0). */
export function addressOf(r: number, c: number): string {
  return `${columnName(c)}${String(r + 1)}`;
}

/** Row and column (from 0) of "B5", or null when it is not a cell's name. */
export function addressAt(
  address: string,
): { readonly r: number; readonly c: number } | null {
  const found = /^([A-Z]{1,2})([1-9]\d{0,3})$/u.exec(
    address.trim().toUpperCase(),
  );
  if (!found) return null;
  let c = 0;
  for (const letter of found[1] ?? "") c = c * 26 + (letter.charCodeAt(0) - 64);
  return { r: Number(found[2]) - 1, c: c - 1 };
}

/** "A3:A5" for a merge, as a spreadsheet names the block. */
export function rangeOf(merge: OrgMerge): string {
  return `${addressOf(merge.r, merge.c)}:${addressOf(
    merge.r + merge.rows - 1,
    merge.c + merge.cols - 1,
  )}`;
}

/** The merge a cell is part of, or null. */
export function mergeOver(
  table: OrgTable,
  r: number,
  c: number,
): OrgMerge | null {
  return (
    table.merges.find(
      (one) =>
        r >= one.r &&
        r < one.r + one.rows &&
        c >= one.c &&
        c < one.c + one.cols,
    ) ?? null
  );
}

/**
 * What an employee the owner asked changes in the table (`edit_org_table`):
 * rows put in or taken out first, then cells written, by their names after
 * that. Only text: the look, the columns and the merges are the owner's
 * screen's. A cell inside a merge is written at the merge's top-left, as a
 * spreadsheet would; naming another cell of it is refused, so nothing lands
 * where it does not show.
 */
export interface EmployeeEdit {
  /** Put empty rows in after this row (1 is the first; 0 is above it). */
  readonly insertRowsAfter?: number;
  /** Take these rows out: "7", or "7:9". */
  readonly deleteRows?: string;
  /** How many rows to put in. */
  readonly count?: number;
  /** "E5" → what it says. */
  readonly cells?: Readonly<Record<string, string>>;
}

export const EDIT_LIMITS = { cells: 200, rows: 20 } as const;

export function editFrom(value: unknown): EmployeeEdit | string {
  const raw = (value ?? {}) as Record<string, unknown>;
  const out: {
    insertRowsAfter?: number;
    deleteRows?: string;
    count?: number;
    cells?: Record<string, string>;
  } = {};
  const after = raw["insert_rows_after"];
  if (after !== undefined && after !== null) {
    if (typeof after !== "number" || !Number.isInteger(after) || after < 0) {
      return "insert_rows_after は 0 以上の行の番号です。";
    }
    out.insertRowsAfter = after;
  }
  const count = raw["count"];
  if (count !== undefined && count !== null) {
    if (
      typeof count !== "number" ||
      !Number.isInteger(count) ||
      count < 1 ||
      count > EDIT_LIMITS.rows
    ) {
      return `count は 1〜${String(EDIT_LIMITS.rows)} です。`;
    }
    out.count = count;
  }
  const rows = raw["delete_rows"];
  if (rows !== undefined && rows !== null && rows !== "") {
    if (typeof rows !== "string" || !/^\d{1,3}(?::\d{1,3})?$/u.test(rows)) {
      return "delete_rows は「7」か「7:9」のように書いてください。";
    }
    out.deleteRows = rows;
  }
  if (out.insertRowsAfter !== undefined && out.deleteRows !== undefined) {
    return "行を足すのと消すのは、別々に頼んでください。";
  }
  const cells = raw["cells"];
  if (cells !== undefined && cells !== null) {
    if (typeof cells !== "object" || Array.isArray(cells)) {
      return 'cells は { "E5": "書くこと" } の形で書いてください。';
    }
    const entries = Object.entries(cells as Record<string, unknown>);
    if (entries.length > EDIT_LIMITS.cells) {
      return `一度に書けるセルは ${String(EDIT_LIMITS.cells)} までです。`;
    }
    const written: Record<string, string> = {};
    for (const [address, text] of entries) {
      if (!addressAt(address))
        return `「${address}」はセルの名前ではありません。`;
      if (typeof text !== "string") {
        return `${address} に書くことは文字で渡してください。`;
      }
      written[address.trim().toUpperCase()] = text;
    }
    out.cells = written;
  }
  if (
    out.insertRowsAfter === undefined &&
    out.deleteRows === undefined &&
    !out.cells
  ) {
    return "変えることがありません。";
  }
  return out;
}

/** The table with the edit made, or why it cannot be. */
export function applyEdit(
  table: OrgTable,
  edit: EmployeeEdit,
): OrgTable | string {
  let next = table;
  if (edit.insertRowsAfter !== undefined) {
    if (edit.insertRowsAfter > next.rows.length) {
      return `表は ${String(next.rows.length)} 行です。それより後には足せません。`;
    }
    const count = edit.count ?? 1;
    if (next.rows.length + count > ORG_LIMITS.rows) {
      return `行は ${String(ORG_LIMITS.rows)} 行までです。`;
    }
    next = insert(next, "rows", edit.insertRowsAfter, count);
  }
  if (edit.deleteRows !== undefined) {
    const [first, last] = edit.deleteRows.split(":").map(Number) as [
      number,
      number | undefined,
    ];
    const end = last ?? first;
    if (first < 1 || end < first || end > next.rows.length) {
      return `消す行が表の中にありません（表は ${String(next.rows.length)} 行です）。`;
    }
    if (end - first + 1 >= next.rows.length) {
      return "表の行をすべて消すことはできません。";
    }
    next = remove(next, "rows", first - 1, end - first + 1);
  }
  for (const [address, text] of Object.entries(edit.cells ?? {})) {
    const at = addressAt(address);
    if (!at) return `「${address}」はセルの名前ではありません。`;
    if (at.r >= next.rows.length || at.c >= next.columns.length) {
      return `${address} は表の外です（表は ${String(next.rows.length)} 行、${columnName(next.columns.length - 1)} 列までです）。`;
    }
    const merge = mergeOver(next, at.r, at.c);
    if (merge && (merge.r !== at.r || merge.c !== at.c)) {
      return `${address} は ${rangeOf(merge)} の結合の中です。書くなら ${addressOf(merge.r, merge.c)} に書いてください。`;
    }
    if (text.length > ORG_LIMITS.cellText) {
      return `1つのセルは ${String(ORG_LIMITS.cellText)} 文字までです。`;
    }
    next = setText(next, at.r, at.c, text.replace(/\r\n?/gu, "\n"));
  }
  return next;
}
