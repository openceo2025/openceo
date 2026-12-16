/**
 * The ids of the looks a new employee can arrive with (ADR 0072, ADR 0173).
 *
 * A look id spells a combination digit by digit — `look-27351` is hair style
 * 2, hair colour 7, skin 3, shirt 5, eyes 1. The office draws the stock from
 * its own copy of this list (`apps/web/src/office/data/looks.ts`), which also
 * holds the colours; that file stays free of imports so the asset generator
 * can read it without a build. This copy is for the server, which has to pick
 * a look when an employee hires on the owner's words. A test in the office
 * holds the two lists equal.
 */

/** How many choices each part has: style, hair, skin, shirt, eyes. */
export const LOOK_PART_SIZES: readonly [
  number,
  number,
  number,
  number,
  number,
] = [6, 10, 6, 10, 3];

/** How many looks are in stock. */
export const HIRE_LOOK_STOCK_SIZE = 100;
/** Parts in which any two looks in stock differ, at least. */
export const HIRE_LOOK_DISTANCE = 3;
const SEED = 20261013;

type Parts = readonly number[];

/** A small seeded generator, so the stock is the same everywhere. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function distance(first: Parts, second: Parts): number {
  return first.reduce(
    (total, part, index) => total + (part === second[index] ? 0 : 1),
    0,
  );
}

/** The stock, in the order the generator found them. */
export const HIRE_LOOK_STOCK: readonly string[] = (() => {
  const random = seeded(SEED);
  const chosen: Parts[] = [];
  for (
    let tries = 0;
    chosen.length < HIRE_LOOK_STOCK_SIZE && tries < 200_000;
    tries += 1
  ) {
    const parts = LOOK_PART_SIZES.map((size) => Math.floor(random() * size));
    if (chosen.every((one) => distance(one, parts) >= HIRE_LOOK_DISTANCE)) {
      chosen.push(parts);
    }
  }
  return chosen.map((parts) => `look-${parts.join("")}`);
})();

/**
 * A look for somebody who arrives without the owner choosing one: the first
 * in stock nobody here has, so nobody arrives looking like a colleague. When
 * every look is taken, the stock is gone round again from where `taken` ends.
 */
export function freeLook(taken: readonly string[]): string {
  const used = new Set(taken);
  const free = HIRE_LOOK_STOCK.find((look) => !used.has(look));
  if (free !== undefined) return free;
  return HIRE_LOOK_STOCK[taken.length % HIRE_LOOK_STOCK.length] ?? "look-a";
}
