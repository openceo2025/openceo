import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

import { CAST } from "../apps/web/src/office/data/cast.ts";
import { CATALOGUE } from "../apps/web/src/office/data/catalogue.ts";

/**
 * Bootstraps the office sprite sheets.
 *
 * This wrote the PNGs once. After that the PNGs are the artwork: opening
 * `assets/tiles.png` in a pixel editor and saving it is the supported way to
 * change how the office looks, and this script would overwrite that, so it
 * refuses to run over existing files without `--force`.
 *
 * It encodes PNG by hand rather than pulling in an image library, because the
 * repository installs no dependency it does not need and a 250-line encoder is
 * cheaper to audit than a transitive tree.
 */

const HERE = dirname(fileURLToPath(import.meta.url));
/** The sheets are served from the web application's public folder. */
const ASSETS = join(HERE, "..", "apps", "web", "public", "office");
const TILE = 16;

// --------------------------------------------------------------- PNG encoding

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) === 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c;
  }
  return table;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function u32(value) {
  return [
    (value >>> 24) & 255,
    (value >>> 16) & 255,
    (value >>> 8) & 255,
    value & 255,
  ];
}

function ascii(text) {
  return [...text].map((character) => character.charCodeAt(0));
}

function chunk(type, data) {
  const body = [...ascii(type), ...data];
  return [...u32(data.length), ...body, ...u32(crc32(body))];
}

function encodePng(surface) {
  const stride = surface.width * 4;
  // One filter byte per scanline. Filter 0 means "store the row as it is",
  // which keeps the encoder honest at the cost of a slightly larger file.
  const raw = new Uint8Array((stride + 1) * surface.height);
  for (let y = 0; y < surface.height; y += 1) {
    raw[y * (stride + 1)] = 0;
    raw.set(
      surface.pixels.subarray(y * stride, (y + 1) * stride),
      y * (stride + 1) + 1,
    );
  }

  const header = [
    ...u32(surface.width),
    ...u32(surface.height),
    8, // bit depth
    6, // colour type: RGBA
    0, // compression
    0, // filter
    0, // interlace
  ];

  const bytes = [
    137,
    80,
    78,
    71,
    13,
    10,
    26,
    10,
    ...chunk("IHDR", header),
    ...chunk("IDAT", [...deflateSync(raw, { level: 9 })]),
    ...chunk("IEND", []),
  ];
  return new Uint8Array(bytes);
}

// ------------------------------------------------------------------- painting

function surface(width, height) {
  return { width, height, pixels: new Uint8Array(width * height * 4) };
}

function rgba(hex, alpha = 255) {
  const value = hex.replace("#", "");
  return [
    parseInt(value.slice(0, 2), 16),
    parseInt(value.slice(2, 4), 16),
    parseInt(value.slice(4, 6), 16),
    alpha,
  ];
}

function plot(target, x, y, colour) {
  if (x < 0 || y < 0 || x >= target.width || y >= target.height) return;
  const index = (y * target.width + x) * 4;
  target.pixels[index] = colour[0];
  target.pixels[index + 1] = colour[1];
  target.pixels[index + 2] = colour[2];
  target.pixels[index + 3] = colour[3];
}

function rect(target, x, y, width, height, colour) {
  for (let dy = 0; dy < height; dy += 1) {
    for (let dx = 0; dx < width; dx += 1) plot(target, x + dx, y + dy, colour);
  }
}

function alphaAt(target, x, y) {
  if (x < 0 || y < 0 || x >= target.width || y >= target.height) return 0;
  return target.pixels[(y * target.width + x) * 4 + 3];
}

/** Draws a dark edge around the opaque pixels, so a sprite reads on any floor. */
function outlined(source, colour) {
  const result = surface(source.width, source.height);
  result.pixels.set(source.pixels);
  for (let y = 0; y < source.height; y += 1) {
    for (let x = 0; x < source.width; x += 1) {
      if (alphaAt(source, x, y) !== 0) continue;
      const touching =
        alphaAt(source, x - 1, y) ||
        alphaAt(source, x + 1, y) ||
        alphaAt(source, x, y - 1) ||
        alphaAt(source, x, y + 1);
      if (touching) plot(result, x, y, colour);
    }
  }
  return result;
}

function blit(target, source, ox, oy) {
  for (let y = 0; y < source.height; y += 1) {
    for (let x = 0; x < source.width; x += 1) {
      const index = (y * source.width + x) * 4;
      if (source.pixels[index + 3] === 0) continue;
      plot(target, ox + x, oy + y, [
        source.pixels[index],
        source.pixels[index + 1],
        source.pixels[index + 2],
        source.pixels[index + 3],
      ]);
    }
  }
}

// ---------------------------------------------------------------- tile sheet

/**
 * Tile order in `tiles.png`, left to right.
 *
 * `index.html` maps map characters onto these positions, so inserting a tile in
 * the middle renames every tile after it. Append instead.
 */
export const TILES = [
  // Indoors.
  "floor",
  "floor-alt",
  "wall",
  "shelf",
  "desk",
  "terminal",
  "build",
  "couch",
  "door",
  // Outdoors. Appended, because `index.html` addresses tiles by column.
  "grass",
  "grass-alt",
  "path",
  "tree",
  "water",
  "house-wall",
  "house-window",
  "roof",
  "house-door",
  "fence",
  "sign",
  "flower",
  // The owner's room. Appended for the same reason as the town.
  "frame",
  "table",
  // Where an employee goes for each kind of tool (CO-004, ADR 0051).
  "router",
  "board",
  "cloud",
  "toolbox",
  // Where a plan employee naps while their plan window is used up (ADR 0076).
  "bed",
  // An employee's own desk, turned sideways (ADR 0080): the screen faces
  // the seat on its west side, or on its east side.
  "desk-seat-west",
  "desk-seat-east",
];

/** Tiles that are ground rather than something standing on it. */
const GROUND = new Set(["floor", "floor-alt", "grass", "grass-alt", "path"]);

const EDGE = rgba("#15121e");

function paintTile(name) {
  const cell = surface(TILE, TILE);

  if (name === "floor" || name === "floor-alt") {
    rect(cell, 0, 0, TILE, TILE, rgba("#232838"));
    rect(cell, 0, 0, TILE, 1, rgba("#1c202e"));
    rect(cell, 0, 0, 1, TILE, rgba("#1c202e"));
    if (name === "floor-alt") {
      rect(cell, 4, 4, 8, 8, rgba("#252b3c"));
      plot(cell, 4, 4, rgba("#2b3247"));
      plot(cell, 11, 11, rgba("#1f2432"));
    }
    return cell;
  }

  if (name === "wall") {
    rect(cell, 0, 0, TILE, TILE, rgba("#2a2438"));
    rect(cell, 0, 0, TILE, 3, rgba("#3d3450"));
    rect(cell, 0, 3, TILE, 1, rgba("#241f31"));
    rect(cell, 0, 11, TILE, 5, rgba("#1a1626"));
    // A seam, so a long wall does not look like one flat bar.
    rect(cell, 8, 4, 1, 7, rgba("#241f31"));
    rect(cell, 0, 10, TILE, 1, rgba("#241f31"));
    return cell;
  }

  if (name === "shelf") {
    rect(cell, 0, 0, TILE, TILE, rgba("#4a3826"));
    rect(cell, 0, 0, TILE, 1, rgba("#634c33"));
    rect(cell, 1, 2, 14, 5, rgba("#2c2018"));
    rect(cell, 1, 9, 14, 5, rgba("#2c2018"));
    const books = ["#c05a5a", "#5ac0a0", "#5a86c0", "#c0a45a", "#9a5ac0"];
    books.forEach((colour, index) => {
      rect(cell, 2 + index * 3, 3, 2, 4, rgba(colour));
      plot(cell, 2 + index * 3, 3, rgba("#f0e6d8", 90));
    });
    books.forEach((colour, index) => {
      rect(cell, 3 + index * 2, 10, 2, 4, rgba(books[(index + 2) % 5]));
      void colour;
    });
    rect(cell, 0, 14, TILE, 2, rgba("#33261a"));
    return cell;
  }

  if (name === "desk") {
    rect(cell, 0, 2, TILE, TILE - 2, rgba("#7a5a3c"));
    rect(cell, 0, 2, TILE, 2, rgba("#96714d"));
    rect(cell, 0, 14, TILE, 2, rgba("#5d452d"));
    // Monitor
    rect(cell, 3, 3, 10, 8, rgba("#1b2b3a"));
    rect(cell, 4, 4, 8, 5, rgba("#3fd7a6"));
    rect(cell, 5, 5, 5, 1, rgba("#0f2a22", 140));
    rect(cell, 5, 7, 3, 1, rgba("#0f2a22", 140));
    rect(cell, 7, 11, 2, 1, rgba("#141d26"));
    // Keyboard
    rect(cell, 4, 12, 8, 2, rgba("#c9bda8"));
    rect(cell, 5, 13, 6, 1, rgba("#9c917f"));
    return cell;
  }

  if (name === "desk-seat-west" || name === "desk-seat-east") {
    const west = name === "desk-seat-west";
    // The desk top, seen from above.
    rect(cell, 1, 1, 14, 14, rgba("#7a5a3c"));
    rect(cell, 1, 1, 14, 2, rgba("#96714d"));
    rect(cell, 1, 13, 14, 2, rgba("#5d452d"));
    // The monitor from the side: its back toward the far edge, its screen
    // toward the seat, glowing a little onto the desk.
    const back = west ? 10 : 3;
    rect(cell, back, 2, 3, 9, rgba("#1b2b3a"));
    rect(cell, west ? back : back + 2, 3, 1, 7, rgba("#3fd7a6"));
    rect(cell, west ? back - 2 : back + 3, 4, 2, 5, rgba("#3fd7a6", 50));
    rect(cell, back + 1, 11, 1, 1, rgba("#141d26"));
    // The keyboard on the seat's side.
    rect(cell, west ? 3 : 9, 9, 4, 5, rgba("#c9bda8"));
    rect(cell, west ? 4 : 10, 10, 2, 3, rgba("#9c917f"));
    return cell;
  }

  if (name === "terminal") {
    rect(cell, 0, 0, TILE, TILE, rgba("#33303f"));
    rect(cell, 1, 1, 14, 12, rgba("#24222d"));
    rect(cell, 2, 2, 12, 10, rgba("#12161c"));
    rect(cell, 3, 3, 9, 1, rgba("#4de0a0"));
    rect(cell, 3, 5, 6, 1, rgba("#2f8f68"));
    rect(cell, 3, 7, 8, 1, rgba("#2f8f68"));
    rect(cell, 3, 9, 4, 1, rgba("#4de0a0"));
    rect(cell, 5, 13, 6, 2, rgba("#45414f"));
    rect(cell, 3, 15, 10, 1, rgba("#2a2733"));
    return cell;
  }

  if (name === "build") {
    rect(cell, 0, 0, TILE, TILE, rgba("#4a4a55"));
    rect(cell, 0, 0, TILE, 1, rgba("#5f5f6c"));
    rect(cell, 2, 2, 12, 12, rgba("#31313c"));
    rect(cell, 4, 4, 8, 3, rgba("#20202a"));
    rect(cell, 4, 4, 8, 1, rgba("#171720"));
    rect(cell, 4, 9, 3, 3, rgba("#e08a3a"));
    rect(cell, 9, 9, 3, 3, rgba("#3a8ae0"));
    plot(cell, 4, 9, rgba("#ffd9a8"));
    plot(cell, 9, 9, rgba("#a8d4ff"));
    rect(cell, 2, 14, 12, 2, rgba("#26262f"));
    return cell;
  }

  if (name === "couch") {
    // Filled edge to edge on purpose: a couch is laid out two tiles wide and
    // two deep, and a transparent margin would cut it into separate benches.
    rect(cell, 0, 0, TILE, TILE, rgba("#2f6a63"));
    rect(cell, 0, 1, TILE, 12, rgba("#3d8b82"));
    rect(cell, 1, 2, 6, 9, rgba("#4fa89d"));
    rect(cell, 9, 2, 6, 9, rgba("#4fa89d"));
    rect(cell, 1, 2, 6, 1, rgba("#63bdb2"));
    rect(cell, 9, 2, 6, 1, rgba("#63bdb2"));
    rect(cell, 0, 13, TILE, 3, rgba("#265853"));
    rect(cell, 0, 15, TILE, 1, rgba("#1e4642"));
    return cell;
  }

  if (name === "door") {
    rect(cell, 0, 0, TILE, TILE, rgba("#6b4a2a"));
    rect(cell, 2, 1, 12, 15, rgba("#8a6238"));
    rect(cell, 4, 3, 8, 5, rgba("#6f4e2c"));
    rect(cell, 4, 10, 8, 4, rgba("#6f4e2c"));
    rect(cell, 11, 8, 2, 2, rgba("#f2c14e"));
    rect(cell, 2, 1, 12, 1, rgba("#a37847"));
    return cell;
  }

  // ------------------------------------------------------------- outdoors
  //
  // The town is the same 16px grid in a brighter key: a handheld-era palette,
  // flat colour with one highlight and one shade, and no tile that needs a
  // neighbour to look right.

  if (name === "grass" || name === "grass-alt") {
    // Flat, with tufts. A line across the whole cell would join up with its
    // neighbours and stripe the entire field.
    rect(cell, 0, 0, TILE, TILE, rgba("#4c7a3f"));
    if (name === "grass-alt") {
      rect(cell, 3, 3, 1, 3, rgba("#5f9350"));
      rect(cell, 4, 4, 1, 2, rgba("#5f9350"));
      rect(cell, 10, 10, 1, 3, rgba("#5f9350"));
      rect(cell, 11, 11, 1, 2, rgba("#5f9350"));
      rect(cell, 12, 4, 2, 1, rgba("#446f38"));
      rect(cell, 5, 13, 2, 1, rgba("#446f38"));
    } else {
      rect(cell, 6, 6, 1, 2, rgba("#5f9350"));
      rect(cell, 7, 7, 1, 1, rgba("#5f9350"));
      rect(cell, 2, 11, 2, 1, rgba("#446f38"));
      plot(cell, 13, 2, rgba("#446f38"));
    }
    return cell;
  }

  if (name === "path") {
    rect(cell, 0, 0, TILE, TILE, rgba("#b09a6e"));
    rect(cell, 0, 0, TILE, 1, rgba("#c2ac80"));
    rect(cell, 0, 15, TILE, 1, rgba("#9c8659"));
    for (const [x, y] of [
      [3, 4],
      [10, 2],
      [6, 9],
      [13, 11],
      [2, 12],
      [8, 6],
    ]) {
      plot(cell, x, y, rgba("#9c8659"));
      plot(cell, x + 1, y, rgba("#c2ac80"));
    }
    return cell;
  }

  if (name === "tree") {
    // Corners stay clear so the grass under it shows through.
    rect(cell, 3, 0, 10, 10, rgba("#2f5d34"));
    rect(cell, 1, 2, 14, 6, rgba("#2f5d34"));
    rect(cell, 4, 1, 8, 3, rgba("#3f7a44"));
    rect(cell, 2, 4, 3, 2, rgba("#3f7a44"));
    rect(cell, 5, 7, 6, 2, rgba("#25492a"));
    plot(cell, 12, 5, rgba("#25492a"));
    rect(cell, 7, 10, 2, 5, rgba("#5a3c22"));
    rect(cell, 7, 10, 1, 5, rgba("#6d4a2c"));
    rect(cell, 5, 14, 6, 1, rgba("#3d6634"));
    return cell;
  }

  if (name === "water") {
    rect(cell, 0, 0, TILE, TILE, rgba("#2f5d8a"));
    rect(cell, 0, 0, TILE, 1, rgba("#26507a"));
    rect(cell, 2, 3, 5, 1, rgba("#5f95c4"));
    rect(cell, 3, 4, 3, 1, rgba("#4a7fb0"));
    rect(cell, 9, 8, 5, 1, rgba("#5f95c4"));
    rect(cell, 10, 9, 3, 1, rgba("#4a7fb0"));
    rect(cell, 4, 12, 4, 1, rgba("#4a7fb0"));
    return cell;
  }

  if (name === "house-wall" || name === "house-window") {
    rect(cell, 0, 0, TILE, TILE, rgba("#c2ab84"));
    rect(cell, 0, 0, TILE, 1, rgba("#d6c096"));
    rect(cell, 0, 14, TILE, 2, rgba("#9c8763"));
    if (name === "house-window") {
      rect(cell, 3, 3, 10, 8, rgba("#3f5f7d"));
      rect(cell, 4, 4, 8, 6, rgba("#6f9bbd"));
      rect(cell, 4, 4, 8, 2, rgba("#8fb8d4"));
      rect(cell, 7, 3, 1, 8, rgba("#2f4a63"));
      rect(cell, 3, 6, 10, 1, rgba("#2f4a63"));
    } else {
      rect(cell, 2, 5, 12, 1, rgba("#b09a75"));
      rect(cell, 2, 10, 12, 1, rgba("#b09a75"));
    }
    return cell;
  }

  if (name === "roof") {
    rect(cell, 0, 0, TILE, TILE, rgba("#a34b3c"));
    rect(cell, 0, 0, TILE, 2, rgba("#bd5a49"));
    for (const y of [4, 8, 12]) {
      rect(cell, 0, y, TILE, 1, rgba("#8a3d31"));
      // Staggered notches, so a wide roof reads as shingles and not stripes.
      rect(cell, y === 8 ? 4 : 10, y + 1, 2, 3, rgba("#964437"));
    }
    return cell;
  }

  if (name === "house-door") {
    rect(cell, 1, 0, 14, 15, rgba("#6b4a2a"));
    rect(cell, 2, 1, 12, 13, rgba("#8a6238"));
    rect(cell, 4, 3, 8, 4, rgba("#6f4e2c"));
    rect(cell, 4, 9, 8, 4, rgba("#6f4e2c"));
    rect(cell, 11, 7, 2, 2, rgba("#f2c14e"));
    rect(cell, 0, 15, TILE, 1, rgba("#9c8763"));
    return cell;
  }

  if (name === "fence") {
    rect(cell, 0, 5, TILE, 2, rgba("#a8875a"));
    rect(cell, 0, 10, TILE, 2, rgba("#a8875a"));
    rect(cell, 0, 6, TILE, 1, rgba("#8a6a42"));
    rect(cell, 0, 11, TILE, 1, rgba("#8a6a42"));
    rect(cell, 3, 2, 2, 12, rgba("#8a6a42"));
    rect(cell, 11, 2, 2, 12, rgba("#8a6a42"));
    rect(cell, 3, 2, 1, 12, rgba("#a8875a"));
    rect(cell, 11, 2, 1, 12, rgba("#a8875a"));
    return cell;
  }

  if (name === "sign") {
    rect(cell, 7, 9, 2, 6, rgba("#6b4a2a"));
    rect(cell, 1, 2, 14, 8, rgba("#c8a86a"));
    rect(cell, 1, 2, 14, 1, rgba("#dbbd85"));
    rect(cell, 1, 9, 14, 1, rgba("#a3854c"));
    rect(cell, 3, 4, 10, 1, rgba("#6b4a2a"));
    rect(cell, 3, 6, 7, 1, rgba("#6b4a2a"));
    return cell;
  }

  if (name === "flower") {
    // Drawn over grass, so most of the cell stays clear.
    rect(cell, 4, 8, 1, 4, rgba("#3d6634"));
    rect(cell, 3, 6, 3, 2, rgba("#e8637a"));
    plot(cell, 4, 6, rgba("#f7d16b"));
    rect(cell, 10, 10, 1, 4, rgba("#3d6634"));
    rect(cell, 9, 8, 3, 2, rgba("#e8e0f0"));
    plot(cell, 10, 8, rgba("#f7d16b"));
    return cell;
  }

  // ------------------------------------------------------------- the room

  if (name === "frame") {
    // The wall, with a picture frame hung on it and nothing in the frame yet.
    // The company's philosophy goes in later; until then the mat stays blank.
    rect(cell, 0, 0, TILE, TILE, rgba("#2a2438"));
    rect(cell, 0, 0, TILE, 3, rgba("#3d3450"));
    rect(cell, 0, 3, TILE, 1, rgba("#241f31"));
    rect(cell, 0, 11, TILE, 5, rgba("#1a1626"));
    rect(cell, 0, 10, TILE, 1, rgba("#241f31"));
    rect(cell, 2, 2, 12, 10, rgba("#a07a3c"));
    rect(cell, 2, 2, 12, 1, rgba("#c9a15a"));
    rect(cell, 2, 11, 12, 1, rgba("#6e5228"));
    rect(cell, 4, 4, 8, 6, rgba("#e9e4d6"));
    rect(cell, 4, 4, 8, 1, rgba("#d6d0c0"));
    plot(cell, 8, 1, rgba("#6e5228"));
    return cell;
  }

  if (name === "table") {
    // The desk without a monitor: the other half of the owner's desk.
    rect(cell, 0, 2, TILE, TILE - 2, rgba("#7a5a3c"));
    rect(cell, 0, 2, TILE, 2, rgba("#96714d"));
    rect(cell, 0, 14, TILE, 2, rgba("#5d452d"));
    rect(cell, 3, 7, 6, 4, rgba("#e9e4d6"));
    rect(cell, 4, 8, 4, 1, rgba("#9c917f"));
    rect(cell, 11, 6, 2, 5, rgba("#3a6ea8"));
    plot(cell, 11, 6, rgba("#7fa8d4"));
    return cell;
  }

  // ----------------------------------------------- places for each tool

  if (name === "router") {
    // A small desk with a globe and a router: where the web is reached.
    rect(cell, 0, 6, TILE, TILE - 6, rgba("#5d4a6e"));
    rect(cell, 0, 6, TILE, 1, rgba("#7a6690"));
    rect(cell, 0, 14, TILE, 2, rgba("#433553"));
    rect(cell, 3, 1, 7, 7, rgba("#2f6fb0"));
    rect(cell, 4, 2, 2, 2, rgba("#5fbf6a"));
    rect(cell, 7, 4, 2, 3, rgba("#5fbf6a"));
    rect(cell, 3, 1, 7, 1, rgba("#4f8fd0"));
    rect(cell, 6, 8, 1, 2, rgba("#2a2438"));
    rect(cell, 9, 10, 6, 3, rgba("#1d1b24"));
    plot(cell, 10, 11, rgba("#4de0a0"));
    plot(cell, 12, 11, rgba("#4de0a0"));
    plot(cell, 14, 11, rgba("#e0b64d"));
    rect(cell, 13, 5, 1, 5, rgba("#9a96a8"));
    return cell;
  }

  if (name === "board") {
    // A message board with notes on it: where a chat service is read.
    rect(cell, 0, 0, TILE, TILE, rgba("#6e5228"));
    rect(cell, 1, 1, 14, 12, rgba("#b88a52"));
    rect(cell, 2, 2, 5, 4, rgba("#e9e4d6"));
    rect(cell, 8, 3, 6, 3, rgba("#9ad0f0"));
    rect(cell, 3, 8, 6, 3, rgba("#f0d27a"));
    rect(cell, 10, 8, 4, 4, rgba("#e9a0b8"));
    plot(cell, 4, 2, rgba("#c05a5a"));
    plot(cell, 11, 3, rgba("#c05a5a"));
    plot(cell, 5, 8, rgba("#c05a5a"));
    rect(cell, 3, 13, 10, 3, rgba("#4a3826"));
    return cell;
  }

  if (name === "cloud") {
    // A cabinet with a cloud on its door: where shared storage is reached.
    rect(cell, 1, 0, 14, TILE, rgba("#4a5a6e"));
    rect(cell, 1, 0, 14, 1, rgba("#66788e"));
    rect(cell, 2, 2, 12, 9, rgba("#334152"));
    rect(cell, 4, 6, 8, 3, rgba("#e9eef5"));
    rect(cell, 5, 5, 3, 2, rgba("#e9eef5"));
    rect(cell, 8, 4, 3, 3, rgba("#e9eef5"));
    rect(cell, 2, 12, 12, 2, rgba("#2a3442"));
    rect(cell, 7, 12, 2, 1, rgba("#9aa8b8"));
    rect(cell, 1, 15, 14, 1, rgba("#222b36"));
    return cell;
  }

  if (name === "bed") {
    // A cot seen from above: a wooden frame, a pillow at the head, a sheet
    // and a blanket folded over the foot. Whoever sleeps is drawn over it.
    rect(cell, 1, 2, 14, 13, rgba("#6b4a2a"));
    rect(cell, 2, 3, 12, 11, rgba("#e8e6f0"));
    rect(cell, 2, 3, 4, 11, rgba("#f4f2fa"));
    rect(cell, 3, 5, 3, 7, rgba("#d8d4e6"));
    rect(cell, 9, 3, 5, 11, rgba("#5a6fb0"));
    rect(cell, 9, 3, 1, 11, rgba("#7b8fd0"));
    rect(cell, 1, 14, 14, 1, rgba("#4a321c"));
    return cell;
  }

  if (name === "toolbox") {
    // A bench with a toolbox on it: where any tool without a place goes.
    rect(cell, 0, 8, TILE, TILE - 8, rgba("#7a5a3c"));
    rect(cell, 0, 8, TILE, 1, rgba("#96714d"));
    rect(cell, 0, 14, TILE, 2, rgba("#5d452d"));
    rect(cell, 2, 3, 12, 6, rgba("#c04a3a"));
    rect(cell, 2, 3, 12, 1, rgba("#e06a5a"));
    rect(cell, 6, 1, 4, 1, rgba("#2a2438"));
    rect(cell, 5, 1, 1, 3, rgba("#2a2438"));
    rect(cell, 10, 1, 1, 3, rgba("#2a2438"));
    rect(cell, 7, 5, 2, 2, rgba("#e0b64d"));
    rect(cell, 3, 11, 5, 1, rgba("#9a96a8"));
    rect(cell, 10, 10, 1, 3, rgba("#9a96a8"));
    return cell;
  }

  throw new Error(`unknown tile: ${name}`);
}

function buildTileSheet() {
  const sheet = surface(TILE * TILES.length, TILE);
  TILES.forEach((name, index) => {
    const cell = paintTile(name);
    const framed = GROUND.has(name) ? cell : outlined(cell, EDGE);
    blit(sheet, framed, index * TILE, 0);
  });
  return sheet;
}

// ----------------------------------------------------------- character sheet

/**
 * Row order in `characters.png`.
 *
 * Read from `apps/web/src/office/data/cast.ts`, which is the list the page reads: entry 0
 * is painted into row 0 and drawn from row 0. There is no second copy of this
 * list to keep in step.
 */
export const CHARACTERS = CAST.map((character) => ({
  id: character.id,
  ...character.palette,
  style: character.style,
  eyes: character.eyes,
}));

/** Frame order within a row: two frames per facing. */
export const FACES = ["down", "up", "left", "right"];
export const FRAMES_PER_FACE = 2;

const TROUSERS = rgba("#2b2b3a");
const SHOE = rgba("#171722");

function paintPerson(palette, face, frame) {
  const body = surface(TILE, TILE);
  const skin = rgba(palette.skin);
  const hair = rgba(palette.hair);
  const shirt = rgba(palette.shirt);
  const shirtShade = rgba(palette.shirt);
  shirtShade[3] = 255;
  const stepping = frame === 1;

  // Head
  rect(body, 5, 2, 6, 5, skin);
  rect(body, 5, 1, 6, 2, hair);
  if (face === "up") {
    // The back of the head: hair all the way down to the neck.
    rect(body, 5, 1, 6, 4, hair);
  } else if (face === "left") {
    rect(body, 5, 1, 4, 3, hair);
    plot(body, 6, 4, rgba("#20202c"));
  } else if (face === "right") {
    rect(body, 7, 1, 4, 3, hair);
    plot(body, 9, 4, rgba("#20202c"));
  } else {
    plot(body, 6, 4, rgba("#20202c"));
    plot(body, 9, 4, rgba("#20202c"));
    plot(body, 7, 5, rgba("#d09a86"));
    plot(body, 8, 5, rgba("#d09a86"));
  }

  // The combined looks' hair and eyes (ADR 0072), over the plain head above.
  paintHairAndEyes(body, palette, face, hair, skin);

  // Torso
  rect(body, 4, 7, 8, 5, shirt);
  rect(body, 4, 7, 8, 1, rgba("#ffffff", 40));
  rect(body, 4, 11, 8, 1, rgba("#000000", 45));

  // Arms swing opposite to the legs, which is what makes a two-frame walk read.
  const leftArm = stepping ? 8 : 7;
  const rightArm = stepping ? 7 : 8;
  rect(body, 3, leftArm, 1, 4, skin);
  rect(body, 12, rightArm, 1, 4, skin);

  // Legs
  if (stepping) {
    rect(body, 5, 12, 2, 2, TROUSERS);
    rect(body, 5, 14, 2, 1, SHOE);
    rect(body, 9, 12, 2, 1, TROUSERS);
    rect(body, 9, 13, 2, 1, SHOE);
  } else {
    rect(body, 5, 12, 2, 2, TROUSERS);
    rect(body, 9, 12, 2, 2, TROUSERS);
    rect(body, 5, 14, 2, 1, SHOE);
    rect(body, 9, 14, 2, 1, SHOE);
  }

  const cell = surface(TILE, TILE);
  // The shadow is painted before the outline pass so it does not get an edge of
  // its own, which would make every sprite look like it is standing in a hole.
  rect(cell, 4, 15, 8, 1, rgba("#000000", 90));
  blit(cell, outlined(body, EDGE), 0, 0);
  return cell;
}

/**
 * Hair style and glasses on a 16x16 figure, so the room and the face in the
 * dialogue box agree. The hand-made looks have neither and are untouched.
 */
function paintHairAndEyes(body, palette, face, hair, skin) {
  const frame = rgba("#5a6a8a");
  const eye = rgba("#20202c");
  switch (palette.style) {
    case "long":
      if (face === "up") rect(body, 5, 1, 6, 6, hair);
      else {
        rect(body, 4, 2, 1, 5, hair);
        rect(body, 11, 2, 1, 5, hair);
      }
      break;
    case "bob":
      if (face === "up") rect(body, 5, 1, 6, 5, hair);
      else {
        rect(body, 4, 2, 1, 3, hair);
        rect(body, 11, 2, 1, 3, hair);
      }
      break;
    case "ponytail":
      if (face === "up") rect(body, 7, 5, 2, 3, hair);
      else if (face === "left") rect(body, 11, 2, 1, 4, hair);
      else if (face === "right") rect(body, 4, 2, 1, 4, hair);
      else rect(body, 11, 3, 1, 3, hair);
      break;
    case "spiky":
      for (const x of [5, 7, 9, 10]) plot(body, x, 0, hair);
      break;
    case "buzz":
      if (face !== "up") rect(body, 5, 2, 6, 1, skin);
      break;
    default:
      break;
  }
  if (palette.eyes === "glasses" && face !== "up") {
    if (face === "left") {
      rect(body, 5, 4, 3, 1, frame);
      plot(body, 6, 4, eye);
    } else if (face === "right") {
      rect(body, 8, 4, 3, 1, frame);
      plot(body, 9, 4, eye);
    } else {
      rect(body, 5, 4, 6, 1, frame);
      plot(body, 6, 4, eye);
      plot(body, 9, 4, eye);
    }
  }
}

function buildCharacterSheet() {
  const columns = FACES.length * FRAMES_PER_FACE;
  const sheet = surface(TILE * columns, TILE * CHARACTERS.length);
  CHARACTERS.forEach((palette, row) => {
    FACES.forEach((face, faceIndex) => {
      for (let frame = 0; frame < FRAMES_PER_FACE; frame += 1) {
        const column = faceIndex * FRAMES_PER_FACE + frame;
        blit(
          sheet,
          paintPerson(palette, face, frame),
          column * TILE,
          row * TILE,
        );
      }
    });
  });
  return sheet;
}

// ---------------------------------------------------------- catalogue sheet

/**
 * The 図鑑 creatures.
 *
 * One 32x32 cell per catalogue entry, in the order `data/catalogue.js` lists
 * them, so the page finds a sprite by counting entries rather than by keeping
 * a second list. Each entry describes itself — `form`, two colours, how many
 * eyes, and a mark — and this paints that description. Adding a model means
 * writing four fields, not drawing a sprite by hand; drawing one by hand
 * afterwards is still fine, because the PNG is the artwork.
 */
export const CREATURE = 32;

/** Every entry in the catalogue, flattened in the order the page walks it. */
export function catalogueEntries(catalogue = CATALOGUE) {
  return catalogue.categories.flatMap((category) =>
    category.providers.flatMap((provider) =>
      provider.entries.map((entry) => ({
        ref: `${category.id}/${provider.id}/${entry.id}`,
        entry,
      })),
    ),
  );
}

/** A filled shape, given as a per-row [start, width] table. */
function band(cell, rows, top, colour) {
  rows.forEach(([start, width], index) => {
    if (width > 0) rect(cell, start, top + index, width, 1, colour);
  });
}

/** The outline of each form, as half-widths from the middle out. */
const FORMS = {
  orb: [6, 9, 11, 12, 13, 13, 14, 14, 14, 14, 14, 13, 13, 12, 11, 9, 6],
  drop: [2, 4, 6, 8, 9, 10, 11, 12, 13, 13, 14, 14, 13, 12, 10, 8, 5],
  prism: [2, 4, 6, 8, 10, 12, 14, 14, 13, 12, 11, 10, 8, 6, 4, 3, 2],
  cube: [13, 14, 14, 14, 14, 14, 14, 14, 14, 14, 14, 14, 14, 14, 14, 14, 13],
  star: [3, 5, 12, 14, 13, 11, 10, 14, 14, 14, 10, 11, 13, 14, 12, 5, 3],
  ring: [7, 10, 12, 13, 14, 14, 14, 14, 14, 14, 14, 13, 12, 10, 8, 6, 4],
  tower: [6, 7, 8, 9, 10, 10, 11, 11, 12, 12, 13, 13, 14, 14, 14, 14, 14],
  disk: [4, 7, 10, 12, 13, 14, 14, 13, 12, 12, 13, 14, 14, 13, 11, 8, 5],
  beast: [4, 6, 12, 13, 13, 12, 13, 14, 14, 14, 14, 13, 12, 10, 12, 12, 6],
};

/**
 * Blends two colours into a solid one.
 *
 * This painter writes pixels rather than compositing them, so a highlight has
 * to be a colour and not a translucent white: alpha here would come out as a
 * pale sheet of glass over the sprite instead of a lit edge.
 */
function mix(hex, towards, amount) {
  const from = rgba(hex);
  const to = rgba(towards);
  return [
    Math.round(from[0] + (to[0] - from[0]) * amount),
    Math.round(from[1] + (to[1] - from[1]) * amount),
    Math.round(from[2] + (to[2] - from[2]) * amount),
    255,
  ];
}

function paintCreature(sprite) {
  const cell = surface(CREATURE, CREATURE);
  const shape = FORMS[sprite.form] ?? FORMS.orb;
  const main = rgba(sprite.colors[0]);
  const accent = rgba(sprite.colors[1] ?? sprite.colors[0]);
  const lit = mix(sprite.colors[0], "#ffffff", 0.3);
  const shade = mix(sprite.colors[0], "#000000", 0.32);
  const middle = CREATURE / 2;
  const top = 6;

  // Body, mirrored about the middle so every form is symmetrical.
  band(
    cell,
    shape.map((half) => [middle - half, half * 2]),
    top,
    main,
  );
  // Lit from the upper left, shaded underneath. Two flat tones is all it takes
  // to stop a 32px blob from reading as a sticker.
  band(
    cell,
    shape.slice(0, 5).map((half) => [middle - half, Math.max(0, half)]),
    top,
    lit,
  );
  band(
    cell,
    shape.slice(-3).map((half) => [middle - half, half * 2]),
    top + shape.length - 3,
    shade,
  );

  if (sprite.form === "ring") {
    // A hole rather than a highlight: the ring is the shape's whole point.
    for (let y = top + 5; y < top + 12; y += 1) {
      const cut = y === top + 5 || y === top + 11 ? 4 : 6;
      rect(cell, middle - cut, y, cut * 2, 1, [0, 0, 0, 0]);
    }
  }

  const marks = {
    dot: () => rect(cell, middle - 1, top + 13, 3, 3, accent),
    ring: () => {
      rect(cell, middle - 4, top + 12, 8, 1, accent);
      rect(cell, middle - 4, top + 15, 8, 1, accent);
      rect(cell, middle - 4, top + 13, 1, 2, accent);
      rect(cell, middle + 3, top + 13, 1, 2, accent);
    },
    cross: () => {
      rect(cell, middle - 1, top + 11, 2, 8, accent);
      rect(cell, middle - 4, top + 14, 8, 2, accent);
    },
    wave: () => {
      rect(cell, middle - 6, top + 13, 4, 1, accent);
      rect(cell, middle - 2, top + 14, 4, 1, accent);
      rect(cell, middle + 2, top + 13, 4, 1, accent);
      rect(cell, middle - 6, top + 16, 4, 1, accent);
      rect(cell, middle - 2, top + 17, 4, 1, accent);
      rect(cell, middle + 2, top + 16, 4, 1, accent);
    },
    spark: () => {
      rect(cell, middle - 1, top + 10, 2, 9, accent);
      rect(cell, middle - 5, top + 14, 10, 1, accent);
      rect(cell, middle - 3, top + 12, 1, 1, accent);
      rect(cell, middle + 2, top + 12, 1, 1, accent);
      rect(cell, middle - 3, top + 17, 1, 1, accent);
      rect(cell, middle + 2, top + 17, 1, 1, accent);
    },
  };
  (marks[sprite.mark] ?? marks.dot)();

  // Eyes last, so nothing paints over them. One eye sits in the middle; more
  // spread out from it.
  const eyes = Math.max(1, Math.min(3, sprite.eyes ?? 2));
  const spacing = eyes === 3 ? 6 : 5;
  const eyeRow = top + 5;
  for (let index = 0; index < eyes; index += 1) {
    const offset = (index - (eyes - 1) / 2) * spacing;
    const x = Math.round(middle + offset) - 1;
    rect(cell, x, eyeRow, 3, 4, rgba("#f4f2ff"));
    rect(cell, x + 1, eyeRow + 1, 1, 2, rgba("#1b1826"));
  }

  return outlined(cell, EDGE);
}

function buildCatalogueSheet() {
  const entries = catalogueEntries();
  const sheet = surface(CREATURE * entries.length, CREATURE);
  entries.forEach(({ ref, entry }, index) => {
    if (!entry.sprite) {
      throw new Error(`${ref} has no sprite in data/catalogue.js`);
    }
    blit(sheet, paintCreature(entry.sprite), index * CREATURE, 0);
  });
  return sheet;
}

// ------------------------------------------------------------------ main

export const SHEETS = {
  "tiles.png": buildTileSheet,
  "characters.png": buildCharacterSheet,
  "catalogue.png": buildCatalogueSheet,
};

function main(argv) {
  const force = argv.includes("--force");
  if (!existsSync(ASSETS)) mkdirSync(ASSETS, { recursive: true });

  for (const [name, build] of Object.entries(SHEETS)) {
    const file = join(ASSETS, name);
    if (existsSync(file) && !force) {
      process.stdout.write(
        `${name} already exists; refusing to overwrite artwork. Pass --force to replace it.\n`,
      );
      continue;
    }
    const sheet = build();
    writeFileSync(file, encodePng(sheet));
    process.stdout.write(`${name} ${sheet.width}x${sheet.height}\n`);
  }
}

if (process.argv[1] && process.argv[1].endsWith("generate-office-assets.mjs")) {
  main(process.argv.slice(2));
}

export {
  encodePng,
  buildTileSheet,
  buildCharacterSheet,
  buildCatalogueSheet,
  TILE,
};
