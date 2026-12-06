import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { CompanyStore } from "./store.ts";
import { MemoryRecords } from "./records.ts";
import {
  allocateTeamColours,
  readTeamColourSlots,
  teamColour,
} from "./team-colours.ts";

test("a team's display slot survives reorders, renames, removal, additions and return", () => {
  const first = allocateTeamColours({}, ["z", "a", "m"]);
  assert.deepEqual(first, allocateTeamColours({}, ["m", "z", "a"]));
  const added = allocateTeamColours(first, ["new", "a"]);
  for (const id of ["z", "a", "m"]) assert.equal(added[id], first[id]);
  assert.equal(added["new"], 3);
  assert.deepEqual(allocateTeamColours(added, ["m", "new", "z", "a"]), added);
  assert.equal(
    Object.keys(first).length,
    3,
    "allocation does not mutate its input",
  );
  const fifty = allocateTeamColours(
    {},
    Array.from({ length: 50 }, (_, n) => `team-${n}`),
  );
  assert.equal(
    new Set(Object.values(fifty).map((slot) => teamColour(slot).colour)).size,
    50,
  );
  assert.equal(
    new Set(Object.values(fifty).map((slot) => teamColour(slot).mark)).size,
    50,
  );
  const special = allocateTeamColours({}, ["constructor", "__proto__"]);
  assert.equal(Object.keys(special).length, 2);
  assert.deepEqual(
    readTeamColourSlots({ version: 1, slots: special }),
    special,
  );
});

test("a malformed colour record is refused rather than silently changing established colours", () => {
  assert.deepEqual(readTeamColourSlots(null), {});
  for (const raw of [
    [],
    {},
    { version: 2, slots: {} },
    { version: 1, slots: [] },
    { version: 1, slots: { a: "red" } },
    { version: 1, slots: { a: -1 } },
    { version: 1, slots: { a: 1.5 } },
    { version: 1, slots: { a: 0, b: 0 } },
    { version: 1, slots: { "bad id": 0 } },
  ]) {
    assert.throws(() => readTeamColourSlots(raw), /チーム色/u);
  }
});

test("file colours survive a new store; concurrent PC and phone reads agree and leave teams alone", async () => {
  const dir = await mkdtemp(join(tmpdir(), "openceo-team-colours-"));
  try {
    const store = new CompanyStore(dir);
    await store.company();
    const teamsFile = join(store.root, "teams.json");
    await writeFile(teamsFile, '{"version":1,"teams":[],"updatedAt":"kept"}');
    const before = await readFile(teamsFile, "utf8");
    const [pc, phone] = await Promise.all([
      store.teamColourSlots(["b", "a"]),
      store.teamColourSlots(["a", "b", "new"]),
    ]);
    assert.equal(phone["a"], pc["a"]);
    assert.equal(phone["b"], pc["b"]);
    const again = await new CompanyStore(dir).teamColourSlots([
      "new",
      "a",
      "b",
    ]);
    assert.deepEqual(again, phone);
    assert.equal(await readFile(teamsFile, "utf8"), before);
    const file = join(store.root, "team-colours.json");
    const savedAt = (await stat(file)).mtimeMs;
    await store.teamColourSlots(["b", "a"]);
    assert.equal(
      (await stat(file)).mtimeMs,
      savedAt,
      "ordinary polls do not rewrite the record",
    );
    await writeFile(file, "{broken");
    await assert.rejects(store.teamColourSlots(["a", "b"]), SyntaxError);
    assert.equal(
      await readFile(file, "utf8"),
      "{broken",
      "a corrupt record is not overwritten",
    );
    await writeFile(file, JSON.stringify({ version: 1, slots: phone }));
    assert.deepEqual(
      await store.teamColourSlots(["a", "b"]),
      phone,
      "a failed poll does not lock later reads",
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("memory records use the same persistent-for-the-preview allocation", async () => {
  const records = new MemoryRecords();
  const first = await records.teamColourSlots(["a", "b"]);
  const next = await records.teamColourSlots(["c", "b", "a"]);
  assert.equal(first["a"], next["a"]);
  assert.equal(first["b"], next["b"]);
});
