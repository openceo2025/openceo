import assert from "node:assert/strict";
import { test } from "node:test";

import { CAST, CATALOGUE, LINES, MENU, WORLD } from "./index.ts";

/**
 * The editable content.
 *
 * These files are meant to be changed often and by hand: a new map, a moved
 * character, a rewritten line, a service added to the catalogue. What is checked
 * here is the joins between them, which is where a hand edit goes wrong — a
 * character placed who does not exist, a line written for nobody, a reference
 * to a catalogue entry that was renamed.
 *
 * They read the data alone, without the office, so a failure points at a data
 * file and not at the engine.
 */

const castIds = new Set(CAST.map((character) => character.id));

/** Resolves a category/provider/entry reference, the way the office does. */
function resolve(reference: string): unknown {
  const [categoryId, providerId, entryId] = String(reference).split("/");
  const category = CATALOGUE.categories.find((one) => one.id === categoryId);
  const provider = category?.providers.find((one) => one.id === providerId);
  return provider?.entries.find((one) => one.id === entryId) ?? null;
}

const everyEntry = () =>
  CATALOGUE.categories.flatMap((category) =>
    category.providers.flatMap((provider) =>
      provider.entries.map((entry) => ({ category, provider, entry })),
    ),
  );

test("the cast is a list of distinct characters with colours", () => {
  assert.equal(castIds.size, CAST.length, "two characters share an id");
  assert.ok(castIds.has("player"), "the operator must be in the cast");
  for (const character of CAST) {
    assert.ok(character.name, `${character.id} has no name`);
    for (const part of ["skin", "hair", "shirt"] as const) {
      assert.match(
        character.palette[part],
        /^#[0-9a-f]{6}$/,
        `${character.id} has no ${part} colour`,
      );
    }
  }
});

test("everybody placed on a map exists, and nobody is placed twice", () => {
  const placed: string[] = [];
  for (const [id, map] of Object.entries(WORLD.maps)) {
    for (const person of map.people) {
      assert.ok(
        castIds.has(person.id),
        `${id} places ${person.id}, who is not in the cast`,
      );
      placed.push(person.id);
    }
  }
  assert.equal(
    new Set(placed).size,
    placed.length,
    "somebody is in two places",
  );
});

test("every written line belongs to somebody who is in the world", () => {
  const placed = new Set(
    Object.values(WORLD.maps).flatMap((map) =>
      map.people.map((person) => person.id),
    ),
  );
  for (const [id, lines] of Object.entries(LINES.people)) {
    assert.ok(castIds.has(id), `lines are written for the unknown ${id}`);
    assert.ok(placed.has(id), `${id} has lines but stands on no map`);
    assert.ok(lines.length > 0, `${id} has an empty list of lines`);
  }
});

test("the opening events name people and states the office knows", () => {
  const staff = new Set(
    WORLD.company.employments.map((employment) => employment.id),
  );
  for (const written of WORLD.opening) {
    assert.ok(
      staff.has(written.employment),
      `the opening drives ${written.employment}, who is not employed here`,
    );
    assert.ok(written.run, "an opening event belongs to no run");
    assert.match(
      written.event,
      /^[a-z]+.[a-z_]+$/,
      `${written.event} is not a runtime event type`,
    );
  }
});

test("the office opens on a real map", () => {
  const map = WORLD.maps[WORLD.start.map as keyof typeof WORLD.maps];
  assert.ok(map, `start.map names the unknown map ${WORLD.start.map}`);
});

test("every line the engine fills carries the placeholders it fills", () => {
  // The engine passes exactly these. A line missing one silently drops the
  // information; a line with a name the engine does not pass shows the
  // placeholder on screen, which is the loud half of the same problem.
  for (const [text, expected] of [
    [LINES.ui.speaker, ["name", "role"]],
    [LINES.approval.ask, ["title", "cost"]],
    [LINES.detail.say, ["label", "count"]],
  ] as const) {
    const used = [...String(text).matchAll(/\{(\w+)\}/g)].map((one) => one[1]);
    assert.deepEqual(
      [...new Set(used)].sort(),
      [...expected].sort(),
      `"${String(text).slice(0, 20)}" uses placeholders the engine does not fill`,
    );
  }
});

test("every menu item names a screen the engine can build", () => {
  const screens = new Set(["staff", "company", "services", "catalogue"]);
  assert.ok(MENU.items.length > 0, "the menu has no items");
  for (const item of MENU.items) {
    assert.ok(item.label, "a menu item has no label");
    assert.ok(
      screens.has(item.screen),
      `the menu item ${item.label} opens the unknown screen ${item.screen}`,
    );
  }
});

test("the catalogue is addressable: ids are unique at every level", () => {
  const seen = new Set<string>();
  for (const { category, provider, entry } of everyEntry()) {
    const reference = `${category.id}/${provider.id}/${entry.id}`;
    assert.equal(seen.has(reference), false, `${reference} appears twice`);
    seen.add(reference);
    assert.ok(entry.name, `${reference} has no name`);
    assert.ok(entry.facts.length > 0, `${reference} states no facts`);
  }
});

test("facts are either written or left unknown, never guessed", () => {
  // The repository rule is that unknown prices and limits stay unknown. A fact
  // is text somebody confirmed, or null, which the screen prints as 未確認.
  for (const { entry } of everyEntry()) {
    for (const [label, value] of entry.facts) {
      assert.ok(label, `a fact of ${entry.id} has no label`);
      assert.ok(
        value === null || typeof value === "string",
        `${entry.id}/${String(label)} is a ${typeof value}; write text or null`,
      );
    }
    assert.ok(
      entry.checked === null || typeof entry.checked === "string",
      `${entry.id} has a strange checked date`,
    );
    assert.ok(
      entry.source === null || String(entry.source).startsWith("http"),
      `${entry.id} cites something that is not a link`,
    );
  }
});

test("ratings use the axes their category declares, and stay in range", () => {
  for (const { category, entry } of everyEntry()) {
    const scales =
      CATALOGUE.scales[category.scales as keyof typeof CATALOGUE.scales];
    assert.ok(
      scales,
      `${category.id} names the unknown scale ${category.scales}`,
    );
    const known = new Set(scales.map((scale) => scale.id));
    for (const [id, value] of Object.entries(entry.stats)) {
      assert.ok(known.has(id), `${entry.id} rates "${id}", which has no axis`);
      assert.ok(
        Number.isInteger(value) && value >= 0 && value <= 100,
        `${entry.id}/${id} is ${value}; ratings run 0 to 100`,
      );
    }
    for (const scale of scales) {
      assert.ok(
        (entry.stats as Record<string, number>)[scale.id] !== undefined,
        `${entry.id} has no ${scale.id} rating`,
      );
    }
  }
});

test("every catalogue entry has a picture to draw", () => {
  const forms = new Set([
    "orb",
    "drop",
    "prism",
    "cube",
    "star",
    "ring",
    "tower",
    "disk",
    "beast",
  ]);
  for (const { entry } of everyEntry()) {
    assert.ok(forms.has(entry.sprite.form), `${entry.id} has a strange form`);
    assert.ok(entry.sprite.colors.length >= 1, `${entry.id} has no colours`);
    for (const colour of entry.sprite.colors) {
      assert.match(
        colour,
        /^#[0-9a-f]{6}$/,
        `${entry.id} has a strange colour`,
      );
    }
  }
});

test("the catalogue names no AI model: those come from the bridge (ADR 0158)", () => {
  assert.equal(
    CATALOGUE.categories.some((category) => category.id === "ai"),
    false,
    "a hand-written list of models went stale every time a model shipped",
  );
  assert.equal("ai" in CATALOGUE.scales, false);
});

test("every contract the company holds resolves in the catalogue", () => {
  for (const contract of [
    ...WORLD.company.agencies,
    ...WORLD.company.equipment,
  ]) {
    assert.ok(
      resolve(contract.ref),
      `the company holds ${contract.ref}, which the catalogue does not have`,
    );
    assert.ok(contract.status, `${contract.ref} has no contract status`);
  }
});

test("an employment names a model, an agency and a face that exist", () => {
  // The three joins ADR 0038 rests on. A typo in any of them would put
  // somebody in the office who works for nobody, or who has no face to draw.
  const agencies = new Set(WORLD.company.agencies.map((one) => one.id));
  const ids = new Set<string>();
  for (const employment of WORLD.company.employments) {
    assert.equal(
      ids.has(employment.id),
      false,
      `two employments share the id ${employment.id}`,
    );
    ids.add(employment.id);
    assert.ok(employment.model, `${employment.id} works as no model`);
    assert.ok(
      agencies.has(employment.agency),
      `${employment.id} is paid by ${employment.agency}, which the company does not hold`,
    );
    assert.ok(
      castIds.has(employment.face),
      `${employment.id} wears the face ${employment.face}, which is not in the cast`,
    );
    assert.ok(employment.role, `${employment.id} has no role`);
    assert.ok(
      LINES.menu.effort[employment.effort as keyof typeof LINES.menu.effort],
      `${employment.id} is trying at "${employment.effort}", which has no name`,
    );
  }
});

test("an agency is a plan in the catalogue, paid one of the two ways", () => {
  for (const agency of WORLD.company.agencies) {
    const found = resolve(agency.ref) as { kind?: string } | null;
    assert.ok(found, `${agency.id} points at nothing`);
    assert.ok(
      agency.ref.startsWith("agency/"),
      `${agency.id} points at ${agency.ref}, which is not an agency`,
    );
    assert.ok(
      LINES.menu.billing[agency.billing as keyof typeof LINES.menu.billing],
      `${agency.id} is paid "${agency.billing}", which has no name`,
    );
  }
});

test("nobody stands in the office who is not employed there", () => {
  // The office map names nobody: the staff are the company's employments, so
  // the room cannot quietly contain somebody nobody is paying for (INV-002).
  const office = WORLD.maps[WORLD.start.map as keyof typeof WORLD.maps];
  assert.equal(office.people.length, 0, "the office map still names people");
  assert.ok(WORLD.company.employments.length > 0, "nobody works here at all");
});

test("every map is a rectangle, and the office fills the square screen", () => {
  for (const [id, map] of Object.entries(WORLD.maps)) {
    const width = map.rows[0]?.length ?? 0;
    for (const [index, row] of map.rows.entries()) {
      assert.equal(row.length, width, `${id} row ${index} is a different size`);
    }
  }
  const office = WORLD.maps.office;
  assert.equal(office.rows.length, 20, "the office is held whole at 20 tiles");
  assert.equal(office.rows[0]?.length, 20);
});
