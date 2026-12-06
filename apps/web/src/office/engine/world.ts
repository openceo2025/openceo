import {
  MAX_EMPLOYEES,
  ROOM_ROWS,
  roomExtraOf,
} from "@openceo/integration-company";

import { CAST, LINES, WORLD } from "../data/index.ts";
import type { EyeStyle, HairStyle } from "../data/looks.ts";
import { catalogueEntry } from "./catalogue.ts";

/**
 * The world the office is drawn in: maps, who stands on them, and where the
 * doors go.
 *
 * Nothing here touches the DOM, a canvas, or a clock. It is the model the
 * renderer applies and the model a test can walk around in, which is what
 * keeps a rule about collision or a door out of a file that needs a browser
 * (INV-018, ADR 0036).
 */

export const TILE = 16;

/**
 * The square screen is 20 tiles across at 16px each.
 *
 * A map exactly this size is held whole, which is what the office is. A larger
 * map scrolls: the camera follows the player and stops at the edges, the way a
 * handheld role-playing game does it.
 */
export const VIEW_TILES = 20;
export const VIEW = VIEW_TILES * TILE;

export type Facing = "up" | "down" | "left" | "right";

export interface Palette {
  readonly skin: string;
  readonly hair: string;
  readonly shirt: string;
}

/** Somebody standing on a map, as the renderer and the dialogue see them. */
export interface Person {
  readonly id: string;
  readonly name: string;
  readonly role: string;
  readonly palette: Palette;
  /** Row in `characters.png`, which is the character's place in the cast. */
  readonly row: number;
  /** Lines for somebody who only talks. Null for an employee. */
  readonly lines: readonly string[] | null;
  /** Which line they said last. */
  said: number;
  /** The model this one works as, as a catalogue reference. */
  readonly persona: string | null;
  /** The agency that pays for them. Null for anybody who is not employed. */
  readonly agency: string | null;
  /** How hard this one is trying. A dial on a person, never a second person. */
  readonly effort: string | null;
  x: number;
  y: number;
  face: Facing;
}

export interface Warp {
  readonly x: number;
  readonly y: number;
  readonly to: string;
  readonly spawn: { readonly x: number; readonly y: number };
  readonly face: Facing;
  readonly label: string;
}

/** Something on a map you can walk up to and use: the PC, the frame. */
export interface MapObject {
  readonly id: string;
  /** The tile the thing is on. */
  readonly x: number;
  readonly y: number;
  readonly label: string;
}

export interface OfficeMap {
  readonly id: string;
  readonly name: string;
  readonly rows: readonly string[];
  /** The two `tiles.png` columns the ground alternates between. */
  readonly ground: readonly number[];
  readonly legend: Readonly<Record<string, number>>;
  readonly solid: ReadonlySet<string>;
  readonly scrolls: boolean;
  /** What is painted beyond the edge of the map. */
  readonly outside: string;
  readonly warps: readonly Warp[];
  readonly people: readonly Person[];
  readonly objects: readonly MapObject[];
}

export interface Camera {
  readonly x: number;
  readonly y: number;
}

export const clamp = (value: number, low: number, high: number): number =>
  Math.min(Math.max(value, low), high);

/** A character's row in `characters.png` is its position in the cast. */
export const rowOf = (id: string): number =>
  CAST.findIndex((character) => character.id === id);

const castById = new Map(CAST.map((character) => [character.id, character]));

/**
 * The runtime copy of somebody standing on a map.
 *
 * Identity comes from the cast, the spot from the world, and the lines from
 * the line file. Having somebody listed in `LINES.people` is what makes them a
 * person who only talks rather than an employee the event list drives.
 */
function place(placed: {
  id: string;
  x: number;
  y: number;
  face?: string;
  uses?: string;
}): Person {
  const character = castById.get(placed.id);
  if (!character) {
    throw new Error(
      `data/world.ts places a character who is not in the cast: ${placed.id}`,
    );
  }
  return {
    id: placed.id,
    name: character.name,
    role: character.role,
    palette: character.palette,
    row: rowOf(placed.id),
    lines: LINES.people[placed.id as keyof typeof LINES.people] ?? null,
    said: -1,
    persona: null,
    agency: null,
    effort: null,
    x: placed.x,
    y: placed.y,
    face: (placed.face ?? "down") as Facing,
  };
}

/**
 * One employment, as somebody standing in the office.
 *
 * The name comes from the model in the catalogue, because that is the persona
 * the player remembers. The face comes from the cast, so two employments of the
 * same model look alike; the agency is what tells them apart (ADR 0038).
 */
function employ(employment: {
  id: string;
  persona: string;
  agency: string;
  role: string;
  effort: string;
  face: string;
  x: number;
  y: number;
  facing?: string;
}): Person {
  const face = castById.get(employment.face);
  if (!face) {
    throw new Error(
      `an employment wears a face that is not in the cast: ${employment.face}`,
    );
  }
  const found = catalogueEntry(employment.persona);
  if (!found) {
    throw new Error(
      `an employment works as a model the catalogue does not have: ${employment.persona}`,
    );
  }
  return {
    id: employment.id,
    name: found.entry.name,
    role: employment.role,
    palette: face.palette,
    row: rowOf(employment.face),
    lines: null,
    said: -1,
    persona: employment.persona,
    agency: employment.agency,
    effort: employment.effort,
    x: employment.x,
    y: employment.y,
    face: (employment.facing ?? "down") as Facing,
  };
}

/** Somebody Mind Atlas has working, as the overlay reports them (ADR 0044). */
export interface ObservedStaff {
  readonly employmentId: string;
  readonly provider: string;
  /** `subscription`, `api`, or empty when Mind Atlas does not record it. */
  readonly authMode: string;
  readonly model: string;
  readonly effort: string;
}

/** The faces an observed person may wear. */
const OBSERVED_FACES = [
  "haru",
  "mina",
  "kou",
  "rio",
  "nagi",
  "saki",
  "gen",
  "mio",
  "touji",
] as const;

/**
 * The catalogue entry a Mind Atlas model is, or null.
 *
 * Mind Atlas names models the way their providers do (`gpt-5.6-sol`); the
 * catalogue spells them as identifiers (`gpt-5-6-sol`). Only the two providers
 * Mind Atlas runs are mapped, and a model the catalogue lacks stays unlisted
 * rather than being matched to whichever entry looks closest.
 */
export function personaFor(provider: string, model: string): string | null {
  const house =
    provider === "claude"
      ? "anthropic"
      : provider === "codex"
        ? "openai"
        : null;
  if (house === null || model === "") return null;
  const reference = `ai/${house}/${model.replace(/\./g, "-")}`;
  return catalogueEntry(reference) ? reference : null;
}

/**
 * The figure for somebody observed.
 *
 * The face follows the model, so the same model paid for two ways wears one
 * face in two seats (ADR 0038). The seat follows the order people were first
 * seen. Nothing here is taken from a written employment: an overlaid office
 * shows who Mind Atlas has working, not who the fixture company employs.
 */
export function observedPerson(
  employment: ObservedStaff,
  index: number,
): Person {
  const persona = personaFor(employment.provider, employment.model);
  const found = persona ? catalogueEntry(persona) : null;
  const faceId =
    OBSERVED_FACES[hashOf(employment.model) % OBSERVED_FACES.length] ?? "haru";
  const face = castById.get(faceId);
  if (!face) {
    throw new Error(`an observed face is not in the cast: ${faceId}`);
  }
  const seat = seatFor(index);
  const agencies: Readonly<Record<string, string>> = LINES.overlay.agencies;
  const paidBy = `${employment.provider}.${employment.authMode || "unrecorded"}`;
  return {
    id: employment.employmentId,
    // A run that recorded no model ran the provider's default, and which model
    // that was is not recorded either. Saying so beats naming it "default".
    name:
      employment.model === ""
        ? LINES.overlay.defaultModel.replace("{provider}", employment.provider)
        : found
          ? found.entry.name
          : LINES.overlay.unlisted.replace("{model}", employment.model),
    role:
      agencies[paidBy] ??
      (employment.authMode === ""
        ? LINES.overlay.agency.replace("{provider}", employment.provider)
        : LINES.overlay.agencyRecorded
            .replace("{provider}", employment.provider)
            .replace("{authMode}", employment.authMode)),
    palette: face.palette,
    row: rowOf(faceId),
    lines: null,
    said: -1,
    persona,
    // Not an agency the company holds. Mind Atlas records how a run was paid
    // for, not which contract, so the role says it in words instead.
    agency: null,
    effort: employment.effort === "" ? null : employment.effort,
    x: seat.x,
    y: seat.y,
    face: seat.facing,
  };
}

function seatFor(index: number): { x: number; y: number; facing: Facing } {
  const seat = WORLD.seats[index];
  if (seat) return { x: seat.x, y: seat.y, facing: seat.facing as Facing };
  const { xs, y } = WORLD.overflow;
  const x = xs[(index - WORLD.seats.length) % xs.length] ?? xs[0] ?? 2.5;
  return { x, y, facing: "down" };
}

function hashOf(text: string): number {
  let hash = 0x811c9dc5;
  for (let at = 0; at < text.length; at += 1) {
    hash ^= text.charCodeAt(at);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

/**
 * Builds every map from the data.
 *
 * Each map owns its own tile alphabet, so the same letter can be a terminal
 * indoors and a tree outdoors, and its own list of people. `solid` is one
 * string in the data file and a set in here: editing a map should mean editing
 * a line of text, not a list of quotes.
 */
export function buildMaps(): Record<string, OfficeMap> {
  const maps: Record<string, OfficeMap> = {};
  for (const [id, data] of Object.entries(WORLD.maps)) {
    maps[id] = {
      id,
      name: data.name,
      rows: data.rows,
      ground: data.ground,
      legend: data.legend,
      solid: new Set(data.solid),
      scrolls: Boolean(data.scrolls),
      outside: data.outside,
      warps: data.warps as readonly Warp[],
      // The office is staffed by the company; anywhere else is staffed by
      // whoever lives there.
      people:
        id === WORLD.start.map
          ? WORLD.company.employments.map(employ)
          : data.people.map(place),
      objects: data.objects,
    };
  }
  return maps;
}

/** The most people one room holds, each with a desk (ADR 0103). */
export const MAX_STAFF = MAX_EMPLOYEES;

/**
 * The owner's room with `extra` rooms added below it (ADR 0149): the first
 * room as written, twenty more rows of floor the same width for each one
 * added, and the bottom wall with its door under them all.
 */
export function officeRows(extra: number): readonly string[] {
  const rows = WORLD.maps.office.rows;
  const n = roomExtraOf(extra);
  if (n === 0) return rows;
  const width = rows[0]?.length ?? 0;
  const floor = `#${".".repeat(Math.max(0, width - 2))}#`;
  return [
    ...rows.slice(0, -1),
    ...Array.from({ length: ROOM_ROWS * n }, () => floor),
    rows[rows.length - 1] ?? "#".repeat(width),
  ];
}

/**
 * The owner's room as `extra` rooms make it (ADR 0149): its rows, and the
 * door and its warp moved down to the bottom wall.
 */
export function extendOffice(map: OfficeMap, extra: number): OfficeMap {
  const rows = officeRows(extra);
  const bottom = rows.length - 1;
  const written = WORLD.maps.office.rows.length - 1;
  return {
    ...map,
    rows,
    objects: map.objects.map((one) =>
      one.id === "door" ? { ...one, y: bottom } : one,
    ),
    warps: map.warps.map((one) =>
      one.y === written ? { ...one, y: bottom } : one,
    ),
  };
}

type Seat = { x: number; y: number; facing: Facing };

const seatsMade = new Map<number, readonly Seat[]>();

/**
 * A seat with its own desk for everybody the company may employ (ADR 0103).
 *
 * The written spots come first, as before. The rest are found on the floor,
 * row by row from the top, each from the middle out: a seat, the desk on
 * its side toward the middle of the room, and the tile above the seat free
 * for a busy person to step to. None is on a tile somebody stands on to use
 * furniture, where candidates wait, in front of a nap bed, on the way to
 * the door or along the top under the menu. A seat is only taken if, with
 * every desk so far, the door still reaches every seat, every piece's front
 * and the beds: nobody is ever walled in. The same room makes the same seats.
 *
 * Each room added below (ADR 0149) brings fifty more, found the same way in
 * its own rows, after the two at its top, with every seat before it kept
 * where it was: a longer room never moves anybody.
 */
export function roomSeats(extra = 0): readonly Seat[] {
  const n = roomExtraOf(extra);
  const made = seatsMade.get(n);
  if (made) return made;
  const before = n === 0 ? [] : roomSeats(n - 1);
  const seats = [...before, ...seatsIn(n, before)];
  seatsMade.set(n, seats);
  return seats;
}

/**
 * The seats of the `n`-th room added (the first room for 0), with `before`
 * already sat in.
 */
function seatsIn(n: number, before: readonly Seat[]): Seat[] {
  const office = WORLD.maps.office;
  const rows = officeRows(n);
  const solid = new Set(office.solid.split(""));
  const width = rows[0]?.length ?? 0;
  const tile = (x: number, y: number) => `${String(x)},${String(y)}`;
  const floor = (x: number, y: number) =>
    x >= 1 &&
    y >= 1 &&
    y < rows.length - 1 &&
    x < width - 1 &&
    !solid.has(rows[y]?.[x] ?? "#");
  const reserved = new Set<string>();
  const add = (at: { x: number; y: number }) =>
    reserved.add(tile(Math.floor(at.x), Math.floor(at.y)));
  const places = WORLD.room.places;
  // A place used at one's own desk has no front to keep free (CO-078).
  const fronts = [
    ...places.shelves,
    places.terminal,
    places.web,
    ...places.mcp.filter((one) => !("atDesk" in one && one.atDesk)),
    places.toolbox,
  ];
  fronts.forEach(add);
  WORLD.room.candidates.forEach(add);
  // The tile in front of each nap bed, where a sleeper lies.
  WORLD.room.beds.forEach((bed) => add({ x: bed.x + 1, y: bed.y }));
  for (const x of WORLD.room.overflow.xs) add({ x, y: WORLD.room.overflow.y });
  const door = office.warps[0];
  const entry = { x: door?.x ?? 9, y: rows.length - 2 };
  add(entry);
  add({ x: entry.x, y: entry.y - 1 });
  // The two rows under the menu button and the connection mark.
  for (let x = 0; x < width; x += 1) {
    add({ x, y: 1 });
    add({ x, y: 2 });
  }
  const middle = width / 2;
  const deskOf = (x: number) => x + (x + 0.5 < middle ? 1 : -1);
  const desks = new Set<string>();
  const used = new Set<string>();
  for (const one of before) {
    const x = Math.floor(one.x);
    const y = Math.floor(one.y);
    desks.add(tile(deskOf(x), y));
    for (const part of [tile(x, y), tile(deskOf(x), y), tile(x, y - 1)])
      used.add(part);
  }
  const seats: Seat[] = [];
  const reachable = (blocked: string): Set<string> => {
    const seen = new Set([tile(entry.x, entry.y)]);
    const queue = [entry];
    while (queue.length > 0) {
      const at = queue.pop()!;
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        const x = at.x + dx;
        const y = at.y + dy;
        const key = tile(x, y);
        if (seen.has(key) || !floor(x, y) || desks.has(key) || key === blocked)
          continue;
        seen.add(key);
        queue.push({ x, y });
      }
    }
    return seen;
  };
  const needed = (): string[] => [
    ...fronts.map((one) => tile(Math.floor(one.x), Math.floor(one.y))),
    ...WORLD.room.beds.map((bed) =>
      tile(Math.floor(bed.x) + 1, Math.floor(bed.y)),
    ),
    ...[...before, ...seats].flatMap((one) => [
      tile(Math.floor(one.x), Math.floor(one.y)),
      tile(Math.floor(one.x), Math.floor(one.y) - 1),
    ]),
  ];
  const take = (x: number, y: number, facing: Facing): boolean => {
    const deskX = deskOf(x);
    const parts = [tile(x, y), tile(deskX, y), tile(x, y - 1)];
    if (
      !floor(x, y) ||
      !floor(deskX, y) ||
      !floor(x, y - 1) ||
      parts.some((one) => reserved.has(one) || used.has(one))
    )
      return false;
    const desk = tile(deskX, y);
    const seen = reachable(desk);
    if (
      ![...needed(), tile(x, y), tile(x, y - 1)].every((one) => seen.has(one))
    )
      return false;
    desks.add(desk);
    parts.forEach((one) => used.add(one));
    seats.push({ x: x + 0.5, y: y + 0.5, facing });
    return true;
  };
  if (n === 0) {
    for (const spot of WORLD.room.spots) {
      if (!take(Math.floor(spot.x), Math.floor(spot.y), spot.facing as Facing))
        throw new Error(
          `a written spot has no room for its desk: ${String(spot.x)},${String(spot.y)}`,
        );
    }
  }
  const order: number[] = [];
  for (let x = Math.floor(middle) - 1; x >= 1; x -= 1) order.push(x);
  for (let x = Math.floor(middle); x < width - 1; x += 1) order.push(x);
  // The first room from under the menu; an added one after the two rows at
  // its top, the first of which was the wall with the door, in rows of desks
  // with two rows of floor between, so the names under everybody's feet
  // have room to be read.
  const first = n === 0 ? 3 : 1 + ROOM_ROWS * n;
  const step = n === 0 ? 1 : 3;
  for (
    let y = first;
    y < rows.length - 1 && seats.length < MAX_STAFF;
    y += step
  ) {
    for (const x of order) {
      if (seats.length >= MAX_STAFF) break;
      take(x, y, "down");
    }
  }
  return seats;
}

/** Where the person hired `index`-th stands in the owner's room. */
export function spotFor(
  index: number,
  extra = 0,
): {
  x: number;
  y: number;
  facing: Facing;
} {
  const seats = roomSeats(extra);
  const spot = seats[index];
  if (spot) return spot;
  const { xs, y } = WORLD.room.overflow;
  const x = xs[(index - seats.length) % xs.length] ?? xs[0] ?? 2.5;
  return { x, y, facing: "up" };
}

/** Someone the company employs, as the office draws them. */
export function companyPerson(
  employee: {
    readonly id: string;
    readonly name: string;
    readonly look: string;
    readonly toolLabel: string;
    readonly agencyLabel: string;
    readonly effort: string;
  },
  index: number,
  extra = 0,
): Person {
  const look = castById.get(employee.look) ?? castById.get("haru");
  if (!look) throw new Error("the cast has no look to draw an employee with");
  const spot = spotFor(index, extra);
  return {
    id: employee.id,
    name: employee.name,
    role: employee.toolLabel,
    palette: look.palette,
    row: rowOf(look.id),
    lines: null,
    said: -1,
    persona: null,
    agency: employee.agencyLabel,
    effort: employee.effort === "" ? null : employee.effort,
    x: spot.x,
    y: spot.y,
    face: spot.facing,
  };
}

/** Somebody waiting to be hired, just inside the door. */
export function candidatePerson(
  candidate: { readonly name: string; readonly look: string },
  index: number,
): Person {
  const look = castById.get(candidate.look) ?? castById.get("haru");
  if (!look) throw new Error("the cast has no look to draw a candidate with");
  const at = WORLD.room.candidates[index % WORLD.room.candidates.length];
  return {
    id: `candidate:${index}`,
    name: candidate.name,
    role: LINES.hire.role,
    palette: look.palette,
    row: rowOf(look.id),
    lines: null,
    said: -1,
    persona: null,
    agency: null,
    effort: null,
    x: at?.x ?? 9.5,
    y: at?.y ?? 16.5,
    face: (at?.facing ?? "up") as Facing,
  };
}

/**
 * The looks a new hire may arrive with: the stock of combined looks
 * (ADR 0072). The first hand-made looks stay drawable for those who have
 * them, but are not offered again.
 */
export const HIRE_LOOKS: readonly string[] = CAST.filter(
  (one) => one.style !== undefined,
).map((one) => one.id);

/** Hair and eyes for somebody's row, for their face (ADR 0071, ADR 0072). */
export function featuresOfRow(row: number): {
  style?: HairStyle;
  eyes?: EyeStyle;
} {
  const one = CAST[row];
  return {
    ...(one?.style ? { style: one.style } : {}),
    ...(one?.eyes ? { eyes: one.eyes } : {}),
  };
}

export const columnsOf = (map: OfficeMap): number => map.rows[0]?.length ?? 0;

export function solidAt(map: OfficeMap, px: number, py: number): boolean {
  const col = Math.floor(px / TILE);
  const row = Math.floor(py / TILE);
  if (col < 0 || row < 0 || col >= columnsOf(map) || row >= map.rows.length) {
    return true;
  }
  const cell = map.rows[row]?.[col];
  return cell === undefined || map.solid.has(cell);
}

/** What an activity is called, or its id when the data has no name. */
export const activityLabel = (activity: string): string =>
  LINES.activities[activity as keyof typeof LINES.activities]?.label ??
  activity;
