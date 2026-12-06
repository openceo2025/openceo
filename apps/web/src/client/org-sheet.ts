import {
  ORG_LIMITS,
  cellKey,
  columnName,
  insert,
  parseKey as parse,
  remove,
  setText,
  textGrid,
  withCell,
  type OrgCell,
  type OrgMerge,
  type OrgTable,
} from "@openceo/integration-company";

/**
 * What the organization table's screen does to the table (ADR 0108).
 *
 * Writing a cell, putting rows and columns in and taking them out live with
 * the table itself (`org-edit.ts`), because an employee the owner asked
 * makes them too (`edit_org_table`, CO-084); they are passed on from here.
 *
 * Every change returns a new table: rows and columns go in and out with the
 * cells, merges and header moving with them, the way a spreadsheet moves
 * them. The screen only draws and calls these; the server checks the result
 * again before it is kept. Pure.
 */

export { columnName, insert, remove, setText };

/** A block of cells, inclusive, top-left first. */
export interface Rect {
  readonly r1: number;
  readonly c1: number;
  readonly r2: number;
  readonly c2: number;
}

export function rectOf(
  a: { readonly r: number; readonly c: number },
  b: { readonly r: number; readonly c: number },
): Rect {
  return {
    r1: Math.min(a.r, b.r),
    c1: Math.min(a.c, b.c),
    r2: Math.max(a.r, b.r),
    c2: Math.max(a.c, b.c),
  };
}

function mergeRect(merge: OrgMerge): Rect {
  return {
    r1: merge.r,
    c1: merge.c,
    r2: merge.r + merge.rows - 1,
    c2: merge.c + merge.cols - 1,
  };
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.r1 <= b.r2 && b.r1 <= a.r2 && a.c1 <= b.c2 && b.c1 <= a.c2;
}

/** The merge a cell is part of, or null. */
export function mergeAt(
  table: OrgTable,
  r: number,
  c: number,
): OrgMerge | null {
  return (
    table.merges.find((one) =>
      overlaps(mergeRect(one), { r1: r, c1: c, r2: r, c2: c }),
    ) ?? null
  );
}

/** The rect grown until no merge sticks out of it, as a spreadsheet selects. */
export function grown(table: OrgTable, rect: Rect): Rect {
  let out = rect;
  for (let changed = true; changed;) {
    changed = false;
    for (const merge of table.merges) {
      const m = mergeRect(merge);
      if (!overlaps(out, m)) continue;
      const next = {
        r1: Math.min(out.r1, m.r1),
        c1: Math.min(out.c1, m.c1),
        r2: Math.max(out.r2, m.r2),
        c2: Math.max(out.c2, m.c2),
      };
      if (
        next.r1 !== out.r1 ||
        next.c1 !== out.c1 ||
        next.r2 !== out.r2 ||
        next.c2 !== out.c2
      ) {
        out = next;
        changed = true;
      }
    }
  }
  return out;
}

/** The look a cell can be given; null takes that part away. */
export interface StylePatch {
  readonly bg?: string | null;
  readonly color?: string | null;
  readonly bold?: boolean;
  readonly align?: "left" | "center" | "right" | null;
}

/** Gives every cell in the rect the look; a merge is styled by its top-left. */
export function setStyle(
  table: OrgTable,
  rect: Rect,
  patch: StylePatch,
): OrgTable {
  let cells: Record<string, OrgCell> = { ...table.cells };
  for (let r = rect.r1; r <= rect.r2; r += 1) {
    for (let c = rect.c1; c <= rect.c2; c += 1) {
      const key = cellKey(r, c);
      const next: Record<string, unknown> = {
        ...(cells[key] ?? { text: "" }),
      };
      for (const [name, value] of Object.entries(patch)) {
        if (value === null || value === false) delete next[name];
        else if (value !== undefined) next[name] = value;
      }
      cells = withCell(cells, key, next as unknown as OrgCell);
    }
  }
  return { ...table, cells };
}

/** Empties the text of every cell in the rect, keeping their look. */
export function clearText(table: OrgTable, rect: Rect): OrgTable {
  let cells: Record<string, OrgCell> = { ...table.cells };
  for (let r = rect.r1; r <= rect.r2; r += 1) {
    for (let c = rect.c1; c <= rect.c2; c += 1) {
      const key = cellKey(r, c);
      const cell = cells[key];
      if (cell) cells = withCell(cells, key, { ...cell, text: "" });
    }
  }
  return { ...table, cells };
}

/**
 * Merges the rect, grown to whole merges, into one cell. The top-left keeps
 * its text, or the first text in the block when it has none; the other
 * cells' text goes, as a spreadsheet warns it will.
 */
export function merge(table: OrgTable, wanted: Rect): OrgTable {
  const rect = grown(table, wanted);
  if (rect.r1 === rect.r2 && rect.c1 === rect.c2) return table;
  const inside = (key: string) => {
    const [r, c] = parse(key);
    return r >= rect.r1 && r <= rect.r2 && c >= rect.c1 && c <= rect.c2;
  };
  const top = cellKey(rect.r1, rect.c1);
  const first = Object.keys(table.cells)
    .filter(inside)
    .map((key) => ({ key, at: parse(key) }))
    .sort((a, b) => a.at[0] - b.at[0] || a.at[1] - b.at[1])
    .find((one) => table.cells[one.key]?.text);
  const kept = table.cells[top] ?? { text: "" };
  const text = kept.text || (first ? (table.cells[first.key]?.text ?? "") : "");
  let cells: Record<string, OrgCell> = {};
  for (const [key, cell] of Object.entries(table.cells)) {
    if (!inside(key)) cells[key] = cell;
  }
  cells = withCell(cells, top, { ...kept, text });
  return {
    ...table,
    cells,
    merges: [
      ...table.merges.filter((one) => !overlaps(mergeRect(one), rect)),
      {
        r: rect.r1,
        c: rect.c1,
        rows: rect.r2 - rect.r1 + 1,
        cols: rect.c2 - rect.c1 + 1,
      },
    ],
  };
}

/** Takes away every merge that touches the rect. */
export function unmerge(table: OrgTable, rect: Rect): OrgTable {
  return {
    ...table,
    merges: table.merges.filter((one) => !overlaps(mergeRect(one), rect)),
  };
}

/** Sets the columns' width, inside what the server keeps. */
export function setWidth(
  table: OrgTable,
  from: number,
  to: number,
  width: number,
): OrgTable {
  const w = Math.round(
    Math.max(ORG_LIMITS.width.min, Math.min(ORG_LIMITS.width.max, width)),
  );
  return {
    ...table,
    columns: table.columns.map((one, c) =>
      c >= from && c <= to ? { width: w } : one,
    ),
  };
}

export interface SortBy {
  readonly c: number;
  readonly dir: 1 | -1;
}

/** By column, the values a row may have to be shown. */
export type Filters = Readonly<Record<number, readonly string[]>>;

/**
 * The rows the screen shows, in order: the header and the rows above it
 * first and as they are, then the rest that every filter lets through,
 * sorted when asked. Sorting and filtering only change what is shown, never
 * the table, so merged groups survive them.
 */
export function viewOrder(
  table: OrgTable,
  sort: SortBy | null,
  filters: Filters,
): number[] {
  const grid = textGrid(table);
  const all = table.rows.map((_, r) => r);
  const body = all
    .slice(table.header + 1)
    .filter((r) =>
      Object.entries(filters).every(([c, allowed]) =>
        allowed.includes(flat(grid[r]?.[Number(c)] ?? "")),
      ),
    );
  if (sort) {
    const value = (r: number) => flat(grid[r]?.[sort.c] ?? "");
    body.sort((a, b) => {
      const [x, y] = [value(a), value(b)];
      // Empty cells go last whichever way, as a spreadsheet sorts them.
      if (!x || !y) return (x ? 0 : 1) - (y ? 0 : 1);
      return x.localeCompare(y, "ja", { numeric: true }) * sort.dir;
    });
  }
  return [...all.slice(0, table.header + 1), ...body];
}

/** The different values below the header in a column, for its filter. */
export function columnValues(table: OrgTable, c: number): string[] {
  const grid = textGrid(table);
  const found = new Set<string>();
  for (let r = table.header + 1; r < table.rows.length; r += 1) {
    found.add(flat(grid[r]?.[c] ?? ""));
  }
  return [...found].sort((a, b) =>
    !a || !b ? (a ? 0 : 1) - (b ? 0 : 1) : a.localeCompare(b, "ja"),
  );
}

/** A cell's text as one line, the way filters compare it. */
export function flat(text: string): string {
  return text.replace(/\s+/gu, " ").trim();
}

/**
 * Cells as a spreadsheet copies them: a tab between cells, a line per row,
 * and a cell with a tab, a line break or a quote put in quotes, so Excel and
 * Google Sheets read it back as the same cells.
 */
export function toTsv(rows: readonly (readonly string[])[]): string {
  const quote = (text: string) =>
    /[\t\n\r"]/u.test(text) ? `"${text.replace(/"/gu, '""')}"` : text;
  return rows.map((row) => row.map(quote).join("\t")).join("\r\n");
}

/** The same cells as an HTML table, which Excel keeps as cells too. */
export function toHtmlTable(rows: readonly (readonly string[])[]): string {
  const escape = (text: string) =>
    text
      .replace(/&/gu, "&amp;")
      .replace(/</gu, "&lt;")
      .replace(/>/gu, "&gt;")
      .replace(/\n/gu, "<br>");
  const body = rows
    .map(
      (row) =>
        `<tr>${row.map((one) => `<td>${escape(one)}</td>`).join("")}</tr>`,
    )
    .join("");
  return `<table>${body}</table>`;
}

/** What a spreadsheet put on the clipboard, read back as cells. */
export function parseTsv(text: string): string[][] {
  const s = text.replace(/\r\n?/gu, "\n").replace(/\n$/u, "");
  let row: string[] = [];
  const out: string[][] = [row];
  let cell = "";
  let start = true;
  let quoted = false;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i] ?? "";
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (s[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else quoted = false;
      continue;
    }
    if (start && ch === '"') {
      quoted = true;
      start = false;
      continue;
    }
    start = false;
    if (ch === "\t") {
      row.push(cell);
      cell = "";
      start = true;
    } else if (ch === "\n") {
      row.push(cell);
      cell = "";
      row = [];
      out.push(row);
      start = true;
    } else cell += ch;
  }
  row.push(cell);
  return out;
}

/**
 * Writes pasted cells into the block's top-left and on, down and right.
 * The block is in shown rows (`view`), so a filtered paste lands in the
 * shown rows. When the rows are shown as they are, the table grows to take
 * what does not fit, up to its limits; otherwise what does not fit is left
 * out. One value pasted over a block fills the block, as a spreadsheet does.
 */
export function paste(
  table: OrgTable,
  view: readonly number[],
  block: Rect,
  data: readonly (readonly string[])[],
): { table: OrgTable; block: Rect } {
  const single = data.length === 1 && data[0]?.length === 1;
  const height = single ? block.r2 - block.r1 + 1 : data.length;
  const width = single
    ? block.c2 - block.c1 + 1
    : Math.max(...data.map((row) => row.length));
  let out = table;
  let rows = [...view];
  if (view.every((r, i) => r === i)) {
    const more = block.r1 + height - out.rows.length;
    if (more > 0) out = insert(out, "rows", out.rows.length, more);
    const wider = block.c1 + width - out.columns.length;
    if (wider > 0) out = insert(out, "columns", out.columns.length, wider);
    rows = out.rows.map((_, r) => r);
  }
  let r2 = block.r1;
  let c2 = block.c1;
  for (let i = 0; i < height; i += 1) {
    const r = rows[block.r1 + i];
    if (r === undefined) break;
    for (let j = 0; j < width; j += 1) {
      const c = block.c1 + j;
      if (c >= out.columns.length) break;
      out = setText(
        out,
        r,
        c,
        single ? (data[0]?.[0] ?? "") : (data[i]?.[j] ?? ""),
      );
      r2 = block.r1 + i;
      c2 = Math.max(c2, c);
    }
  }
  return { table: out, block: { r1: block.r1, c1: block.c1, r2, c2 } };
}

/** Copies the top row of the block, text and look, into the shown rows under it. */
export function fillDown(
  table: OrgTable,
  view: readonly number[],
  block: Rect,
): OrgTable {
  const top = view[block.r1];
  if (top === undefined) return table;
  const cells: Record<string, OrgCell> = { ...table.cells };
  for (let vr = block.r1 + 1; vr <= block.r2; vr += 1) {
    const r = view[vr];
    if (r === undefined) continue;
    for (let c = block.c1; c <= block.c2; c += 1) {
      const from = table.cells[cellKey(top, c)];
      if (from) cells[cellKey(r, c)] = from;
      else delete cells[cellKey(r, c)];
    }
  }
  return { ...table, cells };
}
