import assert from "node:assert/strict";
import test from "node:test";

import {
  HIRE_LOOK_DISTANCE,
  HIRE_LOOK_STOCK,
  HIRE_LOOK_STOCK_SIZE,
  LOOK_PART_SIZES,
  freeLook,
} from "./look-stock.ts";

test("the stock holds its number of looks, each a combination that exists, none alike", () => {
  assert.equal(HIRE_LOOK_STOCK.length, HIRE_LOOK_STOCK_SIZE);
  assert.equal(new Set(HIRE_LOOK_STOCK).size, HIRE_LOOK_STOCK.length);
  const parts = HIRE_LOOK_STOCK.map((id) => {
    assert.match(id, /^look-\d{5}$/u);
    return id.slice("look-".length).split("").map(Number);
  });
  for (const one of parts) {
    one.forEach((part, at) => assert.ok(part < (LOOK_PART_SIZES[at] ?? 0)));
  }
  for (const [index, one] of parts.entries()) {
    for (const other of parts.slice(index + 1)) {
      const differing = one.filter((part, at) => part !== other[at]).length;
      assert.ok(differing >= HIRE_LOOK_DISTANCE);
    }
  }
});

test("a free look is the first nobody has, and the stock goes round when all are taken", () => {
  assert.equal(freeLook([]), HIRE_LOOK_STOCK[0]);
  assert.equal(
    freeLook(["look-a", HIRE_LOOK_STOCK[0] ?? "", HIRE_LOOK_STOCK[1] ?? ""]),
    HIRE_LOOK_STOCK[2],
  );
  const all = [...HIRE_LOOK_STOCK];
  assert.equal(freeLook(all), HIRE_LOOK_STOCK[0]);
  assert.equal(freeLook([...all, "look-a"]), HIRE_LOOK_STOCK[1]);
});
