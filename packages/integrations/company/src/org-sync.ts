import { orgTableFrom, type OrgTable } from "./org-table.ts";
import { OWNER, type Organization } from "./organization.ts";
import { teamsFrom, type Teams } from "./teams.ts";
import { ServiceRefusal } from "./refusal.ts";

export interface Directory {
  people: readonly { id: string; name: string }[];
  organization: Organization;
  teams: Teams;
}
function conflict(message: string): never {
  throw new ServiceRefusal(message, 409);
}
const labels = ["所属チーム", "社員名", "役職名", "編成区分"];
const marker = "directory";
// Existing rows may mirror only some fields. Their other cells remain free.
function reference(link: string) {
  const [tag = "", id] = link.split("|");
  return { id: id ?? link, kind: id ? tag.slice(-1) : "" };
}
function fields(kind: string, cols: number[]) {
  if (!kind) return cols;
  return [kind === "g" ? 0 : -1, 1, kind === "t" ? 2 : -1, -1];
}
// One-based inclusive row ranges entered by the owner.
export function selectedRows(input: unknown, count: number): number[] {
  if (typeof input !== "string" || input.length > 2048)
    conflict("行番号を確認してください。");
  if (!input.trim()) return [];
  const rows = new Set<number>();
  for (const part of input.normalize("NFKC").split(",")) {
    const match = /^([1-9]\d{0,2})(?:-([1-9]\d{0,2}))?$/u.exec(part.trim());
    if (!match) conflict("行番号は 3-5,8 のように指定してください。");
    const start = Number(match[1]),
      end = Number(match[2] ?? match[1]);
    if (start > end || end > count)
      conflict("表の範囲内の行を指定してください。");
    for (let n = start; n <= end; n++) {
      if (rows.has(n)) conflict("行番号が重複しています。");
      rows.add(n);
    }
  }
  return [...rows].map((n) => n - 1);
}

/** Called by an explicit migration with reviewed row numbers (zero based). */
export function linkExisting(
  t: OrgTable,
  d: Directory,
  formal: number[],
  details: number[],
) {
  if (
    t.rows.some((row) => row.link) ||
    formal.some((r) => details.includes(r)) ||
    [...formal, ...details].includes(t.header)
  )
    conflict("同期済みの表、重複行、見出し行は指定できません。");
  const entries = records(d);
  const rows = t.rows.map((row, r) => {
    const group = formal.includes(r);
    if (!group && !details.includes(r)) return row;
    const name = t.cells[key(t, r, 1)]?.text;
    const candidates = [...entries].filter(
      ([, e]) =>
        e.values[1] === name &&
        (!group || e.values[0] === t.cells[key(t, r, 0)]?.text),
    );
    const first = candidates[0];
    if (
      !name ||
      !first ||
      (group && (!first[1].team || candidates.length !== 1)) ||
      candidates.some(([, entry]) => entry.id !== first[1].id)
    )
      conflict(r + 1 + "行目の社員または所属が一致しません。");
    const kind = group
      ? "g"
      : first[1].values[2] === t.cells[key(t, r, 2)]?.text
        ? "t"
        : "n";
    return { ...row, link: "ref" + r + kind + "|" + first[0] };
  });
  return { ...t, rows };
}
function layout(t: OrgTable) {
  const r = t.rows.findIndex((row) => row.link === marker);
  const columns = labels.map((label) =>
    t.columns.flatMap((_, c) =>
      t.cells[r + "," + c]?.text === label ? [c] : [],
    ),
  );
  if (columns.some((cs) => cs.length !== 1))
    conflict("同期欄の見出しを元に戻してください。" + labels.join("・"));
  return columns.map((cs) => cs[0] ?? 0);
}
function key(t: OrgTable, r: number, c: number) {
  if (
    t.merges.some(
      (m) =>
        (r !== m.r || c !== m.c) &&
        r >= m.r &&
        r < m.r + m.rows &&
        c >= m.c &&
        c < m.c + m.cols,
    )
  )
    conflict(r + 1 + "行目の同期欄の結合を解除してください。");
  return r + "," + c;
}
function records(d: Directory) {
  const map = new Map<string, { id: string; team: string; values: string[] }>();
  for (const p of d.people) {
    const teams = d.teams.teams.filter((team) => team.members.includes(p.id));
    for (const team of teams.length ? teams : [undefined]) {
      const id = team?.id ?? "";
      map.set(p.id + ":" + id, {
        id: p.id,
        team: id,
        values: [
          team?.name ?? "",
          p.name,
          d.organization.roles[p.id]?.title ?? "",
          team?.leaders.includes(p.id) ? "リーダー" : "メンバー",
        ],
      });
    }
  }
  return map;
}
export function projectDirectory(
  t: OrgTable,
  d: Directory,
  now: string,
  start = false,
): OrgTable {
  const rows = [...t.rows],
    columns = [...t.columns],
    cells = { ...t.cells };
  if (!rows.some((row) => row.link === marker)) {
    if (!start) return t;
    while (columns.length < 4) columns.push({ width: 150 });
    labels.forEach((text, c) => {
      cells[rows.length + "," + c] = { text, bold: true };
    });
    rows.push({ link: marker });
  }
  const cols = layout({ ...t, columns, rows, cells });
  const all = records(d);
  const remaining = new Map(all);
  function put(r: number, values: string[], kind = "") {
    fields(kind, cols).forEach((c, i) => {
      if (c < 0) return;
      const k = key(t, r, c),
        text = values[i] ?? "";
      if ((cells[k]?.text ?? "") !== text) cells[k] = { ...cells[k], text };
    });
  }
  rows.forEach((row, r) => {
    if (!row.link || row.link === marker) return;
    const { kind, id } = reference(row.link);
    const entry =
      all.get(id) ??
      (kind === "t" || kind === "n"
        ? [...all.values()].find((e) => e.id === id.split(":")[0])
        : undefined);
    if (kind && entry) {
      put(r, entry.values, kind);
      return;
    }
    if (!entry) {
      rows[r] = { ...row, link: undefined };
      return;
    }
    put(r, entry.values);
    remaining.delete(row.link);
  });
  for (const [link, entry] of remaining) {
    put(rows.length, entry.values);
    rows.push({ link });
  }
  const result = orgTableFrom({ ...t, columns, rows, cells }, now);
  if (typeof result === "string") conflict(result);
  return result;
}

export function directoryChanges(
  before: OrgTable,
  after: OrgTable,
  d: Directory,
  now: string,
) {
  const original = records(d),
    names = new Map<string, string>(),
    titles = new Map<string, string>(),
    teamNames = new Map<string, string>();
  const teams = d.teams.teams.map((team) => ({
    ...team,
    members: [...team.members],
    leaders: [...team.leaders],
  }));
  const moves = new Map<string, string>();
  const seen = new Set<string>();
  const oldCols = layout(before),
    cols = layout(after);
  function change(map: Map<string, string>, id: string, value: string) {
    if (map.has(id) && map.get(id) !== value)
      conflict("兼務行の変更が異なります。同じ値を指定してください。");
    map.set(id, value);
  }
  after.rows.forEach(({ link }, r) => {
    if (!link) return;
    if (seen.has(link)) conflict("同期行が重複しています。");
    seen.add(link);
    if (link === marker) return;
    const { kind, id: recordId } = reference(link);
    const entry =
        original.get(recordId) ??
        (kind === "t" || kind === "n"
          ? [...original.values()].find((e) => e.id === recordId.split(":")[0])
          : undefined),
      prior = before.rows.findIndex((row) => row.link === link);
    if (!entry || prior < 0)
      conflict("所属が変わりました。読み直してください。");
    const { id, team } = entry;
    if (kind && before.columns.length !== after.columns.length)
      conflict("既存の同期欄の列構成を確認してください。");
    const values = fields(kind, cols).map((c, i) =>
      c < 0 ? entry.values[i] : (after.cells[key(after, r, c)]?.text ?? ""),
    );
    const changed = fields(kind, oldCols).map((c, i) => {
      if (c < 0) return false;
      const old = before.cells[key(before, prior, c)]?.text ?? "";
      if (old !== entry.values[i])
        conflict("社員管理が更新されました。読み直してください。");
      return old !== values[i];
    });
    const [group = "", name = "", title = "", leader = ""] = values;
    if (changed[1]) {
      if (!name.trim() || name.trim() !== name || name.length > 20)
        conflict("社員名は1〜20文字です。");
      change(names, id, name);
    }
    if (changed[2]) {
      if (
        !title.trim() ||
        title.length > 40 ||
        /[\r\n]/u.test(title) ||
        title.includes("秘書") ||
        d.organization.secretary === id
      )
        conflict("役職は社員管理で確認してください。");
      change(titles, id, title);
    }
    const current = teams.find((x) => x.id === team);
    let dest = current;
    if (changed[0] && group.startsWith("兼務：")) {
      const extra = teams.find((x) => x.name === group.slice(3));
      if (!extra || extra.members.includes(id))
        conflict("兼務先には未所属の既存チーム名を指定してください。");
      extra.members.push(id);
    } else if (changed[0]) {
      dest = teams.find((x) => x.name === group);
      if (!dest && group && current) {
        if (!group.startsWith("改名："))
          conflict(
            "異動先のチーム名、または「改名：新名称」を指定してください。",
          );
        change(teamNames, team, group.slice(3));
        dest = current;
      } else {
        if (group && !dest)
          conflict("新規チームはチーム編成で作成してください。");
        if (dest?.members.includes(id)) conflict("既に所属しています。");
        if (current) {
          current.members = current.members.filter((x) => x !== id);
          current.leaders = current.leaders.filter((x) => x !== id);
        }
        if (!changed[3] && leader === "リーダー")
          conflict("異動前に編成区分をメンバーにしてください。");
        dest?.members.push(id);
        moves.set(recordId, id + ":" + (dest?.id ?? ""));
      }
    }
    if (changed[3] || dest !== current) {
      if (
        !["リーダー", "メンバー"].includes(leader) ||
        (!dest && leader === "リーダー")
      )
        conflict("所属と編成区分（リーダー／メンバー）を確認してください。");
      if (dest) {
        dest.leaders = dest.leaders.filter((x) => x !== id);
        if (leader === "リーダー") dest.leaders.push(id);
      }
    }
  });
  const people = d.people.map((p) => ({
    id: p.id,
    name: names.get(p.id) ?? p.name,
  }));
  if (new Set(people.map((p) => p.name)).size !== people.length)
    conflict("同じ名前の社員がいます。");
  const roles = { ...d.organization.roles };
  for (const [id, title] of titles)
    roles[id] = { mission: "", reportsTo: OWNER, ...roles[id], title };
  for (const team of teams) team.name = teamNames.get(team.id) ?? team.name;
  const next = teamsFrom(
    teams,
    people.map((p) => p.id),
    now,
    () => conflict("チームIDを確認してください。"),
  );
  if (typeof next === "string") conflict(next);
  const updated = {
    people,
    organization: { ...d.organization, roles },
    teams: next,
  };
  return {
    names,
    titles,
    updated,
    table: projectDirectory(
      {
        ...after,
        rows: after.rows.map((row) => {
          if (!row.link) return row;
          const prior = reference(row.link).id;
          const move = moves.get(prior);
          return move ? { ...row, link: row.link.replace(prior, move) } : row;
        }),
      },
      updated,
      now,
    ),
  };
}
