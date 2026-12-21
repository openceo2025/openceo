import {
  TILE,
  VIEW,
  clamp,
  columnsOf,
  type Camera,
  type Facing,
  type OfficeMap,
  type Palette,
} from "./world.ts";

/**
 * Putting the office on a canvas.
 *
 * Every decision about what to show has been made before anything here runs:
 * this module is handed a map, a camera and a list of people, and paints them.
 * That split is what keeps a rule out of a file that needs a browser to run
 * (ADR 0036).
 *
 * The artwork is `public/office/tiles.png` and `characters.png`. Editing either
 * one in a pixel editor changes how the office looks with no code change;
 * `scripts/generate-office-assets.mjs` only produced the first version.
 *
 * If a sheet cannot be loaded — a missing file, a bad save out of an editor —
 * the office falls back to drawing the same furniture and people out of
 * rectangles, so a broken PNG leaves a legible office rather than a blank
 * screen. The headless tests run entirely through that path.
 */

/** The two sheets, once the browser has them. */
export interface Sheets {
  tiles: CanvasImageSource | null;
  characters: CanvasImageSource | null;
}

export const newSheets = (): Sheets => ({ tiles: null, characters: null });

/** First column of each facing in `characters.png`; each has two frames. */
const FACE_COLUMN: Readonly<Record<Facing, number>> = {
  down: 0,
  up: 2,
  left: 4,
  right: 6,
};

const ICON_INK = "#f2c14e";

/** Seven by seven, `#` drawn. One per kind of step. */
const ICONS: Readonly<Record<string, readonly string[]>> = {
  book: [
    ".......",
    ".##.##.",
    "#..#..#",
    "#..#..#",
    "#..#..#",
    ".##.##.",
    ".......",
  ],
  terminal: [
    "#######",
    "#.....#",
    "#.#...#",
    "#..#..#",
    "#.#.###",
    "#.....#",
    "#######",
  ],
  globe: [
    "..###..",
    ".#.#.#.",
    "#..#..#",
    "#######",
    "#..#..#",
    ".#.#.#.",
    "..###..",
  ],
  chat: [
    "#######",
    "#.....#",
    "#.###.#",
    "#.....#",
    "#######",
    ".##....",
    ".#.....",
  ],
  cloud: [
    ".......",
    "..##...",
    ".#..##.",
    "#.....#",
    "#.....#",
    ".#####.",
    ".......",
  ],
  toolbox: [
    "..###..",
    "..#.#..",
    "#######",
    "#..#..#",
    "#######",
    "#.....#",
    "#######",
  ],
  thinking: [
    ".......",
    ".......",
    ".......",
    "#..#..#",
    ".......",
    ".......",
    ".......",
  ],
  pen: [
    ".....##",
    "....##.",
    "...##..",
    "..##...",
    ".##....",
    "##.....",
    "#......",
  ],
  waiting: [
    "#######",
    ".#...#.",
    "..#.#..",
    "...#...",
    "..#.#..",
    ".#...#.",
    "#######",
  ],
  unknown: [
    "..###..",
    ".#...#.",
    ".....#.",
    "...##..",
    "...#...",
    ".......",
    "...#...",
  ],
};

export class Painter {
  readonly #ctx: CanvasRenderingContext2D;
  readonly #sheets: Sheets;

  constructor(ctx: CanvasRenderingContext2D, sheets: Sheets) {
    this.#ctx = ctx;
    this.#sheets = sheets;
    ctx.imageSmoothingEnabled = false;
  }

  px(x: number, y: number, w: number, h: number, colour: string): void {
    this.#ctx.fillStyle = colour;
    this.#ctx.fillRect(x, y, w, h);
  }

  /**
   * Draws one cell of `map` at screen position x,y.
   *
   * The ground column comes from the map, which is why the same routine paints
   * a dark office floor and a field of grass. Anything standing on the ground
   * is drawn over it rather than covering the whole cell, so a tree may leave
   * its corners clear and still look right.
   */
  tile(
    map: OfficeMap,
    char: string,
    x: number,
    y: number,
    col: number,
    row: number,
  ): void {
    const sheet = this.#sheets.tiles;
    if (sheet === null) {
      this.#tileShapes(map, char, x, y, col, row);
      return;
    }
    const ground = map.ground[(col + row) % 2 === 0 ? 1 : 0] ?? 0;
    this.#ctx.drawImage(sheet, ground * TILE, 0, TILE, TILE, x, y, TILE, TILE);
    const column = map.legend[char];
    if (column !== undefined) {
      this.#ctx.drawImage(
        sheet,
        column * TILE,
        0,
        TILE,
        TILE,
        x,
        y,
        TILE,
        TILE,
      );
    }
  }

  /**
   * A tile a dragged seat would take (ADR 0122): green where it may go, red
   * where it may not, with an edge that reads on any floor.
   */
  dropSpot(x: number, y: number, ok: boolean): void {
    const fill = ok ? "rgba(63,215,166,0.35)" : "rgba(232,72,72,0.35)";
    const edge = ok ? "#3fd7a6" : "#e84848";
    this.px(x, y, TILE, TILE, fill);
    this.px(x, y, TILE, 1, edge);
    this.px(x, y + TILE - 1, TILE, 1, edge);
    this.px(x, y, 1, TILE, edge);
    this.px(x + TILE - 1, y, 1, TILE, edge);
  }

  /** Draws whatever `paint` draws half seen through. */
  faint(paint: () => void): void {
    const was = this.#ctx.globalAlpha;
    this.#ctx.globalAlpha = 0.55;
    try {
      paint();
    } finally {
      this.#ctx.globalAlpha = was;
    }
  }

  /** Paint membership bands on the surface, keeping the PC and keyboard legible. */
  teamDesk(
    x: number,
    y: number,
    east: boolean,
    colours: readonly string[],
  ): void {
    if (colours.length === 0) return;
    colours.forEach((colour, index) => {
      const start = 1 + (index * 14) / colours.length;
      const end = 1 + ((index + 1) * 14) / colours.length;
      this.px(x + 1, y + start, 14, end - start, colour);
    });
    this.px(x + 1, y + 1, 14, 1, "rgba(255,255,255,0.25)");
    this.px(x + 1, y + 14, 14, 1, "rgba(0,0,0,0.3)");
    const back = east ? 10 : 3;
    this.px(x + back, y + 2, 3, 9, "#1b2b3a");
    this.px(x + (east ? back : back + 2), y + 3, 1, 7, "#3fd7a6");
    this.px(x + back + 1, y + 11, 1, 1, "#141d26");
    this.px(x + (east ? 3 : 9), y + 9, 4, 5, "#c9bda8");
    this.px(x + (east ? 4 : 10), y + 10, 2, 3, "#9c917f");
  }

  character(
    cx: number,
    cy: number,
    face: Facing,
    step: number,
    palette: Palette,
    row: number,
    lying = false,
  ): void {
    const sheet = this.#sheets.characters;
    if (sheet === null) {
      this.#characterShapes(cx, cy, face, step, palette);
      return;
    }
    const frame = step > 0 && Math.floor(step) % 2 === 1 ? 1 : 0;
    if (lying) {
      // Fallen: the same sprite, on its side on the floor.
      this.#ctx.save();
      this.#ctx.translate(Math.round(cx), Math.round(cy) - 3);
      this.#ctx.rotate(-Math.PI / 2);
      this.#ctx.drawImage(
        sheet,
        (FACE_COLUMN[face] + frame) * TILE,
        row * TILE,
        TILE,
        TILE,
        -8,
        -8,
        TILE,
        TILE,
      );
      this.#ctx.restore();
      return;
    }
    this.#ctx.drawImage(
      sheet,
      (FACE_COLUMN[face] + frame) * TILE,
      row * TILE,
      TILE,
      TILE,
      Math.round(cx) - 8,
      Math.round(cy) - 13,
      TILE,
      TILE,
    );
  }

  /**
   * Draws only the cells the camera can see, which is what makes a map larger
   * than the screen affordable to scroll.
   */
  room(map: OfficeMap, camera: Camera): void {
    this.#ctx.fillStyle = map.outside;
    this.#ctx.fillRect(0, 0, VIEW, VIEW);

    const lastCol = columnsOf(map) - 1;
    const lastRow = map.rows.length - 1;
    const firstCol = clamp(Math.floor(camera.x / TILE), 0, lastCol);
    const firstRow = clamp(Math.floor(camera.y / TILE), 0, lastRow);
    const finalCol = clamp(
      Math.floor((camera.x + VIEW - 1) / TILE),
      0,
      lastCol,
    );
    const finalRow = clamp(
      Math.floor((camera.y + VIEW - 1) / TILE),
      0,
      lastRow,
    );

    for (let row = firstRow; row <= finalRow; row += 1) {
      for (let col = firstCol; col <= finalCol; col += 1) {
        this.tile(
          map,
          map.rows[row]?.[col] ?? ".",
          col * TILE - camera.x,
          row * TILE - camera.y,
          col,
          row,
        );
      }
    }
  }

  /**
   * A room's window in the lobby's wall (ADR 0179): a lit frame, gold where
   * something in the room waits for the owner, around dark glass.
   */
  window(x: number, y: number, w: number, h: number, calls: boolean): void {
    this.px(x, y, w, h, "#15121e");
    this.px(x + 1, y + 1, w - 2, h - 2, calls ? ICON_INK : "#8fb0f0");
    this.px(x + 3, y + 3, w - 6, h - 6, "#12161f");
  }

  /** The badge over somebody who is waiting for an answer. */
  badge(cx: number, cy: number): void {
    const x = Math.round(cx) + 4;
    const y = Math.round(cy) - 22;
    this.px(x, y, 6, 8, "#f2c14e");
    this.px(x + 2, y + 1, 2, 4, "#3a2a10");
    this.px(x + 2, y + 6, 2, 1, "#3a2a10");
  }

  /**
   * The small picture over somebody's head for what they are doing (CO-008).
   * Seven pixels square in a dark frame, drawn from the patterns below, so
   * it reads as part of the pixel art rather than as text.
   */
  icon(kind: string, cx: number, cy: number): void {
    const pattern = ICONS[kind];
    if (!pattern) return;
    // Beside the head, under the name that hangs above it.
    const x = Math.round(cx) + 6;
    const y = Math.round(cy) - 15;
    this.px(x, y, 11, 11, "#0b0a10");
    this.px(x + 1, y + 1, 9, 9, "#e8e6f0");
    this.px(x + 2, y + 2, 7, 7, "#1d1a28");
    pattern.forEach((row, dy) => {
      for (let dx = 0; dx < row.length; dx += 1) {
        if (row[dx] === "#") this.px(x + 2 + dx, y + 2 + dy, 1, 1, ICON_INK);
      }
    });
  }

  /**
   * The no-artwork fallback.
   *
   * The office keeps its hand-drawn rectangles; the town is a colour key,
   * which is enough to tell a tree from a pond but is not the artwork. A new
   * map is legible here without adding anything: unlisted characters draw as
   * bare ground.
   */
  #tileShapes(
    map: OfficeMap,
    char: string,
    x: number,
    y: number,
    col: number,
    row: number,
  ): void {
    if (map.id === "town") {
      this.px(x, y, TILE, TILE, (col + row) % 2 === 0 ? "#4c7a3f" : "#477438");
      const shape = TOWN_SHAPES[char];
      if (shape) {
        const [base, accent, size] = shape;
        const inset = (TILE - size) / 2;
        this.px(x + 1, y + 1, TILE - 2, TILE - 2, base);
        this.px(x + inset, y + inset, size, size, accent);
      }
      return;
    }
    switch (char) {
      case "#":
        this.px(x, y, TILE, TILE, "#2a2438");
        this.px(x, y + 10, TILE, 6, "#1a1626");
        this.px(x, y, TILE, 2, "#3d3450");
        break;
      case "S":
        this.px(x, y, TILE, TILE, "#4a3826");
        this.px(x + 1, y + 2, 14, 5, "#2c2018");
        this.px(x + 1, y + 9, 14, 5, "#2c2018");
        this.px(x + 2, y + 3, 3, 3, "#c05a5a");
        this.px(x + 6, y + 3, 3, 3, "#5ac0a0");
        this.px(x + 10, y + 3, 3, 3, "#5a86c0");
        this.px(x + 3, y + 10, 3, 3, "#c0a45a");
        this.px(x + 8, y + 10, 3, 3, "#9a5ac0");
        break;
      case "D":
        this.px(x, y, TILE, TILE, "#7a5a3c");
        this.px(x, y, TILE, 3, "#96714d");
        this.px(x + 3, y + 4, 10, 7, "#1b2b3a");
        this.px(x + 4, y + 5, 8, 5, "#3fd7a6");
        break;
      case "T":
        this.px(x, y, TILE, TILE, "#33303f");
        this.px(x + 2, y + 2, 12, 10, "#12161c");
        this.px(x + 3, y + 3, 10, 2, "#4de0a0");
        this.px(x + 3, y + 6, 7, 2, "#2f8f68");
        this.px(x + 3, y + 9, 9, 1, "#2f8f68");
        break;
      case "B":
        this.px(x, y, TILE, TILE, "#4a4a55");
        this.px(x + 2, y + 2, 12, 12, "#31313c");
        this.px(x + 4, y + 4, 8, 3, "#20202a");
        this.px(x + 5, y + 9, 3, 3, "#e08a3a");
        this.px(x + 9, y + 9, 3, 3, "#3a8ae0");
        break;
      case "C":
        this.px(x, y, TILE, TILE, "#2f6a63");
        this.px(x + 1, y + 4, 14, 9, "#3d8b82");
        this.px(x + 2, y + 6, 5, 5, "#4fa89d");
        this.px(x + 9, y + 6, 5, 5, "#4fa89d");
        break;
      case "O":
        this.px(x, y, TILE, TILE, "#6b4a2a");
        this.px(x + 2, y + 1, 12, 14, "#8a6238");
        this.px(x + 10, y + 8, 2, 2, "#f2c14e");
        break;
      default:
        this.px(x, y, TILE, TILE, "#232838");
        this.px(x, y, TILE, 1, "#1c202e");
        this.px(x, y, 1, TILE, "#1c202e");
        if ((col + row) % 2 === 0) this.px(x + 4, y + 4, 8, 8, "#252b3c");
        break;
    }
  }

  #characterShapes(
    cx: number,
    cy: number,
    face: Facing,
    step: number,
    palette: Palette,
  ): void {
    const bob = step > 0 && Math.floor(step) % 2 === 0 ? 1 : 0;
    const x = Math.round(cx) - 4;
    const y = Math.round(cy) - 12 + bob;

    this.px(x - 1, y + 13, 10, 2, "rgba(0,0,0,0.35)");
    this.px(x + 1, y, 6, 5, palette.skin);
    this.px(x + 1, y - 1, 6, 3, palette.hair);
    if (face !== "up") {
      const eye = "#20202c";
      if (face === "left") this.px(x + 1, y + 2, 1, 1, eye);
      else if (face === "right") this.px(x + 6, y + 2, 1, 1, eye);
      else {
        this.px(x + 2, y + 2, 1, 1, eye);
        this.px(x + 5, y + 2, 1, 1, eye);
      }
    }
    this.px(x, y + 5, 8, 6, palette.shirt);
    this.px(x, y + 5, 8, 1, "rgba(255,255,255,0.18)");
    const swing = step > 0 ? (Math.floor(step) % 2 === 0 ? 1 : -1) : 0;
    this.px(x + 1 + swing, y + 11, 2, 3, "#2b2b3a");
    this.px(x + 5 - swing, y + 11, 2, 3, "#2b2b3a");
  }
}

const TOWN_SHAPES: Readonly<
  Record<string, readonly [string, string, number] | undefined>
> = {
  "-": ["#b09a6e", "#9c8659", 3],
  T: ["#2f5d34", "#5a3c22", 6],
  "~": ["#2f5d8a", "#5f95c4", 4],
  W: ["#c2ab84", "#9c8763", 12],
  w: ["#c2ab84", "#6f9bbd", 5],
  R: ["#a34b3c", "#8a3d31", 12],
  d: ["#8a6238", "#f2c14e", 10],
  O: ["#8a6238", "#f2c14e", 10],
  F: ["#a8875a", "#8a6a42", 6],
  S: ["#c8a86a", "#6b4a2a", 4],
  f: ["#4c7a3f", "#e8637a", 3],
};
