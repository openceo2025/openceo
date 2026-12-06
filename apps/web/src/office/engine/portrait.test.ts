import assert from "node:assert/strict";
import test from "node:test";

import {
  PORTRAIT_SIZE,
  PORTRAIT_STYLES,
  paintPortrait,
  portraitColors,
  portraitGrid,
  styleFor,
} from "./portrait.ts";

const PALETTE = { skin: "#f1cdb0", hair: "#1f1f2b", shirt: "#e05f5f" };

test("a face is a square of cells, with eyes, a mouth, hair and an outline", () => {
  for (const style of PORTRAIT_STYLES) {
    const grid = portraitGrid(style, "closed");
    assert.equal(grid.length, PORTRAIT_SIZE);
    assert.ok(grid.every((row) => row.length === PORTRAIT_SIZE));
    const cells = new Set(grid.flat());
    for (const cell of ["e", "w", "m", "h", "s", "c", "o"] as const) {
      assert.ok(cells.has(cell), `${style} has ${cell}`);
    }
  }
});

test("the styles look different, and a talking mouth opens", () => {
  const drawn = PORTRAIT_STYLES.map((style) =>
    JSON.stringify(portraitGrid(style, "closed")),
  );
  assert.equal(new Set(drawn).size, PORTRAIT_STYLES.length);
  assert.notDeepEqual(
    portraitGrid("short", "open"),
    portraitGrid("short", "closed"),
  );
});

test("the same look always gets the same face", () => {
  assert.equal(styleFor(5), styleFor(5));
  assert.equal(styleFor(-1), PORTRAIT_STYLES.at(-1));
  assert.deepEqual(
    PORTRAIT_STYLES.map((_, index) => styleFor(index)),
    [...PORTRAIT_STYLES],
  );
});

test("the face is painted in the person's own colours", () => {
  const colors = portraitColors(PALETTE);
  assert.equal(colors.h, PALETTE.hair);
  assert.equal(colors.s, PALETTE.skin);
  assert.equal(colors.c, PALETTE.shirt);
  const painted = new Set<string>();
  let cleared = 0;
  const context = {
    fillStyle: "" as string | CanvasGradient | CanvasPattern,
    clearRect() {
      cleared += 1;
    },
    fillRect() {
      painted.add(String(context.fillStyle));
    },
  };
  paintPortrait(context, PALETTE, "bob", "closed");
  assert.equal(cleared, 1);
  assert.ok(painted.has(PALETTE.hair));
  assert.ok(painted.has(PALETTE.skin));
});

test("ponytails, cropped hair, sleepy eyes and glasses each change the face", () => {
  const plain = JSON.stringify(portraitGrid("short", "closed", "round"));
  for (const [style, eyes] of [
    ["ponytail", "round"],
    ["buzz", "round"],
    ["short", "sleepy"],
    ["short", "glasses"],
  ] as const) {
    assert.notEqual(
      JSON.stringify(portraitGrid(style, "closed", eyes)),
      plain,
      `${style} ${eyes}`,
    );
  }
  assert.ok(portraitGrid("short", "closed", "glasses").flat().includes("g"));
});
