import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { CompanyStore } from "./store.ts";
import { MemoryRecords } from "./records.ts";
import {
  DEFAULT_ROOM,
  MAX_ROOMS,
  roomsFrom,
  savedRoomsFrom,
  type SavedRooms,
} from "./rooms.ts";

const SECRETARY = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const company = {
  organization: { roles: {}, secretary: SECRETARY },
  roomExtra: 2,
};

const TWO: SavedRooms = {
  version: 1,
  rooms: [
    { id: "room-b", name: "となりの部屋", secretary: OTHER, extra: 1 },
    { id: DEFAULT_ROOM, name: "本店", space: "本店のスペース" },
  ],
  lobby: {
    name: "玄関",
    secretary: OTHER,
    furniture: { counter: { x: 3, y: 4 } },
  },
};

test("no rooms.json is the one room, with its secretary and length from where they always were (ADR 0179)", () => {
  assert.deepEqual(roomsFrom(null, company), {
    rooms: [
      { id: DEFAULT_ROOM, name: "オフィス", secretary: SECRETARY, extra: 2 },
    ],
    lobby: { name: "ロビー", secretary: null, furniture: {} },
  });
});

test("rooms.json gives the rooms in the owner's order; the default room's secretary and length stay the company's", () => {
  const saved = savedRoomsFrom(JSON.parse(JSON.stringify(TWO)));
  assert.deepEqual(saved, TWO);
  assert.deepEqual(roomsFrom(TWO, company), {
    rooms: [
      { id: "room-b", name: "となりの部屋", secretary: OTHER, extra: 1 },
      {
        id: DEFAULT_ROOM,
        name: "本店",
        secretary: SECRETARY,
        extra: 2,
        space: "本店のスペース",
      },
    ],
    lobby: {
      name: "玄関",
      secretary: OTHER,
      furniture: { counter: { x: 3, y: 4 } },
    },
  });
  // Even written there by hand, they are not read from rooms.json.
  const byHand: SavedRooms = {
    version: 1,
    rooms: [{ id: DEFAULT_ROOM, name: "本店", secretary: OTHER, extra: 5 }],
  };
  const [room] = roomsFrom(byHand, company).rooms;
  assert.equal(room?.secretary, SECRETARY);
  assert.equal(room?.extra, 2);
});

test("a rooms.json that says anything wrong is not half read", () => {
  const main = { id: DEFAULT_ROOM, name: "本店" };
  const wrong: [unknown, RegExp][] = [
    [null, /version/u],
    [{ version: 2, rooms: [main] }, /version/u],
    [{ version: 1, rooms: {} }, /not a list/u],
    [{ version: 1, rooms: [] }, /default room is missing/u],
    [{ version: 1, rooms: [main, main] }, /two rooms are main/u],
    [
      { version: 1, rooms: [main, { id: "b", name: " 本店 " }] },
      /two rooms are called/u,
    ],
    [{ version: 1, rooms: [main, { id: "../b", name: "b" }] }, /usable id/u],
    [{ version: 1, rooms: [main, { id: "b", name: "" }] }, /usable name/u],
    [
      { version: 1, rooms: [main, { id: "b", name: "b", extra: 99 }] },
      /length/u,
    ],
    [
      { version: 1, rooms: [main, { id: "b", name: "b", kind: "detached" }] },
      /unknown kind/u,
    ],
    [
      {
        version: 1,
        rooms: [
          main,
          ...Array.from({ length: MAX_ROOMS }, (_, n) => ({
            id: `r${String(n)}`,
            name: `部屋${String(n)}`,
          })),
        ],
      },
      /too many/u,
    ],
    [
      { version: 1, rooms: [main], lobby: { furniture: { a: { x: "1" } } } },
      /stands nowhere/u,
    ],
  ];
  for (const [value, why] of wrong) {
    const read = savedRoomsFrom(value);
    assert.equal(typeof read, "string", JSON.stringify(value));
    assert.match(read as string, why);
  }
});

test("the store reads rooms.json when it is there, and a broken one as none, saying so once", async () => {
  const dir = await mkdtemp(join(tmpdir(), "openceo-rooms-"));
  try {
    const store = new CompanyStore(dir);
    const root = join(dir, "companies", "default");
    const file = join(root, "rooms.json");
    // Not there: nothing is written by looking.
    assert.deepEqual(await store.savedRooms(), { state: "none" });
    await assert.rejects(readFile(file, "utf8"));
    await store.saveRooms(TWO);
    assert.deepEqual(await store.savedRooms(), { state: "kept", rooms: TWO });
    // Broken, as JSON and as rooms.
    await mkdir(root, { recursive: true });
    const said = async () =>
      (await readFile(join(root, "diagnostics.jsonl"), "utf8"))
        .trim()
        .split("\n").length;
    await writeFile(file, "{ not json", "utf8");
    assert.deepEqual(await store.savedRooms(), { state: "broken" });
    // Looked at on every refresh of the office: said once, not each time.
    assert.deepEqual(await store.savedRooms(), { state: "broken" });
    assert.equal(await said(), 1);
    await writeFile(file, JSON.stringify({ version: 1, rooms: [] }), "utf8");
    assert.deepEqual(await store.savedRooms(), { state: "broken" });
    assert.equal(await said(), 2);
    assert.match(
      await readFile(join(root, "diagnostics.jsonl"), "utf8"),
      /rooms\.json.*default room is missing/u,
    );
    // What could not be read is left as it was, for whoever mends it.
    assert.equal(
      await readFile(file, "utf8"),
      JSON.stringify({ version: 1, rooms: [] }),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the preview's records keep rooms as the files do", async () => {
  const records = new MemoryRecords();
  assert.deepEqual(await records.savedRooms(), { state: "none" });
  await records.saveRooms(TWO);
  assert.deepEqual(await records.savedRooms(), { state: "kept", rooms: TWO });
});
