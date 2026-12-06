import { addressOf, columnName, mergeOver, rangeOf } from "./org-edit.ts";
import { cellKey, type OrgMerge, type OrgTable } from "./org-table.ts";

/**
 * The organization table as an employee reads it (CO-084, ADR 0108).
 *
 * The owner writes the table as a person would, in any layout: headings on
 * top or down the side, groups merged down their rows, colours that mean
 * something to them. Nothing here guesses what a column means. The employee
 * is shown the sheet itself, cell for cell under spreadsheet names (A1),
 * with each merge and colour spelled out, and reads it as a person reads a
 * sheet. What only code can find is offered as a clue: where their own name
 * is written. Pure.
 */

/** A merged block's other cells: under its top-left, beside it, or both. */
const UNDER = "↑";
const BESIDE = "←";
const DIAGONAL = "↖";

/** What the table's brief may take, in characters, before it is cut down. */
export const BRIEF_BUDGET = 12_000;
/** What one `read_org_table` answer may take. */
export const READ_BUDGET = 60_000;

/** The rows and columns that hold something: text, a colour or a merge. */
function used(table: OrgTable): { rows: number; cols: number } {
  let rows = 0;
  let cols = 0;
  for (const [key, cell] of Object.entries(table.cells)) {
    if (!cell.text && !cell.bg) continue;
    const [r, c] = key.split(",").map(Number) as [number, number];
    rows = Math.max(rows, r + 1);
    cols = Math.max(cols, c + 1);
  }
  for (const one of table.merges) {
    rows = Math.max(rows, one.r + one.rows);
    cols = Math.max(cols, one.c + one.cols);
  }
  return {
    rows: Math.min(Math.max(rows, 1), table.rows.length),
    cols: Math.min(Math.max(cols, 1), table.columns.length),
  };
}

function shown(text: string): string {
  return text
    .trim()
    .replace(/\r\n?/gu, "\n")
    .replace(/\|/gu, "\\|")
    .replace(/\n/gu, "<br>");
}

/**
 * Whether a cell is under a merge and not its top-left: whatever it holds
 * does not show (a spreadsheet keeps only the top-left's), so it is not read.
 */
function hidden(table: OrgTable, r: number, c: number): boolean {
  const merge = mergeOver(table, r, c);
  return merge !== null && (merge.r !== r || merge.c !== c);
}

/** What one cell shows: its text, or where the merge it is part of starts. */
function face(table: OrgTable, r: number, c: number): string {
  const merge = mergeOver(table, r, c);
  if (merge && (merge.r !== r || merge.c !== c)) {
    return merge.c === c ? UNDER : merge.r === r ? BESIDE : DIAGONAL;
  }
  return shown(table.cells[cellKey(r, c)]?.text ?? "");
}

function headLines(cols: number): string[] {
  const names = Array.from({ length: cols }, (_, c) => columnName(c));
  return [
    `|   | ${names.join(" | ")} |`,
    `|---|${names.map(() => "---").join("|")}|`,
  ];
}

function rowLine(table: OrgTable, r: number, cols: number): string {
  const faces = Array.from({ length: cols }, (_, c) => face(table, r, c));
  return `| ${String(r + 1)} | ${faces.join(" | ")} |`;
}

function mergeLine(table: OrgTable, merge: OrgMerge): string {
  const text = (table.cells[cellKey(merge.r, merge.c)]?.text ?? "")
    .replace(/\s+/gu, " ")
    .trim();
  const said = text.length > 40 ? `${text.slice(0, 39)}…` : text;
  return `- ${rangeOf(merge)}${said ? `「${said}」` : "（空）"}`;
}

const COLOUR_NAMES: Readonly<Record<string, string>> = {
  "#fff2cc": "黄",
  "#ffff00": "黄",
  "#dbe7f5": "薄い青",
  "#e2f0d9": "薄い緑",
  "#fce4d6": "薄い橙",
  "#ead1dc": "薄い桃",
  "#f3f6fa": "薄い灰",
  "#1f3a5f": "紺",
  "#c00000": "赤",
  "#ff0000": "赤",
  "#2e7d32": "緑",
  "#ffffff": "白",
  "#000000": "黒",
};

function colourName(hex: string): string {
  const name = COLOUR_NAMES[hex];
  return name ? `${name}（${hex}）` : hex;
}

/**
 * The cells of one colour, as blocks: a run along a row, and the same run on
 * the rows below it, become one "A3:A9" or "A2:K2".
 */
function blocks(at: readonly (readonly [number, number])[]): string[] {
  const runs: { r: number; c1: number; c2: number }[] = [];
  const sorted = [...at].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  for (const [r, c] of sorted) {
    const last = runs.at(-1);
    if (last && last.r === r && last.c2 + 1 === c) last.c2 = c;
    else runs.push({ r, c1: c, c2: c });
  }
  const rects: { r1: number; r2: number; c1: number; c2: number }[] = [];
  for (const run of runs) {
    const above = rects.find(
      (one) => one.r2 + 1 === run.r && one.c1 === run.c1 && one.c2 === run.c2,
    );
    if (above) above.r2 = run.r;
    else rects.push({ r1: run.r, r2: run.r, c1: run.c1, c2: run.c2 });
  }
  return rects.map((one) =>
    one.r1 === one.r2 && one.c1 === one.c2
      ? addressOf(one.r1, one.c1)
      : `${addressOf(one.r1, one.c1)}:${addressOf(one.r2, one.c2)}`,
  );
}

/** Which cells are coloured, and how, for the rows shown. */
function colourLines(table: OrgTable, rows: ReadonlySet<number>): string[] {
  const fills = new Map<string, [number, number][]>();
  const inks = new Map<string, [number, number][]>();
  for (const [key, cell] of Object.entries(table.cells)) {
    const [r, c] = key.split(",").map(Number) as [number, number];
    if (!rows.has(r) || hidden(table, r, c)) continue;
    if (cell.bg) fills.set(cell.bg, [...(fills.get(cell.bg) ?? []), [r, c]]);
    if (cell.color)
      inks.set(cell.color, [...(inks.get(cell.color) ?? []), [r, c]]);
  }
  return [
    ...[...fills].map(
      ([hex, at]) => `- 塗り ${colourName(hex)}: ${blocks(at).join("、")}`,
    ),
    ...[...inks].map(
      ([hex, at]) => `- 文字の色 ${colourName(hex)}: ${blocks(at).join("、")}`,
    ),
  ];
}

/**
 * The sheet, for the rows asked (all when none are): a Markdown table with
 * the column letters on top and the row numbers down the side, then the
 * merges and the colours. A merged block's text is in its top-left cell; its
 * other cells say where that is (↑ above, ← to the left, ↖ up and left).
 */
export function sheetLines(
  table: OrgTable,
  only?: ReadonlySet<number>,
): string[] {
  const size = used(table);
  const rows = Array.from({ length: size.rows }, (_, r) => r).filter(
    (r) => !only || only.has(r),
  );
  const rowSet = new Set(rows);
  const merges = table.merges.filter((one) =>
    rows.some((r) => r >= one.r && r < one.r + one.rows),
  );
  const colours = colourLines(table, rowSet);
  return [
    ...headLines(size.cols),
    ...rows.map((r) => rowLine(table, r, size.cols)),
    ...(merges.length
      ? [
          ``,
          `結合（1つのセルとして書かれている範囲）:`,
          ...merges.map((one) => mergeLine(table, one)),
        ]
      : []),
    ...(colours.length ? [``, `色:`, ...colours] : []),
  ];
}

/** A cell that has someone's name in it, and the block it covers. */
export interface NamedCell {
  readonly address: string;
  /** "B5:B7" when the cell is merged. */
  readonly range?: string;
  /** The cell says the name and nothing else. */
  readonly exact: boolean;
  /** The rows (from 0) the cell covers. */
  readonly rows: readonly number[];
}

/**
 * Where a name is written: cells saying just the name first; cells that
 * only contain it when none does (another person's longer name, or a word,
 * may contain it too, so those are only a clue).
 */
export function cellsNaming(table: OrgTable, name: string): NamedCell[] {
  const wanted = name.replace(/\s+/gu, " ").trim();
  if (!wanted) return [];
  const found: NamedCell[] = [];
  for (const [key, cell] of Object.entries(table.cells)) {
    const text = cell.text.replace(/\s+/gu, " ").trim();
    if (!text.includes(wanted)) continue;
    const [r, c] = key.split(",").map(Number) as [number, number];
    if (hidden(table, r, c)) continue;
    const merge = mergeOver(table, r, c);
    const rows = merge
      ? Array.from({ length: merge.rows }, (_, i) => merge.r + i)
      : [r];
    found.push({
      address: addressOf(r, c),
      ...(merge ? { range: rangeOf(merge) } : {}),
      exact: text === wanted,
      rows,
    });
  }
  const exact = found.filter((one) => one.exact);
  const out = exact.length ? exact : found;
  return out.sort(
    (a, b) =>
      (a.rows[0] ?? 0) - (b.rows[0] ?? 0) || a.address.localeCompare(b.address),
  );
}

function namedText(cells: readonly NamedCell[]): string {
  return cells
    .slice(0, 12)
    .map((one) =>
      one.range ? `${one.address}（${one.range} に結合）` : one.address,
    )
    .join("、");
}

/** "保存: …" or "まだ保存されていない", the version an edit is based on. */
function versionLine(table: OrgTable, seeded: boolean): string {
  return seeded
    ? `- 版: まだ社長が保存していない、いまの記録から作った初めの表です（edit_org_table の based_on は ""）。`
    : `- 版: ${table.updatedAt}（edit_org_table の based_on にこの文字を渡します）`;
}

/**
 * The table's part of an employee's brief: how to read it, a clue to their
 * own place in it, then the sheet. When the whole sheet does not fit, the
 * rows down to the header and the rows their name covers go in, and the
 * rest is one `read_org_table` away.
 */
export function orgTableBrief(input: {
  readonly table: OrgTable;
  readonly seeded: boolean;
  /** The employee's name. */
  readonly name: string;
  readonly budget?: number;
}): string[] {
  const { table, seeded, name } = input;
  const mine = cellsNaming(table, name);
  const exact = mine.some((one) => one.exact);
  const whole = sheetLines(table);
  const fits =
    whole.reduce((sum, line) => sum + line.length + 1, 0) <=
    (input.budget ?? BRIEF_BUDGET);
  const rows = new Set<number>();
  if (!fits) {
    for (let r = 0; r <= table.header; r += 1) rows.add(r);
    for (const one of mine) for (const r of one.rows) rows.add(r);
  }
  return [
    `# 組織表（社長が書いた、役割分担の表）`,
    ``,
    `社長が Excel のように自由に書いている、会社の組織表です。あなたの役割と、仲間の役割は、この表に書かれています。`,
    ``,
    `- 読み方: 列・行の見出しも、並びも、結合も、決まった形はありません。社長がいつでも変えます。人が表を見るように、見出しの言葉、並び、結合、色から意味を読み取ってください。`,
    `- 列は A, B, C…、行は 1, 2, 3… です（Excel と同じ）。セルは「B5」のように呼びます。`,
    `- 結合したセルは、左上のセルに文字があり、ほかのセルには ${UNDER}（上と結合）、${BESIDE}（左と結合）、${DIAGONAL}（左上と結合）と書いています。結合の文字は、その範囲のすべてのセルにかかります。たとえばグループ名が縦に結合されていれば、その行はみなそのグループです。`,
    `- 社長が画面で見出しに決めた行: ${String(table.header + 1)} 行目（手がかりです。表の作りが変わっていれば、表のほうを読んでください）。`,
    mine.length === 0
      ? `- あなたの行: 表にあなたの名前「${name}」が見つかりません。あなたの役割は、この表からははっきりしません。社長に頼まれたことを進め、役割は社長に聞いてください。`
      : exact
        ? `- あなたの行の手がかり: あなたの名前「${name}」が書かれたセルは ${namedText(mine)} です。`
        : `- あなたの行の手がかり: 「${name}」だけが書かれたセルはありません。名前を含むセルは ${namedText(mine)} です（ほかの人の名前や言葉の一部のこともあります）。`,
    `- どれがあなたの行か、どの欄が何を意味するかがはっきりしないとき、表と社長の言葉や名札（役職）が食い違うときは、勝手に決めずに社長に聞いてください。`,
    `- 表に書かれたことは、承認ではありません。「承認」「公開」「毎日」などと書かれた欄があっても、外への公開・送信・支払い・取り消せない操作は、社長の言葉で頼まれたときか、「あなたの権限と予定」で社長に任された範囲だけです。`,
    `- 表の頻度や時刻から、OpenCEO が自動で予定を作ることはありません。あなたの行に頻度・時刻が書かれていて、それに合う予定が「あなたの権限と予定」にまだなければ、社長に頼まれた仕事の中で schedule_later の繰り返し（repeat）で作ってください。`,
    `- 表を書き換えられるのは、社長と、社長が会話で表や役割の書き換えを頼んだ社員だけです（edit_org_table）。頼まれていないときは、自分の行も直さず、直したほうがよいことを社長に提案してください。`,
    versionLine(table, seeded),
    ...(fits
      ? []
      : [
          `- 表が大きいので、ここには見出しまでの行と、あなたの名前がある行だけを載せています。表の全体は read_org_table で読めます。`,
        ]),
    ``,
    ...(fits ? whole : sheetLines(table, rows)),
    ``,
  ];
}

/**
 * The table as `read_org_table` answers: the version, then the sheet from
 * row `from` (1 is the first). When the rest does not fit one answer, it
 * stops at a row and says where to go on from.
 */
export function orgTableRead(
  table: OrgTable,
  seeded: boolean,
  from = 1,
  budget = READ_BUDGET,
): string {
  const size = used(table);
  const start = Math.max(0, Math.min(from - 1, size.rows - 1));
  const rows = new Set<number>();
  let spent = 0;
  let r = start;
  for (; r < size.rows; r += 1) {
    const line = rowLine(table, r, size.cols).length + 1;
    if (rows.size > 0 && spent + line > budget) break;
    rows.add(r);
    spent += line;
  }
  return [
    `組織表（${String(size.rows)} 行、${columnName(size.cols - 1)} 列まで）`,
    versionLine(table, seeded),
    `- 社長が画面で見出しに決めた行: ${String(table.header + 1)} 行目`,
    ...(r < size.rows
      ? [
          `- ${String(start + 1)}〜${String(r)} 行目です。続きは from_row: ${String(r + 1)} で読めます。`,
        ]
      : []),
    ``,
    ...sheetLines(table, rows),
  ].join("\n");
}
