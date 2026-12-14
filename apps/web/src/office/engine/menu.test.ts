import assert from "node:assert/strict";
import { test } from "node:test";

import { CATALOGUE } from "../data/index.ts";
import { mountOffice, type OfficeHandle } from "./office.ts";
import { stubDocument, stubElement, stubWindow } from "./stub-dom.ts";
import type { Row, Screen, Where } from "./screens.ts";

/**
 * The command frame.
 *
 * It opens, it replaces its contents as you go deeper, and B walks back out
 * the way it came. These drive it the way a player does — B, the cursor, A —
 * and ask what the frame is showing afterwards. `menuScreen()` returns the
 * screen as data, so a test never reads the DOM to know what is on it, which
 * also means these say nothing about how the frame looks.
 */

function opened(): OfficeHandle {
  const office = mountOffice({
    document: stubDocument(),
    container: stubElement(),
    window: stubWindow(),
  });
  office.pressB();
  return office;
}

const shown = (
  office: OfficeHandle,
): Screen & {
  at: Where;
  index: number;
  depth: number;
} => {
  const screen = office.menuScreen();
  assert.ok(screen, "the frame must be open");
  return screen;
};

const choices = (screen: Screen): Row[] =>
  screen.rows.filter((row) => row.into);

/** Walks the cursor onto the row with this label and presses A. */
function choose(office: OfficeHandle, label: string): void {
  const screen = shown(office);
  const at = choices(screen).findIndex((row) => row.label === label);
  assert.notEqual(at, -1, `no row called ${label} in ${screen.title}`);
  office.menuPick(at);
}

test("B opens the frame and B closes it again", () => {
  const office = mountOffice({
    document: stubDocument(),
    container: stubElement(),
    window: stubWindow(),
  });
  assert.equal(office.menu.open, false);

  office.pressB();
  assert.equal(office.menu.open, true, "B must open the menu");
  assert.equal(shown(office).depth, 1);

  office.pressB();
  assert.equal(office.menu.open, false, "B must close it again");

  office.pressB();
  assert.equal(office.menu.open, true, "and open it once more");
});

test("the root menu is the list in the menu data, in order", () => {
  const screen = shown(opened());
  assert.equal(
    screen.rows.map((row) => row.label).join(),
    ["AI従業員", "会社情報", "契約サービス", "図鑑"].join(),
  );
  assert.equal(choices(screen).length, screen.rows.length);
});

test("every root item opens a screen with something on it", () => {
  for (const label of ["AI従業員", "会社情報", "契約サービス", "図鑑"]) {
    const office = opened();
    choose(office, label);
    const screen = shown(office);
    assert.equal(screen.depth, 2, `${label} must open one screen deep`);
    assert.ok(screen.title, `${label} opened a screen with no heading`);
    assert.ok(screen.rows.length > 0, `${label} opened an empty screen`);
  }
});

test("B climbs back one screen at a time, then closes", () => {
  const office = opened();
  choose(office, "図鑑");
  choose(office, "AIモデル");
  assert.equal(shown(office).depth, 3);

  office.pressB();
  assert.equal(shown(office).title, "図鑑", "one step at a time");
  office.pressB();
  assert.equal(shown(office).depth, 1, "back at the root");
  office.pressB();
  assert.equal(office.menu.open, false, "and out of the frame");
});

test("the cursor moves, wraps, and skips rows that are not choices", () => {
  const office = opened();
  const count = choices(shown(office)).length;
  assert.equal(shown(office).index, 0);

  office.menuMove(1);
  assert.equal(shown(office).index, 1);
  office.menuMove(-1);
  office.menuMove(-1);
  assert.equal(shown(office).index, count - 1, "the cursor wraps");

  choose(office, "契約サービス");
  const services = shown(office);
  assert.ok(
    services.rows.length > choices(services).length,
    "this screen is supposed to have rows that are not choices",
  );
  for (let step = 0; step < choices(services).length + 2; step += 1) {
    office.menuMove(1);
    const row = choices(shown(office))[shown(office).index];
    assert.ok(row?.into, "the cursor landed on something that is not a choice");
  }
});

test("the AI従業員 screen shows the state the event list produced", () => {
  const office = opened();
  choose(office, "AI従業員");
  const staff = shown(office);
  assert.equal(choices(staff).length, office.staff.length);

  // The one waiting for an answer is whoever the opening left waiting.
  const waiting = office.staff.find(
    (one) => office.activityOf(one.id) === "waiting_for_approval",
  );
  assert.ok(waiting, "the opening must leave somebody waiting");
  office.menuPick(
    choices(staff).findIndex((row) => row.into?.who === waiting.id),
  );

  const person = shown(office);
  assert.equal(
    person.rows.find((row) => row.label === "いまの状態")?.value,
    "承認待ち",
    "the screen must show what the opening events left behind",
  );
  // A persona is a model and an agency pays for it, so both are on the sheet.
  assert.ok(person.rows.some((row) => row.label === "派遣元"));
  assert.ok(person.rows.some((row) => row.label === "力の入れ方"));

  // The model is named as its tool names it. Without a bridge to list it,
  // there is no sheet to open, rather than one kept by hand (ADR 0158).
  const model = person.rows.find((row) => row.label === "使用モデル");
  assert.equal(model?.value, waiting.name);
  assert.equal(model?.into, undefined);
});

test("会社情報 shows the running numbers, and A backs out of it", () => {
  const office = opened();
  choose(office, "会社情報");
  const screen = shown(office);
  const value = (label: string) =>
    screen.rows.find((row) => row.label === label)?.value;

  assert.equal(value("会社名"), office.state.company);
  assert.equal(value("イベント"), office.state.floor.delivered);
  assert.equal(value("従業員数"), office.staff.length);
  assert.equal(choices(screen).length, 0, "nothing here is choosable");

  // With nothing to choose, A is a second way back rather than a dead key.
  office.pressA();
  assert.equal(shown(office).depth, 1);
});

test("契約サービス lists what the company contracted, and opens each one", () => {
  const office = opened();
  choose(office, "契約サービス");
  const screen = shown(office);

  assert.ok(choices(screen).length > 0, "no services were listed");
  for (const row of choices(screen)) {
    assert.ok(row.value, `${String(row.label)} has no contract status`);
  }
  assert.ok(screen.rows.some((row) => row.label === "社内予算"));

  office.menuPick(0);
  assert.ok(
    shown(office).rows.some((row) => row.label === "契約状態"),
    "a contracted entry must say so on its own sheet",
  );
});

test("図鑑 goes category, provider, entry, parameters", () => {
  const office = opened();
  choose(office, "図鑑");
  // The written categories, and the AIモデル read from the bridge.
  assert.equal(choices(shown(office)).length, CATALOGUE.categories.length + 1);

  choose(office, "サンドボックス・実行環境");
  assert.ok(choices(shown(office)).some((row) => row.label === "Daytona"));

  choose(office, "Daytona");
  assert.ok(choices(shown(office)).length > 0);

  office.menuPick(0);
  const sheet = shown(office);
  assert.equal(sheet.depth, 5, "the sheet is four steps in from the root");
  assert.ok(sheet.rows.some((row) => row.label === "提供元"));
  assert.ok(sheet.rows.some((row) => row.label === "確認日"));
});

test("AIモデル with no company to ask names no model, and says why", () => {
  const office = opened();
  choose(office, "図鑑");
  const row = shown(office).rows.find((one) => one.label === "AIモデル");
  assert.equal(row?.soft, true);
  choose(office, "AIモデル");
  const screen = shown(office);
  assert.equal(choices(screen).length, 0, "no agency, no model, no guess");
  assert.ok(
    screen.rows.some((one) => /いまは一覧を取れません/u.test(String(one.text))),
  );
});

test("a confirmed value is shown as written, with where it came from", () => {
  const office = opened();
  choose(office, "図鑑");
  choose(office, "派遣元（契約の枠）");
  choose(office, "Anthropic");
  choose(office, "Claude Pro");

  const sheet = shown(office);
  const value = (label: string) =>
    sheet.rows.find((row) => row.label === label)?.value;

  assert.match(String(value("料金")), /\$20/);
  assert.match(String(value("確認日")), /^\d{4}-\d{2}-\d{2}$/);
  assert.match(String(value("出典")), /^https:\/\//);
});

test("a value nobody has confirmed says so instead of showing a number", () => {
  const office = opened();
  const gap = CATALOGUE.categories
    .flatMap((category) =>
      category.providers.flatMap((provider) =>
        provider.entries.map((entry) => ({ category, provider, entry })),
      ),
    )
    .find(({ entry }) => entry.facts.some(([, value]) => value === null));
  assert.ok(gap, "nothing in the catalogue is unconfirmed any more");

  choose(office, "図鑑");
  choose(office, gap.category.name);
  choose(office, gap.provider.name);
  choose(office, gap.entry.name);

  const unverified = shown(office).rows.filter((row) => row.soft);
  assert.ok(unverified.length > 0, "some rows must be marked");
  const admissions = [CATALOGUE.unknown, "確認していません"];
  for (const row of unverified) {
    assert.ok(
      admissions.includes(String(row.value)),
      `${String(row.label)} is marked unconfirmed but reads as "${String(row.value)}"`,
    );
  }
});

test("left and right leaf through the catalogue, across every wall", () => {
  const office = opened();
  const order = office.catalogueOrder;

  choose(office, "図鑑");
  choose(office, "派遣元（契約の枠）");
  choose(office, "Anthropic");
  office.menuPick(choices(shown(office)).length - 1);

  const before = shown(office);
  const at = order.indexOf(String(before.at.ref));
  assert.notEqual(at, -1);

  office.menuFlip(1);
  const after = shown(office);
  assert.equal(after.at.ref, order[at + 1], "right steps to the next sheet");
  assert.notEqual(
    String(after.at.ref).split("/")[1],
    String(before.at.ref).split("/")[1],
    "and here that means crossing from one provider to the next",
  );

  office.menuFlip(-1);
  assert.equal(shown(office).at.ref, before.at.ref, "left goes back");
});

test("turning the page replaces the sheet instead of stacking one", () => {
  const office = opened();
  choose(office, "図鑑");
  choose(office, "派遣元（契約の枠）");
  choose(office, "Anthropic");
  office.menuPick(0);

  const depth = shown(office).depth;
  office.menuFlip(1);
  office.menuFlip(1);
  assert.equal(shown(office).depth, depth, "the frame must not stack");

  office.pressB();
  assert.equal(shown(office).title, "Anthropic");
});

test("the catalogue is a loop: paging past either end comes round", () => {
  const office = opened();
  const order = office.catalogueOrder;

  choose(office, "図鑑");
  office.menuPick(0);
  office.menuPick(0);
  office.menuPick(0);
  assert.equal(shown(office).at.ref, order[0], "start at the first sheet");

  office.menuFlip(-1);
  assert.equal(shown(office).at.ref, order[order.length - 1]);
  office.menuFlip(1);
  assert.equal(shown(office).at.ref, order[0]);
});

test("the ratings sit in the same place on every sheet of a kind", () => {
  // The point of leafing through is comparing the bars, so within a category
  // every sheet has to put the same axis on the same row. Anything that varies
  // in length belongs below them.
  const office = opened();
  for (const category of CATALOGUE.categories) {
    let shape: string | null = null;
    for (const provider of category.providers) {
      for (const entry of provider.entries) {
        const reference = `${category.id}/${provider.id}/${entry.id}`;
        office.menu.trail = [{ at: { id: "entry", ref: reference }, index: 0 }];
        const rows = shown(office).rows;
        const here = rows
          .map((row, index) =>
            row.bar === undefined ? null : `${index}:${String(row.label)}`,
          )
          .filter((one) => one !== null)
          .join();

        assert.ok(here.length > 0, `${reference} shows no ratings`);
        shape ??= here;
        assert.equal(
          here,
          shape,
          `${reference} puts its ratings on different rows from the rest`,
        );
      }
    }
  }
});

test("nothing that changes size sits above the ratings", () => {
  const office = opened();
  const order = office.catalogueOrder;
  for (const reference of [order[0], order[order.length - 1]]) {
    office.menu.trail = [
      { at: { id: "entry", ref: String(reference) }, index: 0 },
    ];
    const rows = shown(office).rows;
    const above = rows.slice(
      0,
      rows.findIndex((row) => row.bar !== undefined),
    );
    assert.equal(
      above.length,
      1,
      `${String(reference)} has rows above the bars`,
    );
    assert.ok(
      above[0]?.heading,
      "the only row above the bars is their heading",
    );
  }
});

test("B answers the conversation before it opens the menu", () => {
  const office = mountOffice({
    document: stubDocument(),
    container: stubElement(),
    window: stubWindow(),
  });
  const busy = office.staff.find(
    (one) => office.activityOf(one.id) === "running_command",
  );
  assert.ok(busy, "somebody must be at a terminal");
  const before = office.state.floor.delivered;
  office.tap(busy.x, busy.y);
  assert.equal(office.state.floor.delivered, before, "talking records nothing");

  office.pressB();
  assert.equal(office.menu.open, false, "B closed the conversation");
  office.pressB();
  assert.equal(office.menu.open, true, "the next B opens the menu");
});

test("approving a build spends credits and records an artifact", () => {
  const office = mountOffice({
    document: stubDocument(),
    container: stubElement(),
    window: stubWindow(),
  });
  const waiting = office.staff.find(
    (one) => office.activityOf(one.id) === "waiting_for_approval",
  );
  assert.ok(waiting, "the opening must leave somebody waiting");
  const before = office.state.credits;
  const artifactsBefore = office.state.floor.artifacts.length;

  office.tap(waiting.x, waiting.y);
  // A: the first choice, which is the one that approves.
  office.pressA();
  assert.ok(office.state.credits < before, "an approval spends credits");
  assert.equal(office.activityOf(waiting.id), "building");

  office.pressB();
  office.tap(waiting.x, waiting.y);
  office.pressA();
  assert.equal(
    office.state.floor.artifacts.length,
    artifactsBefore + 1,
    "receiving records an artifact",
  );
});
