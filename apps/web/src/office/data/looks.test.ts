import assert from "node:assert/strict";
import test from "node:test";

import { HIRE_LOOK_STOCK } from "@openceo/domain";

import {
  LOOK_DISTANCE,
  LOOK_STOCK,
  LOOK_STOCK_SIZE,
  lookId,
  lookRecipe,
} from "./looks.ts";

const partsOf = (id: string) => id.slice("look-".length).split("");

test("the server's copy of the stock is this stock (ADR 0173)", () => {
  // The server picks a look when an employee hires on the owner's words. It
  // cannot read this file, so the domain keeps the ids; they must be the
  // looks the office can draw.
  assert.deepEqual(HIRE_LOOK_STOCK, LOOK_STOCK);
});

test("the stock holds its number of looks, none the same", () => {
  assert.equal(LOOK_STOCK.length, LOOK_STOCK_SIZE);
  assert.equal(new Set(LOOK_STOCK).size, LOOK_STOCK.length);
});

test("any two looks in stock differ in enough parts to tell apart", () => {
  for (const [index, one] of LOOK_STOCK.entries()) {
    for (const other of LOOK_STOCK.slice(index + 1)) {
      const differing = partsOf(one).filter(
        (part, at) => part !== partsOf(other)[at],
      ).length;
      assert.ok(differing >= LOOK_DISTANCE, `${one} and ${other}`);
    }
  }
});

test("a look's id spells its parts, and only real parts are a look", () => {
  assert.equal(lookId([2, 7, 3, 5, 1]), "look-27351");
  const recipe = lookRecipe("look-27351");
  assert.equal(recipe?.style, "spiky");
  assert.equal(recipe?.eyes, "sleepy");
  assert.equal(recipe?.palette.hair, "#7a4ab0");
  assert.equal(lookRecipe("look-a"), null);
  assert.equal(lookRecipe("look-99999"), null);
  assert.ok(LOOK_STOCK.every((id) => lookRecipe(id) !== null));
});

test("the stock is the same every time it is made", async () => {
  const again = await import(`./looks.ts?again=${String(Date.now())}`);
  assert.deepEqual(again.LOOK_STOCK, LOOK_STOCK);
});
