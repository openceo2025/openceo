import type { EyeStyle, HairStyle } from "../data/looks.ts";
import type { Palette } from "./world.ts";

/**
 * A face for the dialogue box, the way robot games show who is talking
 * (CO-025, ADR 0071).
 *
 * There are no portrait files: each face is drawn from the person's palette —
 * the same skin, hair and shirt as their figure in the room — in one of a few
 * hair styles, so the face and the figure are always the same person. The
 * grid is pure data; painting it is the only part that needs a canvas.
 */

export const PORTRAIT_SIZE = 32;

export type PortraitStyle = HairStyle;
/** Styles for the hand-made looks, which say none of their own. */
export const PORTRAIT_STYLES: readonly PortraitStyle[] = [
  "short",
  "long",
  "spiky",
  "bob",
];

/**
 * One cell of the face: `.` nothing, `o` outline, `h`/`H` hair and its
 * light, `s`/`S` skin and its shade, `w` the white of an eye, `e` an eye,
 * `l` a glint, `b` a cheek's blush, `m` the mouth, `c`/`C` shirt and its
 * shade, `g` the frame of glasses.
 */
export type Cell =
  | "."
  | "o"
  | "h"
  | "H"
  | "s"
  | "S"
  | "b"
  | "w"
  | "e"
  | "l"
  | "m"
  | "c"
  | "C"
  | "g";

/** The style for somebody, the same every time for the same look. */
export function styleFor(seed: number): PortraitStyle {
  const index =
    ((seed % PORTRAIT_STYLES.length) + PORTRAIT_STYLES.length) %
    PORTRAIT_STYLES.length;
  return PORTRAIT_STYLES[index] as PortraitStyle;
}

/** The face as rows of cells, `PORTRAIT_SIZE` square. */
export function portraitGrid(
  style: PortraitStyle,
  mouth: "closed" | "open",
  eyes: EyeStyle = "round",
): Cell[][] {
  const size = PORTRAIT_SIZE;
  const grid: Cell[][] = Array.from({ length: size }, () =>
    Array.from({ length: size }, () => "." as Cell),
  );
  const put = (x: number, y: number, cell: Cell) => {
    if (x >= 0 && y >= 0 && x < size && y < size) {
      (grid[y] as Cell[])[x] = cell;
    }
  };
  const at = (x: number, y: number): Cell =>
    x >= 0 && y >= 0 && x < size && y < size
      ? ((grid[y] as Cell[])[x] as Cell)
      : ".";
  const ellipse = (
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    cell: (x: number, y: number) => Cell | null,
  ) => {
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const dx = (x + 0.5 - cx) / rx;
        const dy = (y + 0.5 - cy) / ry;
        if (dx * dx + dy * dy <= 1) {
          const chosen = cell(x, y);
          if (chosen) put(x, y, chosen);
        }
      }
    }
  };

  // Long hair falls behind the shoulders, so it is drawn first.
  if (style === "long") {
    for (let y = 10; y < 27; y += 1) {
      for (let x = 6; x < 26; x += 1)
        put(x, y, x === 8 || x === 23 ? "H" : "h");
    }
  }
  // A ponytail shows past one side of the head.
  if (style === "ponytail") {
    for (let y = 7; y < 23; y += 1) {
      const width = y < 10 ? 2 : y < 18 ? 4 : 3;
      for (let x = 23; x < 23 + width; x += 1) put(x, y, x === 24 ? "H" : "h");
    }
  }

  // Shoulders and shirt, with a collar open at the neck.
  for (let y = 24; y < size; y += 1) {
    const spread = Math.min(12, 6 + (y - 24) * 2);
    for (let x = 16 - spread; x < 16 + spread; x += 1) {
      put(x, y, x >= 16 + spread - 3 ? "C" : "c");
    }
  }
  for (let y = 24; y < 28; y += 1) {
    const half = 28 - y;
    for (let x = 16 - half; x < 16 + half; x += 1) put(x, y, "s");
  }

  // Neck, in the head's shadow.
  for (let y = 20; y < 25; y += 1) {
    for (let x = 13; x < 19; x += 1) put(x, y, x >= 17 || y < 22 ? "S" : "s");
  }

  // Head and ears; the far side of the face is in shade.
  ellipse(16, 14, 8, 9, (x, y) => (x >= 21 && y >= 12 ? "S" : "s"));
  for (const x of [7, 24]) {
    for (let y = 13; y < 17; y += 1) put(x, y, x === 24 ? "S" : "s");
  }

  // Eyes: white, a tall dark eye, and a glint; sleepy ones half shut.
  for (const left of [10, 18]) {
    const top = eyes === "sleepy" ? 15 : 13;
    if (eyes === "sleepy") {
      for (let x = left; x < left + 4; x += 1) put(x, 14, "o");
    }
    for (let y = top; y < 17; y += 1) {
      put(left, y, "w");
      put(left + 1, y, "e");
      put(left + 2, y, "e");
      put(left + 3, y, "w");
    }
    if (eyes !== "sleepy") put(left + 1, 13, "l");
  }
  // Brows, in the hair's colour.
  for (const left of [10, 18]) {
    for (let x = left; x < left + 4; x += 1) put(x, 11, "h");
  }
  // Cheeks, nose and mouth.
  for (const x of [10, 11, 20, 21]) put(x, 18, "b");
  put(16, 18, "S");
  if (mouth === "open") {
    for (const [x, y] of [
      [15, 20],
      [16, 20],
      [15, 21],
      [16, 21],
    ] as const) {
      put(x, y, "m");
    }
  } else {
    for (let x = 15; x < 18; x += 1) put(x, 20, "m");
  }

  // Hair over the head.
  const crown = (x: number, y: number): Cell | null =>
    y <= 10 || (y <= 12 && (x <= 9 || x >= 22)) ? "h" : null;
  ellipse(16, 11, 9.5, 8, crown);
  // A light on the hair, as a short slant.
  const light = () => {
    for (const [x, y] of [
      [11, 7],
      [12, 6],
      [13, 5],
      [14, 5],
    ] as const) {
      if (at(x, y) === "h") put(x, y, "H");
    }
  };
  if (style === "buzz") {
    // Cropped close: no bangs, a hairline high on the forehead.
    for (let y = 9; y < size; y += 1) {
      for (let x = 9; x < 23; x += 1) {
        if (at(x, y) === "h" && y !== 11) put(x, y, "s");
      }
    }
    for (const x of [7, 8, 23, 24]) {
      for (let y = 9; y < 12; y += 1) put(x, y, "h");
    }
  } else if (style === "short" || style === "long" || style === "ponytail") {
    // Bangs, uneven.
    for (let x = 9; x < 23; x += 1) {
      const depth =
        [11, 12, 10, 12, 11, 10, 12, 11, 12, 10, 11, 12, 10, 11][x - 9] ?? 11;
      for (let y = 9; y <= depth; y += 1) {
        if (at(x, y) !== "w" && at(x, y) !== "e" && at(x, y) !== "l")
          put(x, y, "h");
      }
    }
    for (const x of [7, 8, 23, 24]) {
      for (let y = 9; y < (style === "long" ? 22 : 14); y += 1) put(x, y, "h");
    }
    if (style === "ponytail") put(23, 9, "H");
  } else if (style === "spiky") {
    for (const [tip, height] of [
      [8, 3],
      [11, 1],
      [15, 0],
      [19, 1],
      [23, 3],
    ] as const) {
      for (let y = height; y < 8; y += 1) {
        const half = Math.floor((y - height) / 2);
        for (let x = tip - half; x <= tip + half; x += 1) put(x, y, "h");
      }
    }
    for (let x = 9; x < 23; x += 1) {
      for (let y = 9; y <= (x % 3 === 0 ? 11 : 10); y += 1) put(x, y, "h");
    }
    for (const x of [7, 8, 23, 24]) {
      for (let y = 9; y < 13; y += 1) put(x, y, "h");
    }
  } else {
    // Bob: straight bangs and rounded sides to the jaw.
    for (let x = 8; x < 24; x += 1) {
      for (let y = 9; y <= 11; y += 1) put(x, y, "h");
    }
    for (const x of [6, 7, 8, 23, 24, 25]) {
      for (let y = 9; y < 21; y += 1) put(x, y, "h");
    }
    put(9, 20, "h");
    put(22, 20, "h");
  }

  light();

  // Glasses go over everything on the face.
  if (eyes === "glasses") {
    for (const left of [10, 18]) {
      for (let x = left - 1; x <= left + 4; x += 1) {
        put(x, 12, "g");
        put(x, 17, "g");
      }
      for (let y = 12; y <= 17; y += 1) {
        put(left - 1, y, "g");
        put(left + 4, y, "g");
      }
    }
    for (let x = 14; x < 18; x += 1) put(x, 14, "g");
  }

  // An outline around everything, the way sprites are drawn.
  const filled = grid.map((row) => row.map((cell) => cell !== "."));
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (filled[y]?.[x]) continue;
      const next = [
        [x - 1, y],
        [x + 1, y],
        [x, y - 1],
        [x, y + 1],
      ].some(([nx, ny]) => filled[ny as number]?.[nx as number] === true);
      // The bottom edge is cut by the frame, not outlined.
      if (next && y < size - 1) put(x, y, "o");
    }
  }
  return grid;
}

/** The colour of each cell for a palette. */
export function portraitColors(
  palette: Palette,
): Record<Exclude<Cell, ".">, string> {
  return {
    o: "#1a1420",
    h: palette.hair,
    H: shade(palette.hair, 1.35),
    s: palette.skin,
    S: shade(palette.skin, 0.82),
    b: mix(palette.skin, "#ff7a7a", 0.35),
    w: "#f4f1ea",
    g: "#2a2a36",
    e: "#24203a",
    l: "#ffffff",
    m: "#8a3440",
    c: palette.shirt,
    C: shade(palette.shirt, 0.75),
  };
}

/** A colour made lighter (factor above 1) or darker (below 1). */
export function shade(hex: string, factor: number): string {
  const value = /^#([0-9a-f]{6})$/iu.exec(hex)?.[1];
  if (!value) return hex;
  const channel = (at: number) =>
    Math.max(
      0,
      Math.min(255, Math.round(parseInt(value.slice(at, at + 2), 16) * factor)),
    );
  return `#${[0, 2, 4].map((at) => channel(at).toString(16).padStart(2, "0")).join("")}`;
}

/** Two colours mixed, `amount` of the second. */
export function mix(first: string, second: string, amount: number): string {
  const a = /^#([0-9a-f]{6})$/iu.exec(first)?.[1];
  const b = /^#([0-9a-f]{6})$/iu.exec(second)?.[1];
  if (!a || !b) return first;
  return `#${[0, 2, 4]
    .map((at) =>
      Math.round(
        parseInt(a.slice(at, at + 2), 16) * (1 - amount) +
          parseInt(b.slice(at, at + 2), 16) * amount,
      )
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

/** Paints a face onto a 2D context, one canvas pixel per cell. */
export function paintPortrait(
  context: {
    fillStyle: string | CanvasGradient | CanvasPattern;
    clearRect(x: number, y: number, w: number, h: number): void;
    fillRect(x: number, y: number, w: number, h: number): void;
  },
  palette: Palette,
  style: PortraitStyle,
  mouth: "closed" | "open",
  eyes: EyeStyle = "round",
): void {
  const colors = portraitColors(palette);
  context.clearRect(0, 0, PORTRAIT_SIZE, PORTRAIT_SIZE);
  for (const [y, row] of portraitGrid(style, mouth, eyes).entries()) {
    for (const [x, cell] of row.entries()) {
      if (cell === ".") continue;
      context.fillStyle = colors[cell];
      context.fillRect(x, y, 1, 1);
    }
  }
}
