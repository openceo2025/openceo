/**
 * The looks a new employee can arrive with (CO-026, ADR 0072).
 *
 * A look is a combination: hair style, hair colour, skin, shirt and eyes.
 * Its id spells the combination out, digit by digit — `look-27351` is style
 * 2, hair 7, skin 3, shirt 5, eyes 1 — so an employee keeps the same face
 * whatever happens to the stock below.
 *
 * The stock is a fixed number of looks drawn from every combination with a
 * fixed seed, each one different from every other in at least
 * `LOOK_DISTANCE` of the five parts, so two candidates side by side never
 * look like the same person in another shirt. Pure: the same list on every
 * machine, for the page and for `scripts/generate-office-assets.mjs`.
 */

export type HairStyle =
  "short" | "long" | "spiky" | "bob" | "ponytail" | "buzz";
export type EyeStyle = "round" | "sleepy" | "glasses";

export const HAIR_STYLES: readonly HairStyle[] = [
  "short",
  "long",
  "spiky",
  "bob",
  "ponytail",
  "buzz",
];

export const EYE_STYLES: readonly EyeStyle[] = ["round", "sleepy", "glasses"];

export const HAIR_COLORS: readonly string[] = [
  "#1f1f2b", // black
  "#3a2a1e", // dark brown
  "#6a4a2a", // brown
  "#a3482f", // chestnut
  "#d9b45a", // blonde
  "#e8e6f0", // platinum
  "#8a8a98", // silver
  "#7a4ab0", // purple
  "#3a5aa8", // blue
  "#d97aa8", // pink
];

export const SKIN_COLORS: readonly string[] = [
  "#f4d6bd",
  "#f1cdb0",
  "#e3b693",
  "#d6ab84",
  "#b9845e",
  "#8a5a3c",
];

export const SHIRT_COLORS: readonly string[] = [
  "#e05f5f", // red
  "#4f8fdc", // blue
  "#f0c95a", // yellow
  "#5fc08a", // green
  "#8a5fd1", // purple
  "#3fb8c8", // teal
  "#e8e8ee", // white
  "#d97a3a", // orange
  "#d16a9a", // pink
  "#34406a", // navy
];

/** How many looks are in stock. Enough that hiring rarely repeats itself. */
export const LOOK_STOCK_SIZE = 100;
/** Parts in which any two looks in stock differ, at least. */
export const LOOK_DISTANCE = 3;
const SEED = 20261013;

export interface LookRecipe {
  readonly style: HairStyle;
  readonly eyes: EyeStyle;
  readonly palette: {
    readonly skin: string;
    readonly hair: string;
    readonly shirt: string;
  };
}

type Parts = readonly [number, number, number, number, number];

const SIZES: Parts = [
  HAIR_STYLES.length,
  HAIR_COLORS.length,
  SKIN_COLORS.length,
  SHIRT_COLORS.length,
  EYE_STYLES.length,
];

/** The id of a combination. */
export function lookId(parts: Parts): string {
  return `look-${parts.join("")}`;
}

/** The combination a look id spells, or null for any other id. */
export function lookRecipe(id: string): LookRecipe | null {
  const digits = /^look-(\d)(\d)(\d)(\d)(\d)$/u.exec(id);
  if (!digits) return null;
  const [style, hair, skin, shirt, eyes] = digits
    .slice(1)
    .map(Number) as unknown as Parts;
  const chosen = [
    HAIR_STYLES[style],
    HAIR_COLORS[hair],
    SKIN_COLORS[skin],
    SHIRT_COLORS[shirt],
    EYE_STYLES[eyes],
  ] as const;
  if (chosen.some((one) => one === undefined)) return null;
  return {
    style: chosen[0] as HairStyle,
    eyes: chosen[4] as EyeStyle,
    palette: {
      hair: chosen[1] as string,
      skin: chosen[2] as string,
      shirt: chosen[3] as string,
    },
  };
}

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
export const LOOK_STOCK: readonly string[] = (() => {
  const random = seeded(SEED);
  const chosen: Parts[] = [];
  for (
    let tries = 0;
    chosen.length < LOOK_STOCK_SIZE && tries < 200_000;
    tries += 1
  ) {
    const parts = SIZES.map((size) =>
      Math.floor(random() * size),
    ) as unknown as Parts;
    if (chosen.every((one) => distance(one, parts) >= LOOK_DISTANCE)) {
      chosen.push(parts);
    }
  }
  return chosen.map(lookId);
})();
