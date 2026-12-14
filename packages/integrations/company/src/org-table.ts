/**
 * The company's organization table, as the owner writes it (CO-082, ADR 0108).
 *
 * A free sheet, like one a company keeps in a spreadsheet: who does what, for
 * which project or account, how often and how much. The owner lays it out as
 * they like (columns, merged cells, colours), so nothing here knows what a
 * column means. Employees read the sheet itself, as a person would
 * (`org-reading.ts`). The owner changes it, and an employee the owner asked
 * (`org-edit.ts`). Pure.
 */

import type { Duty } from "./duties.ts";
import {
  OWNER,
  chartOf,
  withSecretary,
  type Organization,
} from "./organization.ts";
import type { Project } from "./work.ts";

export interface OrgCell {
  readonly text: string;
  /** Fill, `#rrggbb`. */
  readonly bg?: string;
  /** Text colour, `#rrggbb`. */
  readonly color?: string;
  readonly bold?: boolean;
  readonly align?: "left" | "center" | "right";
}

/** One block of cells shown as one, from its top-left cell. */
export interface OrgMerge {
  readonly r: number;
  readonly c: number;
  readonly rows: number;
  readonly cols: number;
}

export interface OrgTable {
  readonly version: 1;
  /** Each column's width in CSS pixels. */
  readonly columns: readonly { readonly width: number }[];
  readonly rows: readonly {
    readonly height?: number;
    readonly link?: string | undefined;
  }[];
  /** The row that names the columns. */
  readonly header: number;
  /** By `"row,column"`; an empty cell is not kept. */
  readonly cells: Readonly<Record<string, OrgCell>>;
  readonly merges: readonly OrgMerge[];
  /** When the owner last saved it; empty for a table not saved yet. */
  readonly updatedAt: string;
}

export const ORG_LIMITS = {
  rows: 300,
  columns: 30,
  cellText: 2000,
  /** The whole table, as JSON. */
  bytes: 512 * 1024,
  width: { min: 40, max: 800 },
  height: { min: 20, max: 400 },
} as const;

const COLOUR = /^#[0-9a-f]{6}$/iu;

export function cellKey(r: number, c: number): string {
  return `${r},${c}`;
}

/**
 * The table the owner sent, checked, or why it is not one. Nothing is
 * assumed: every size, colour and merge is checked here, because the owner's
 * screen is not what decides what is kept.
 */
export function orgTableFrom(
  value: unknown,
  updatedAt: string,
): OrgTable | string {
  const raw = (value ?? {}) as Record<string, unknown>;
  const columns = raw["columns"];
  const rows = raw["rows"];
  if (!Array.isArray(columns) || !Array.isArray(rows)) {
    return "表の形が読めません。";
  }
  if (columns.length < 1 || columns.length > ORG_LIMITS.columns) {
    return `列は 1〜${ORG_LIMITS.columns} 列にしてください。`;
  }
  if (rows.length < 1 || rows.length > ORG_LIMITS.rows) {
    return `行は 1〜${ORG_LIMITS.rows} 行にしてください。`;
  }
  const outColumns: { width: number }[] = [];
  for (const one of columns) {
    const width = (one ?? {}) as Record<string, unknown>;
    const w = width["width"];
    if (!isSize(w, ORG_LIMITS.width)) return "列の幅が読めません。";
    outColumns.push({ width: w });
  }
  const outRows: { height?: number; link?: string }[] = [];
  for (const one of rows) {
    const link = ((one ?? {}) as Record<string, unknown>)["link"];
    if (
      link !== undefined &&
      (typeof link !== "string" ||
        !/^(?:directory|(?:ref[0-9]+[ntg]\|)?[a-zA-Z0-9_-]{1,64}:[a-zA-Z0-9_-]{0,64})$/u.test(
          link,
        ))
    )
      return "同期IDが読めません。";
    const meta = link ? { link } : {};
    const h = ((one ?? {}) as Record<string, unknown>)["height"];
    if (h === undefined || h === null) {
      outRows.push(meta);
      continue;
    }
    if (!isSize(h, ORG_LIMITS.height)) return "行の高さが読めません。";
    outRows.push({ ...meta, height: h });
  }
  const header = raw["header"] ?? 0;
  if (
    typeof header !== "number" ||
    !Number.isInteger(header) ||
    header < 0 ||
    header >= outRows.length
  ) {
    return "見出しの行が表の中にありません。";
  }
  const cells: Record<string, OrgCell> = {};
  const rawCells = raw["cells"];
  if (rawCells !== undefined) {
    if (!rawCells || typeof rawCells !== "object" || Array.isArray(rawCells)) {
      return "セルが読めません。";
    }
    for (const [key, cell] of Object.entries(rawCells)) {
      const at = /^(\d{1,3}),(\d{1,2})$/u.exec(key);
      if (!at) return "セルの場所が読めません。";
      const r = Number(at[1]);
      const c = Number(at[2]);
      if (r >= outRows.length || c >= outColumns.length) {
        return "表の外にセルがあります。";
      }
      const checked = cellFrom(cell);
      if (typeof checked === "string") return checked;
      if (checked) cells[cellKey(r, c)] = checked;
    }
  }
  const merges: OrgMerge[] = [];
  const rawMerges = raw["merges"] ?? [];
  if (!Array.isArray(rawMerges)) return "結合が読めません。";
  const covered = new Set<string>();
  for (const one of rawMerges) {
    const m = (one ?? {}) as Record<string, unknown>;
    const [r, c, rs, cs] = [m["r"], m["c"], m["rows"], m["cols"]];
    if (![r, c, rs, cs].every((n) => typeof n === "number" && isInt(n))) {
      return "結合が読めません。";
    }
    const merge = { r, c, rows: rs, cols: cs } as OrgMerge;
    if (
      merge.r < 0 ||
      merge.c < 0 ||
      merge.rows < 1 ||
      merge.cols < 1 ||
      merge.rows * merge.cols < 2 ||
      merge.r + merge.rows > outRows.length ||
      merge.c + merge.cols > outColumns.length
    ) {
      return "結合が表からはみ出しています。";
    }
    for (const key of keysIn(merge)) {
      if (covered.has(key)) return "結合が重なっています。";
      covered.add(key);
    }
    merges.push(merge);
  }
  const table: OrgTable = {
    version: 1,
    columns: outColumns,
    rows: outRows,
    header,
    cells,
    merges,
    updatedAt,
  };
  if (JSON.stringify(table).length > ORG_LIMITS.bytes) {
    return "表が大きすぎます。";
  }
  return table;
}

function cellFrom(value: unknown): OrgCell | null | string {
  const raw = (value ?? {}) as Record<string, unknown>;
  const text = raw["text"] ?? "";
  if (typeof text !== "string") return "セルの文字が読めません。";
  if (text.length > ORG_LIMITS.cellText) {
    return `1つのセルは ${ORG_LIMITS.cellText} 文字までです。`;
  }
  const cell: {
    text: string;
    bg?: string;
    color?: string;
    bold?: boolean;
    align?: "left" | "center" | "right";
  } = { text: text.replace(/\r\n?/gu, "\n") };
  for (const name of ["bg", "color"] as const) {
    const colour = raw[name];
    if (colour === undefined || colour === null || colour === "") continue;
    if (typeof colour !== "string" || !COLOUR.test(colour)) {
      return "色は #rrggbb で書いてください。";
    }
    cell[name] = colour.toLowerCase();
  }
  if (raw["bold"] === true) cell.bold = true;
  const align = raw["align"];
  if (align === "left" || align === "center" || align === "right") {
    cell.align = align;
  } else if (align !== undefined && align !== null) {
    return "文字の寄せが読めません。";
  }
  const styled = Object.keys(cell).length > 1;
  return cell.text || styled ? cell : null;
}

function isInt(n: number): boolean {
  return Number.isInteger(n);
}

function isSize(
  n: unknown,
  range: { readonly min: number; readonly max: number },
): n is number {
  return typeof n === "number" && isInt(n) && n >= range.min && n <= range.max;
}

function keysIn(merge: OrgMerge): string[] {
  const out: string[] = [];
  for (let r = merge.r; r < merge.r + merge.rows; r += 1) {
    for (let c = merge.c; c < merge.c + merge.cols; c += 1) {
      out.push(cellKey(r, c));
    }
  }
  return out;
}

/**
 * What each cell reads as, merges filled in: a merged block's text belongs
 * to every cell it covers, so a row under a merged "group" still says which
 * group it is in.
 */
export function textGrid(table: OrgTable): string[][] {
  const grid = table.rows.map((_, r) =>
    table.columns.map((__, c) => table.cells[cellKey(r, c)]?.text ?? ""),
  );
  for (const merge of table.merges) {
    const text = grid[merge.r]?.[merge.c] ?? "";
    for (const key of keysIn(merge)) {
      const [r, c] = key.split(",").map(Number) as [number, number];
      const row = grid[r];
      if (row) row[c] = text;
    }
  }
  return grid;
}

/** What the first table is made from: the records the role tree kept. */
export interface OrgSeed {
  readonly employees: readonly { readonly id: string; readonly name: string }[];
  readonly organization: Organization;
  readonly duties: Readonly<Record<string, readonly Duty[]>>;
  readonly assignments: readonly {
    readonly projectId: string;
    readonly employeeId: string;
  }[];
  readonly projects: readonly Pick<Project, "id" | "name">[];
  readonly onLeave: readonly string[];
}

/**
 * The first table's columns: any kind of work fits them, a game, a web app,
 * a manga, a novel, music or articles, not only posting (the owner,
 * 2026-11-03). What the records do not say is left for the owner to write.
 */
const SEED_COLUMNS = [
  { name: "グループ", width: 130 },
  { name: "担当", width: 90 },
  { name: "役職", width: 150 },
  { name: "プロジェクト", width: 150 },
  { name: "やること", width: 280 },
  { name: "作るもの", width: 110 },
  { name: "頻度・時刻", width: 110 },
  { name: "量・目標", width: 110 },
  { name: "できあがりの形", width: 170 },
  { name: "社長の承認が要ること", width: 180 },
  { name: "メモ（見るところ）", width: 300 },
] as const;

const TITLE_BG = "#1f3a5f";
const HEADER_BG = "#dbe7f5";
const GROUP_BG = "#f3f6fa";

/**
 * The first table, from the role tree's records (ADR 0108): a title, a
 * header, then for each employee a row with their role's work in the
 * owner's words and one row per duty they keep, in reporting order from the
 * owner down, each group kept together. A team is everybody under one of
 * the owner's direct reports who has people under them; the rest are
 * 社長直属. The group and the person are merged down their rows, the way a
 * person would draw it.
 */
export function seedOrgTable(seed: OrgSeed): OrgTable {
  const organization = withSecretary(seed.organization);
  const chart = chartOf(organization, seed.employees);
  const nameOf = (id: string) =>
    seed.employees.find((one) => one.id === id)?.name ?? "";
  const bossOf = (id: string) => {
    const boss = organization.roles[id]?.reportsTo ?? OWNER;
    return seed.employees.some((one) => one.id === boss) ? boss : OWNER;
  };
  const topOf = (id: string) => {
    let at = id;
    const seen = new Set<string>();
    while (bossOf(at) !== OWNER && !seen.has(at)) {
      seen.add(at);
      at = bossOf(at);
    }
    return at;
  };
  const leads = new Set(
    seed.employees.map((one) => bossOf(one.id)).filter((id) => id !== OWNER),
  );
  const projectName = (id: string) =>
    seed.projects.find((one) => one.id === id)?.name ?? "";

  const body: { group: string; person: string; values: string[] }[] = [];
  for (const one of chart) {
    const role = organization.roles[one.id];
    const top = topOf(one.id);
    const group = leads.has(top) ? `${nameOf(top)}のチーム` : "社長直属";
    const away = seed.onLeave.includes(one.id) ? "休み中" : "";
    const duties = seed.duties[one.id] ?? [];
    // Their role in the owner's words, then each duty they keep: the
    // table is what they read for their role from now on (CO-084).
    if (duties.length === 0 || role?.mission) {
      const projects = seed.assignments
        .filter((pair) => pair.employeeId === one.id)
        .map((pair) => projectName(pair.projectId))
        .filter(Boolean);
      body.push({
        group,
        person: one.id,
        values: [
          group,
          one.name,
          role?.title ?? "",
          projects.join("、"),
          role?.mission ?? "",
          "",
          "",
          "",
          "",
          "",
          away,
        ],
      });
    }
    for (const duty of duties) {
      const said = `${duty.duty} ${duty.where}`;
      body.push({
        group,
        person: one.id,
        values: [
          group,
          one.name,
          role?.title ?? "",
          duty.project,
          duty.duty,
          "",
          frequencyIn(said),
          amountIn(duty.duty),
          "",
          "",
          [away, duty.where].filter(Boolean).join("\n"),
        ],
      });
    }
  }

  // Each group in one block, in the order the chart first reaches it.
  const order = [...new Set(body.map((line) => line.group))];
  body.sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group));

  const width = SEED_COLUMNS.length;
  const cells: Record<string, OrgCell> = {
    [cellKey(0, 0)]: {
      text: "OpenCEO 組織表",
      bg: TITLE_BG,
      color: "#ffffff",
      bold: true,
    },
  };
  SEED_COLUMNS.forEach((column, c) => {
    cells[cellKey(1, c)] = {
      text: column.name,
      bg: HEADER_BG,
      bold: true,
      align: "center",
    };
  });
  body.forEach((line, i) => {
    line.values.forEach((text, c) => {
      if (!text) return;
      cells[cellKey(i + 2, c)] =
        c === 0 ? { text, bg: GROUP_BG, bold: true } : { text };
    });
  });
  const merges: OrgMerge[] = [{ r: 0, c: 0, rows: 1, cols: width }];
  const runs = (column: number, same: (a: number, b: number) => boolean) => {
    let start = 0;
    for (let i = 1; i <= body.length; i += 1) {
      if (i < body.length && same(start, i)) continue;
      if (i - start > 1) {
        merges.push({ r: start + 2, c: column, rows: i - start, cols: 1 });
      }
      start = i;
    }
  };
  runs(0, (a, b) => body[a]?.group === body[b]?.group);
  // The person and their title, down their own rows.
  for (const column of [1, 2]) {
    runs(
      column,
      (a, b) =>
        body[a]?.person === body[b]?.person &&
        body[a]?.group === body[b]?.group,
    );
  }
  return {
    version: 1,
    columns: SEED_COLUMNS.map((column) => ({ width: column.width })),
    rows: [{ height: 36 }, {}, ...body.map(() => ({}))],
    header: 1,
    cells,
    merges,
    updatedAt: "",
  };
}

/** "毎日" and "21:00" as a duty says them, joined; empty when it says none. */
export function frequencyIn(text: string): string {
  const found: string[] = [];
  for (const match of text.matchAll(
    /毎(?:日|朝|晩|夜|週|月|年|時)|平日|週末|(?:[月火水木金土日]曜)/gu,
  )) {
    if (!found.includes(match[0])) found.push(match[0]);
  }
  for (const match of text.matchAll(
    /(?<!\d)([01]?\d|2[0-3])[:：]([0-5]\d)(?!\d)/gu,
  )) {
    const time = `${match[1]?.padStart(2, "0")}:${match[2]}`;
    if (!found.includes(time)) found.push(time);
  }
  return found.join(" ");
}

/** "最大20本" or "3件" as a duty says it; empty when it says none. */
export function amountIn(text: string): string {
  const match =
    /(?:最大|上限|最低)?\s*\d+\s*(?:本|件|記事|回|枚|ページ)(?:まで)?/u.exec(
      text,
    );
  return match ? match[0].replace(/\s+/gu, "") : "";
}
