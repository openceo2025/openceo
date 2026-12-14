import assert from "node:assert/strict";
import { test } from "node:test";

import { LINES } from "../data/index.ts";
import { mountOffice, type OfficeHandle } from "./office.ts";
import { stubDocument, stubElement, stubWindow } from "./stub-dom.ts";

/**
 * The office, driven the way the owner drives it: by touching what is in it.
 *
 * Every one of these mounts the real module into a stub document and then
 * presses something. Watching a sprite and deciding it looked right is what
 * they exist to replace. They say nothing about layout or paint: the stub is
 * not a browser (INV-018).
 *
 * These came from the prototype's own tests, which loaded the same code out of
 * an HTML file with a regular expression. The behaviour they fix is unchanged;
 * what changed is that the office is a module now (ADR 0036).
 */

interface Mounted {
  readonly office: OfficeHandle;
  readonly window: ReturnType<typeof stubWindow>;
  readonly container: ReturnType<typeof stubElement>;
  key(type: string, event: Record<string, unknown>): void;
  stage(): ReturnType<typeof stubElement>;
}

function mount(): Mounted {
  const container = stubElement();
  const window = stubWindow();
  const office = mountOffice({
    document: stubDocument(),
    container,
    window,
  });
  return {
    office,
    window,
    container,
    key: (type, event) => window.send(type, event),
    stage: () => {
      const found = container
        .descendants()
        .find((one) => one.className.includes("office__stage"));
      assert.ok(found, "the office must build a stage");
      return found;
    },
  };
}

// ------------------------------------------------------------------ touching

/** A press on the stage at `x`, `y` in tiles, as a pointer would make it. */
function press(
  app: Mounted,
  x: number,
  y: number,
  options: { slide?: number; heldMs?: number } = {},
): void {
  const stage = app.stage();
  const at = { clientX: x * 16, clientY: y * 16 };
  const base = { pointerId: 1, preventDefault: () => undefined };
  stage.dispatch("pointerdown", { ...base, ...at, timeStamp: 0 });
  if (options.slide) {
    stage.dispatch("pointermove", {
      ...base,
      clientX: at.clientX + options.slide,
      clientY: at.clientY,
      timeStamp: 50,
    });
  }
  stage.dispatch("pointerup", {
    ...base,
    clientX: at.clientX + (options.slide ?? 0),
    clientY: at.clientY,
    timeStamp: options.heldMs ?? 80,
  });
}

const lineOf = (app: Mounted): string =>
  app.container
    .descendants()
    .find((one) => one.className.split(" ").includes("office__line"))
    ?.textContent ?? "";

const speakerOf = (app: Mounted): string =>
  app.container
    .descendants()
    .find((one) => one.className.split(" ").includes("office__speaker"))
    ?.textContent ?? "";

test("there is nobody to walk: the office has no player", () => {
  const app = mount();
  assert.equal("player" in app.office, false);
  assert.equal(
    app.container
      .descendants()
      .some((one) => one.className.split(" ").includes("office__touch")),
    false,
    "no pad and no A/B buttons",
  );
});

test("a tap on somebody speaks to them", () => {
  const app = mount();
  const [someone] = app.office.currentMap().people;
  assert.ok(someone);
  press(app, someone.x, someone.y - 0.3);
  assert.match(speakerOf(app), new RegExp(someone.name));
});

test("a press that slides or is held is not a tap", () => {
  const app = mount();
  const [someone] = app.office.currentMap().people;
  assert.ok(someone);
  const idle = lineOf(app);
  press(app, someone.x, someone.y - 0.3, { slide: 30 });
  assert.equal(lineOf(app), idle);
  press(app, someone.x, someone.y - 0.3, { heldMs: 900 });
  assert.equal(lineOf(app), idle);
});

test("a tap on bare floor ends the conversation", () => {
  const app = mount();
  const [someone] = app.office.currentMap().people;
  assert.ok(someone);
  app.office.tap(someone.x, someone.y - 0.3);
  assert.match(speakerOf(app), new RegExp(someone.name));
  app.office.tap(10.5, 14.5);
  assert.equal(speakerOf(app), LINES.ui.idleSpeaker);
});

test("furniture answers a tap, and the door no longer leads outside", () => {
  const app = mount();
  // A shelf on the wall says what it is for.
  app.office.tap(1.5, 4.5);
  assert.equal(
    lineOf(app),
    LINES.objects.places["shelf-brief" as keyof typeof LINES.objects.places] ??
      LINES.objects.placeAbout,
  );
  app.office.tap(9.5, 19.5);
  assert.equal(lineOf(app), LINES.objects.door.closed);
  assert.equal(app.office.world.mapId, "office");
});

test("arrow keys move nothing outside the menu", () => {
  const app = mount();
  const before = app.office.currentMap().people.map((one) => [one.x, one.y]);
  for (const key of ["ArrowLeft", "ArrowUp", "w", "d"]) {
    app.key("keydown", { key, preventDefault: () => undefined });
  }
  app.office.frame(16);
  app.office.frame(400);
  assert.equal(app.office.world.mapId, "office");
  assert.deepEqual(
    app.office.currentMap().people.map((one) => [one.x, one.y]),
    before,
  );
});

test("the menu opens from its button on the room and closes from its own", () => {
  const app = mount();
  const find = (name: string) =>
    app.container
      .descendants()
      .find((one) => one.className.split(" ").includes(name));
  find("office__menubutton")?.click();
  assert.equal(app.office.menu.open, true);
  assert.equal(find("office__menuhint")?.textContent, LINES.menu.closeButton);
  find("office__menuhint")?.click();
  assert.equal(app.office.menu.open, false);
});

test("everyone stands on a walkable tile of their own map", () => {
  const app = mount();
  for (const [id, map] of Object.entries(app.office.maps)) {
    for (const person of map.people) {
      const col = Math.floor(person.x);
      const row = Math.floor(person.y);
      const cell = map.rows[row]?.[col];
      assert.ok(cell !== undefined, `${person.id} stands outside ${id}`);
      assert.ok(
        !map.solid.has(cell),
        `${person.id} stands inside scenery at ${col},${row} of ${id}`,
      );
    }
  }
});

test("every door leads to a map that exists, at a spot you can stand", () => {
  const app = mount();
  for (const [id, map] of Object.entries(app.office.maps)) {
    assert.ok(map.warps.length > 0, `${id} has no way out`);
    for (const warp of map.warps) {
      const destination = app.office.maps[warp.to];
      assert.ok(
        destination,
        `a door in ${id} points at the unknown ${warp.to}`,
      );
      assert.ok(
        !map.solid.has(map.rows[warp.y]?.[warp.x] ?? ""),
        `the door at ${warp.x},${warp.y} of ${id} cannot be walked onto`,
      );
      const col = Math.floor(warp.spawn.x);
      const row = Math.floor(warp.spawn.y);
      assert.ok(
        !destination.solid.has(destination.rows[row]?.[col] ?? ""),
        `the door in ${id} drops the player inside scenery in ${warp.to}`,
      );
    }
  }
});

test("a door sits in a wall rather than in the middle of the floor", () => {
  const app = mount();
  for (const [id, map] of Object.entries(app.office.maps)) {
    for (const warp of map.warps) {
      const beside = [
        map.rows[warp.y]?.[warp.x - 1],
        map.rows[warp.y]?.[warp.x + 1],
      ];
      assert.ok(
        beside.every((tile) => tile !== undefined && map.solid.has(tile)),
        `the door at ${warp.x},${warp.y} of ${id} is not set into a wall`,
      );
    }
  }
});

/**
 * The office as a projection of employments (OFF-003).
 *
 * These are the claims the office makes about the floor: one figure per
 * employment rather than per model, a busy person who cannot stand still, and
 * an agency that is money rather than a person (ADR 0038).
 */

test("the same model hired twice stands up twice, with one face", () => {
  const app = mount();
  const office = app.office;
  const floor = office.currentMap();
  const sonnets = floor.people.filter(
    (person) => person.name === "claude-sonnet-5-5",
  );

  assert.equal(sonnets.length, 2, "two employments, two figures");
  assert.notEqual(sonnets[0]?.id, sonnets[1]?.id, "each is its own employment");
  assert.equal(sonnets[0]?.face, sonnets[1]?.face, "one model, one face");
  office.destroy();
});

test("no agency is standing in the office", () => {
  // An agency is where the money comes from, not somebody at a desk. If one
  // were ever drawn, the player would try to talk to their invoice.
  const app = mount();
  const names = app.office.currentMap().people.map((person) => person.name);
  for (const agency of ["Claude Pro", "Anthropic API", "ChatGPT Plus"]) {
    assert.ok(!names.includes(agency), `${agency} must not be a person`);
  }
  app.office.destroy();
});

test("an employment holding two runs will not stand still", () => {
  const app = mount();
  const office = app.office;
  const busy = office.state.floor.employments.find((one) => one.load > 1);
  const calm = office.state.floor.employments.find((one) => one.load === 1);
  assert.ok(busy, "the opening must give somebody two runs");
  assert.ok(calm, "and somebody else only one");

  const seen = new Set<string>();
  const held = new Set<string>();
  for (let ms = 0; ms <= 12000; ms += 50) {
    office.frame(ms);
    const at = office.spotOf(busy.employmentId);
    seen.add(`${at.x.toFixed(2)},${at.y.toFixed(2)}`);
    const still = office.spotOf(calm.employmentId);
    held.add(`${still.x.toFixed(2)},${still.y.toFixed(2)}`);
  }

  assert.ok(seen.size > 1, "a busy desk moves");
  assert.equal(held.size, 1, "a desk with one run does not");
  office.destroy();
});

test("the office counts the runs it was told about, not the people", () => {
  const app = mount();
  const facts = app.office.state.floor;
  const runs = facts.employments.reduce((total, one) => total + one.load, 0);
  assert.ok(
    runs > facts.employments.length,
    "somebody is holding more than one run",
  );
  app.office.destroy();
});

test("a tap on the room's picture lands where it was, however the page is zoomed (ADR 0088)", () => {
  const app = mount();
  const [someone] = app.office.currentMap().people;
  assert.ok(someone);
  const canvas = app.container
    .descendants()
    .find((one) => one.className.split(" ").includes("office__screen"));
  assert.ok(canvas);
  // A zoomed page: the stage's box says nothing true; the picture is 640 wide.
  Object.assign(canvas, { clientWidth: 640, clientHeight: 640 });
  const stage = app.stage();
  const scale = 640 / (20 * 16);
  const base = {
    pointerId: 2,
    preventDefault: () => undefined,
    target: canvas,
  };
  const where = {
    clientX: 9999,
    clientY: 9999,
    offsetX: someone.x * 16 * scale,
    offsetY: (someone.y - 0.3) * 16 * scale,
  };
  stage.dispatch("pointerdown", { ...base, ...where, timeStamp: 0 });
  stage.dispatch("pointerup", { ...base, ...where, timeStamp: 80 });
  assert.match(speakerOf(app), new RegExp(someone.name));
});
