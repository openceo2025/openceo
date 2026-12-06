import assert from "node:assert/strict";
import { test } from "node:test";

import { WORLD } from "../data/index.ts";
import { mcpPlaceFor, ROOM_PLACES, shelfFor, whereabouts } from "./places.ts";
import {
  MAX_STAFF,
  buildMaps,
  officeRows,
  roomSeats,
  solidAt,
  TILE,
  type MapObject,
} from "./world.ts";

/**
 * The room's places (CO-004, ADR 0051).
 *
 * Fixed here: the same path always leads to the same shelf; each place is
 * furniture with a free tile in front of it; and a straight walk from any
 * spot in the room to any place crosses no furniture, which is what lets the
 * engine walk people there without a path finder.
 */

test("the same path always leads to the same shelf", () => {
  const paths = [
    "CLAUDE.md",
    "memory/notes.md",
    "docs/plan.md",
    "src/index.ts",
    "notes/today.md",
    "a.txt",
    "zzz/yyy/xxx.json",
  ];
  const first = paths.map((one) => shelfFor(one).id);
  for (let round = 0; round < 3; round += 1) {
    assert.deepEqual(
      paths.map((one) => shelfFor(one).id),
      first,
    );
  }
  assert.equal(shelfFor("CLAUDE.md").id, "shelf-brief");
  assert.equal(shelfFor("memory/notes.md").id, "shelf-brief");
  assert.equal(shelfFor("docs/plan.md").id, "shelf-docs");
  assert.equal(shelfFor("src/index.ts").id, "shelf-code");
  assert.equal(shelfFor(null).id, "shelf-other");
  // A path no prefix names still lands on one of the shelves, every time.
  const unnamed = new Set(
    ["x/1", "y/2", "z/3", "w/4", "v/5", "u/6", "t/7", "s/8"].map(
      (one) => shelfFor(one).id,
    ),
  );
  assert.ok(unnamed.size > 1, "unnamed paths spread over the shelves");
});

test("an MCP server is placed by a word in its name, or at the toolbox", () => {
  assert.equal(mcpPlaceFor("slack").id, "chat");
  assert.equal(mcpPlaceFor("Slack-Workspace").id, "chat");
  assert.equal(mcpPlaceFor("google-drive").id, "cloud");
  // Mind Atlas is on the desk's PC (ADR 0059).
  assert.equal(mcpPlaceFor("mind_atlas").id, "pc");
  assert.equal(mcpPlaceFor("sandbox").id, "toolbox");
  assert.equal(mcpPlaceFor(null).id, "toolbox");
});

test("nothing delivered means the employee's own spot", () => {
  assert.equal(whereabouts(null), null);
  assert.equal(whereabouts(undefined), null);
  assert.equal(whereabouts("not an event")?.place?.id, "toolbox");
  assert.equal(whereabouts("not an event")?.kind, "unknown");
});

test("a file named in Japanese or with spaces is read at its own shelf", () => {
  const stepped = (path: string) =>
    whereabouts({
      schemaVersion: 1,
      eventId: "company:run-0001-aaaa:1",
      eventType: "agent.stepped",
      aggregateType: "run",
      aggregateId: "run-0001-aaaa",
      sequence: 1,
      occurredAt: "2026-10-10T00:00:00.000Z",
      recordedAt: "2026-10-10T00:00:00.000Z",
      correlationId: "company-turn:t1",
      causationId: "company-event:run-0001-aaaa:1",
      traceId: "0123456789abcdef0123456789abcdef",
      source: "agent-runtime",
      employmentId: "e1-employee",
      visibility: "user",
      payload: {
        activity: "reading",
        tool: "Read",
        server: null,
        path,
        thought: null,
      },
    });
  const vegetables = stepped("野菜カード/ルール.md");
  assert.equal(vegetables?.kind, "reading");
  assert.equal(vegetables?.place?.id, shelfFor("野菜カード/ルール.md").id);
  assert.equal(stepped("docs/会議 メモ.md")?.place?.id, "shelf-docs");
  assert.equal(stepped("memory/今日のこと.md")?.place?.id, "shelf-brief");
  // A path the contract refuses is not a step at all: the toolbox.
  assert.equal(stepped("../外.md")?.place?.id, "toolbox");
});

test("every place is furniture with a free tile in front, facing it", () => {
  const office = buildMaps()[WORLD.start.map];
  assert.ok(office);
  const ahead = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };
  for (const place of ROOM_PLACES.values()) {
    assert.equal(
      solidAt(office, place.x * TILE, place.y * TILE),
      false,
      `${place.id} must be stood on`,
    );
    // Used at one's own desk (CO-078): no furniture of its own.
    if (place.atDesk) continue;
    const [dx, dy] = ahead[place.facing];
    const col = Math.floor(place.x) + (dx ?? 0);
    const row = Math.floor(place.y) + (dy ?? 0);
    const thing: MapObject | undefined = office.objects.find(
      (one) => one.x === col && one.y === row,
    );
    assert.equal(thing?.id, place.id, `${place.id} faces its furniture`);
    assert.equal(
      solidAt(office, (col + 0.5) * TILE, (row + 0.5) * TILE),
      true,
      `${place.id}'s furniture is solid`,
    );
  }
});

test("a straight walk from any spot to any place crosses no furniture", () => {
  const office = buildMaps()[WORLD.start.map];
  assert.ok(office);
  const spots = [
    ...WORLD.room.spots,
    ...WORLD.room.overflow.xs.map((x) => ({ x, y: WORLD.room.overflow.y })),
  ];
  for (const spot of spots) {
    for (const place of ROOM_PLACES.values()) {
      for (let t = 0; t <= 1; t += 0.01) {
        const x = spot.x + (place.x - spot.x) * t;
        const y = spot.y + (place.y - spot.y) * t;
        assert.equal(
          solidAt(office, x * TILE, y * TILE),
          false,
          `${String(spot.x)},${String(spot.y)} → ${place.id} crosses ${x.toFixed(1)},${y.toFixed(1)}`,
        );
      }
    }
  }
});

test("the seats keep clear of the corners, the places and the candidates' row", () => {
  const seats = [
    ...WORLD.room.spots,
    ...WORLD.room.overflow.xs.map((x) => ({ x, y: WORLD.room.overflow.y })),
  ];
  const tile = (x: number, y: number) =>
    `${String(Math.floor(x))},${String(Math.floor(y))}`;
  const taken = new Set([
    ...[...ROOM_PLACES.values()].map((one) => tile(one.x, one.y)),
    ...WORLD.room.candidates.map((one) => tile(one.x, one.y)),
  ]);
  for (const seat of seats) {
    // The menu button and the connection mark sit on the top two rows, and a
    // name hangs about two tiles above whoever wears it.
    assert.ok(
      seat.y >= 4,
      `${String(seat.x)},${String(seat.y)} is under a corner`,
    );
    assert.ok(
      !taken.has(tile(seat.x, seat.y)),
      `${tile(seat.x, seat.y)} is taken`,
    );
  }
  assert.equal(
    new Set(WORLD.room.spots.map((one) => tile(one.x, one.y))).size,
    WORLD.room.spots.length,
    "every seat is its own",
  );
});

test("fifty seats, each with its own desk, and the door still reaches everybody (ADR 0103)", () => {
  const seats = roomSeats();
  assert.equal(seats.length, MAX_STAFF);
  const office = WORLD.maps.office;
  const solid = new Set(office.solid.split(""));
  const middle = (office.rows[0]?.length ?? 0) / 2;
  const key = (x: number, y: number) => `${String(x)},${String(y)}`;
  const floor = (x: number, y: number) =>
    !solid.has(office.rows[y]?.[x] ?? "#");
  const desks = new Set<string>();
  const taken = new Set<string>();
  for (const seat of seats) {
    const x = Math.floor(seat.x);
    const y = Math.floor(seat.y);
    const desk = key(x + (seat.x < middle ? 1 : -1), y);
    for (const one of [key(x, y), desk, key(x, y - 1)]) {
      assert.ok(!taken.has(one), `two seats share ${one}`);
      taken.add(one);
    }
    assert.ok(floor(x, y) && floor(x + (seat.x < middle ? 1 : -1), y));
    desks.add(desk);
  }
  // The first ones are the written spots, as before.
  assert.deepEqual(
    seats.slice(0, WORLD.room.spots.length).map((one) => [one.x, one.y]),
    WORLD.room.spots.map((one) => [one.x, one.y]),
  );
  // From the door, with every desk in place, every seat, the tile above it
  // and every piece's front can be walked to.
  const door = office.warps[0]!;
  const start = { x: door.x, y: door.y - 1 };
  const seen = new Set([key(start.x, start.y)]);
  const queue = [start];
  while (queue.length > 0) {
    const at = queue.pop()!;
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const x = at.x + dx;
      const y = at.y + dy;
      if (seen.has(key(x, y)) || !floor(x, y) || desks.has(key(x, y))) continue;
      seen.add(key(x, y));
      queue.push({ x, y });
    }
  }
  for (const seat of seats) {
    assert.ok(seen.has(key(Math.floor(seat.x), Math.floor(seat.y))));
    assert.ok(seen.has(key(Math.floor(seat.x), Math.floor(seat.y) - 1)));
  }
  const places = WORLD.room.places;
  for (const front of [
    ...places.shelves,
    places.terminal,
    places.web,
    ...places.mcp,
    places.toolbox,
    ...WORLD.room.candidates,
  ]) {
    assert.ok(
      seen.has(key(Math.floor(front.x), Math.floor(front.y))),
      JSON.stringify(front),
    );
  }
});

test("the room has no frame, owner's desk or Mind Atlas PC (CO-078)", () => {
  const office = buildMaps()[WORLD.start.map];
  assert.ok(office);
  assert.deepEqual(
    office.objects.filter((one) => ["pc", "frame"].includes(one.id)),
    [],
  );
  for (const row of office.rows) assert.doesNotMatch(row, /[KDF]/u);
});

test("each room added below brings fifty seats of its own, the door at the bottom reaching all of them (ADR 0149)", () => {
  const key = (x: number, y: number) => `${String(x)},${String(y)}`;
  const solid = new Set(WORLD.maps.office.solid.split(""));
  for (const extra of [1, 2]) {
    const rows = officeRows(extra);
    assert.equal(rows.length, 20 + 20 * extra);
    const seats = roomSeats(extra);
    assert.equal(seats.length, MAX_STAFF * (1 + extra));
    // Nobody before moves when the room grows.
    assert.deepEqual(seats.slice(0, MAX_STAFF * extra), roomSeats(extra - 1));
    const added = seats.slice(MAX_STAFF * extra);
    for (const seat of added) {
      assert.ok(seat.y > 20 * extra && seat.y < rows.length - 1);
    }
    const middle = (rows[0]?.length ?? 0) / 2;
    const desks = new Set(
      seats.map((one) =>
        key(Math.floor(one.x) + (one.x < middle ? 1 : -1), Math.floor(one.y)),
      ),
    );
    const floor = (x: number, y: number) =>
      !solid.has(rows[y]?.[x] ?? "#") && !desks.has(key(x, y));
    const door = rows.length - 1;
    assert.equal(rows[door]?.[9], "O");
    const start = { x: 9, y: door - 1 };
    const seen = new Set([key(start.x, start.y)]);
    const queue = [start];
    while (queue.length > 0) {
      const at = queue.pop()!;
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        const x = at.x + dx;
        const y = at.y + dy;
        if (seen.has(key(x, y)) || !floor(x, y)) continue;
        seen.add(key(x, y));
        queue.push({ x, y });
      }
    }
    for (const seat of seats) {
      assert.ok(seen.has(key(Math.floor(seat.x), Math.floor(seat.y))));
      assert.ok(seen.has(key(Math.floor(seat.x), Math.floor(seat.y) - 1)));
    }
    const places = WORLD.room.places;
    for (const front of [
      ...places.shelves,
      places.terminal,
      places.web,
      places.toolbox,
    ]) {
      assert.ok(seen.has(key(Math.floor(front.x), Math.floor(front.y))));
    }
  }
});
