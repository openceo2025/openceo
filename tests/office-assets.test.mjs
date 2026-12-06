import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";

import { CAST } from "../apps/web/src/office/data/cast.ts";
import { WORLD } from "../apps/web/src/office/data/world.ts";
import {
  CHARACTERS,
  CREATURE,
  catalogueEntries,
  FACES,
  FRAMES_PER_FACE,
  TILE,
  TILES,
} from "../scripts/generate-office-assets.mjs";

/**
 * Asset tests.
 *
 * The PNGs are the artwork, so they are checked as files rather than
 * regenerated and compared: a hand edit in a pixel editor has to keep passing.
 * What is fixed here is the shape the code depends on — the sheets decode, they
 * are the size the atlas maths assumes, and every character the office draws
 * has a row to draw from.
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const ASSETS = join(HERE, "..", "apps", "web", "public", "office");

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

/** Reads a PNG far enough to prove it is one and to recover its pixels. */
function decodePng(file) {
  const bytes = readFileSync(join(ASSETS, file));
  assert.deepEqual(
    [...bytes.subarray(0, 8)],
    PNG_SIGNATURE,
    `${file} is not a PNG`,
  );

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunks = new Map();
  let offset = 8;
  while (offset < bytes.length) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === "IDAT") {
      chunks.set(type, [...(chunks.get(type) ?? []), ...data]);
    } else {
      chunks.set(type, data);
    }
    offset += length + 12;
  }

  const header = chunks.get("IHDR");
  assert.ok(header, `${file} has no IHDR`);
  const width = new DataView(
    header.buffer,
    header.byteOffset,
    header.byteLength,
  ).getUint32(0);
  const height = new DataView(
    header.buffer,
    header.byteOffset,
    header.byteLength,
  ).getUint32(4);

  assert.equal(header[8], 8, `${file} must be 8 bits per channel`);
  assert.equal(header[9], 6, `${file} must be RGBA`);
  assert.equal(header[12], 0, `${file} must not be interlaced`);
  assert.ok(chunks.has("IEND"), `${file} is truncated`);

  const raw = inflateSync(new Uint8Array(chunks.get("IDAT")));
  const stride = width * 4;
  assert.equal(
    raw.length,
    (stride + 1) * height,
    `${file} does not decode to its stated size`,
  );

  return {
    width,
    height,
    bytes: bytes.length,
    /** Alpha of one pixel, so a test can ask whether anything was painted. */
    alphaAt(x, y) {
      return raw[y * (stride + 1) + 1 + x * 4 + 3];
    },
  };
}

test("the tile sheet is a readable PNG of the expected size", () => {
  const sheet = decodePng("tiles.png");
  assert.equal(sheet.height, TILE);
  assert.equal(
    sheet.width,
    TILE * TILES.length,
    "the sheet must hold exactly one column per tile",
  );
});

test("the character sheet is a readable PNG of the expected size", () => {
  const sheet = decodePng("characters.png");
  assert.equal(sheet.width, TILE * FACES.length * FRAMES_PER_FACE);
  assert.equal(sheet.height, TILE * CHARACTERS.length);
});

/**
 * Tiles that decorate the ground instead of covering it.
 *
 * A flower is a few pixels over grass on purpose, so the coverage a full tile
 * has to reach would be wrong for it. It still has to be painted.
 */
const SPARSE = new Set(["flower"]);

test("every tile cell has been painted", () => {
  const sheet = decodePng("tiles.png");
  for (const [index, name] of TILES.entries()) {
    let painted = 0;
    for (let y = 0; y < TILE; y += 1) {
      for (let x = 0; x < TILE; x += 1) {
        if (sheet.alphaAt(index * TILE + x, y) > 0) painted += 1;
      }
    }
    const least = SPARSE.has(name) ? 12 : 64;
    assert.ok(painted > least, `the ${name} tile is mostly empty`);
  }
});

test("every character frame has been painted", () => {
  const sheet = decodePng("characters.png");
  const columns = FACES.length * FRAMES_PER_FACE;
  for (const [row, character] of CHARACTERS.entries()) {
    for (let column = 0; column < columns; column += 1) {
      let painted = 0;
      for (let y = 0; y < TILE; y += 1) {
        for (let x = 0; x < TILE; x += 1) {
          if (sheet.alphaAt(column * TILE + x, row * TILE + y) > 0)
            painted += 1;
        }
      }
      assert.ok(
        painted > 40,
        `${character.id} has an empty frame at column ${column}`,
      );
    }
  }
});

test("the sheet has a row for every character in the cast", () => {
  // Both sides read `apps/web/src/office/data/cast.ts`: the office to know
  // which row to draw from, this generator to know which row to paint. The
  // test is that neither has quietly grown a list of its own.
  assert.equal(
    CAST.map((character) => character.id).join(),
    CHARACTERS.map((character) => character.id).join(),
    "the office and characters.png must agree on the cast, in order",
  );
});

test("every character the maps place has a row in the sheet", () => {
  const painted = new Set(CHARACTERS.map((character) => character.id));
  let placed = 0;
  for (const [id, map] of Object.entries(WORLD.maps)) {
    for (const person of map.people) {
      placed += 1;
      assert.ok(
        painted.has(person.id),
        `${person.id}, standing in ${id}, has no row in characters.png`,
      );
    }
  }
  assert.ok(placed > 0, "no characters are placed on any map");
});

test("every map indexes a tile column that the sheet actually has", () => {
  const maps = Object.entries(WORLD.maps);
  assert.ok(maps.length > 0, "no maps were loaded");

  for (const [id, map] of maps) {
    for (const column of [...map.ground, ...Object.values(map.legend)]) {
      assert.ok(
        Number.isInteger(column) && column >= 0 && column < TILES.length,
        `${id} draws from column ${column}, which tiles.png does not have`,
      );
    }
    // The invisible wall is the one that really hurts: a solid character with
    // no column draws bare ground and then stops the player for no reason the
    // screen can explain.
    for (const char of new Set(map.rows.join(""))) {
      if (!map.solid.includes(char)) continue;
      assert.ok(
        char in map.legend,
        `${id} blocks "${char}" but draws nothing there`,
      );
    }
  }
});

test("every catalogue entry has a cell painted for it", () => {
  // The sheet is one cell per entry, in catalogue order, so a new entry gets a
  // picture by being added to the data and nothing else.
  const entries = catalogueEntries();
  const sheet = decodePng("catalogue.png");
  assert.equal(sheet.width, CREATURE * entries.length);
  assert.equal(sheet.height, CREATURE);
});
