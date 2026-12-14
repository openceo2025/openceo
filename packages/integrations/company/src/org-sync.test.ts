import assert from "node:assert/strict";
import test from "node:test";
import {
  projectDirectory,
  linkExisting,
  directoryChanges,
  type Directory,
} from "./org-sync.ts";
import type { OrgTable } from "./org-table.ts";
const sheet: OrgTable = {
  version: 1,
  rows: [{}, {}],
  columns: [{ width: 120 }, { width: 150 }],
  header: 0,
  merges: [{ r: 0, c: 0, cols: 2, rows: 1 }],
  cells: { "0,0": { text: "Alice in notes", bg: "#abcdef" } },
  updatedAt: "",
};
const d: Directory = {
  people: [{ id: "a", name: "Alice" }],
  organization: { roles: {} },
  teams: {
    version: 1,
    updatedAt: "",
    teams: ["Red", "Blue"].map((name) => ({
      id: name,
      name,
      about: "",
      members: ["a"],
      leaders: [],
    })),
  },
};
const t = projectDirectory(sheet, d, "1", true);
function draft(values: Record<string, string>) {
  return {
    ...t,
    cells: {
      ...t.cells,
      ...Object.fromEntries(
        Object.entries(values).map(([k, text]) => [k, { text }]),
      ),
    },
  };
}
test("migration and edits preserve unrelated content and both memberships", () => {
  assert.equal(t.rows.length, 5);
  const plan = directoryChanges(
    t,
    draft({
      "3,1": "Bob",
      "4,2": "Editor",
      "3,3": "リーダー",
      "4,0": "改名：Sky",
    }),
    d,
    "2",
  );
  assert.deepEqual(plan.updated.teams.teams[0]?.leaders, ["a"]);
  assert.equal(plan.updated.teams.teams[1]?.name, "Sky");
  assert.equal(plan.table.cells["4,1"]?.text, "Bob");
  assert.equal(plan.table.cells["3,2"]?.text, "Editor");
  assert.deepEqual(plan.table.cells["0,0"], sheet.cells["0,0"]);
  assert.deepEqual(plan.table.merges, sheet.merges);
  assert.deepEqual(
    directoryChanges(plan.table, plan.table, plan.updated, "2").table,
    plan.table,
  );
});
test("management additions and renames use ids and never match notes", () => {
  const next = projectDirectory(
    t,
    {
      ...d,
      people: [
        { id: "a", name: "New" },
        { id: "b", name: "Alice" },
      ],
    },
    "3",
  );
  assert.equal(next.rows.length, 6);
  assert.equal(next.cells["3,1"]?.text, "New");
  assert.equal(next.cells["5,1"]?.text, "Alice");
});
test("reject divergent, duplicate and stale edits; deleting a row does not dismiss", () => {
  for (const edit of [
    { "3,1": "A", "4,1": "B" },
    { "3,0": "Blue" },
    { "3,2": "秘書" },
  ])
    assert.throws(() => directoryChanges(t, draft(edit), d, "2"));
  assert.throws(() =>
    directoryChanges(t, t, { ...d, people: [{ id: "a", name: "Bob" }] }, "3"),
  );
  const plan = directoryChanges(t, { ...t, rows: t.rows.slice(0, -1) }, d, "2");
  assert.deepEqual(plan.updated.people, d.people);
});

test("reviewed formal and detail rows remain linked without rewriting notes", () => {
  const existing = {
    ...sheet,
    rows: [{}, {}, {}],
    cells: {
      ...sheet.cells,
      "1,0": { text: "Red" },
      "1,1": { text: "Alice" },
      "2,1": { text: "Alice" },
    },
  };
  const before = projectDirectory(
    linkExisting(existing, d, [1], [2]),
    d,
    "1",
    true,
  );
  const after = {
    ...before,
    cells: { ...before.cells, "1,1": { text: "Other" } },
  };
  const result = directoryChanges(before, after, d, "2");
  assert.equal(result.table.cells["2,1"]?.text, "Other");
  assert.equal(result.table.cells["4,1"]?.text, "Other");
  assert.deepEqual(result.table.cells["0,0"], sheet.cells["0,0"]);
  assert.throws(() => linkExisting(existing, d, [0], []));
});

test("explicit second membership preserves original, move keeps row identity", () => {
  const one = {
    ...d,
    teams: {
      ...d.teams,
      teams: d.teams.teams.map((t) =>
        t.name === "Blue" ? { ...t, members: [] } : t,
      ),
    },
  };
  const initial = projectDirectory(sheet, one, "1", true);
  const change = (text: string) =>
    directoryChanges(
      initial,
      { ...initial, cells: { ...initial.cells, "3,0": { text } } },
      one,
      "2",
    );
  assert.equal(change("兼務：Blue").table.rows.length, 5);
  assert.equal(change("Blue").table.rows[3]?.link, "a:Blue");
  assert.equal(change("Blue").table.rows.length, 4);
});
