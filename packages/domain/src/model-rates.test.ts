import assert from "node:assert/strict";
import { test } from "node:test";

import { MODEL_RATES, RATES_CHECKED, ratesFor } from "./model-rates.ts";

test("the current Claude models carry the prices checked at the source", () => {
  assert.match(RATES_CHECKED, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(ratesFor("claude-fable-5-2")?.inputCentsPerMillion, 800);
  assert.equal(ratesFor("claude-opus-5-5")?.outputCentsPerMillion, 2000);
  assert.equal(ratesFor("claude-sonnet-5-5")?.cacheReadCentsPerMillion, 10);
});

test("a model is priced by its exact identifier, never by a near one", () => {
  // The bridge names Haiku 4.5 with its date; the card names it without. A
  // price that only looks like the right one is not shown (ADR 0158).
  assert.equal(ratesFor("claude-haiku-4-5-20251001"), null);
  assert.equal(
    ratesFor("claude-haiku-5-5"),
    null,
    "tiered, so not on the card",
  );
  assert.equal(ratesFor("gpt-6.2-sol"), null);
  assert.equal(ratesFor(""), null);
});

test("every rate is a whole number of cents", () => {
  for (const rates of Object.values(MODEL_RATES)) {
    for (const value of [
      rates.inputCentsPerMillion,
      rates.outputCentsPerMillion,
      rates.cacheReadCentsPerMillion,
      rates.cacheWriteCentsPerMillion,
    ]) {
      assert.ok(
        Number.isInteger(value),
        `${rates.model} has a fractional rate`,
      );
    }
  }
});
