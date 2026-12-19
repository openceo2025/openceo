import {
  LOBBY_FLOOR,
  type LobbyPiece,
  type LobbyRoomView,
  type LobbyView,
} from "@openceo/integration-company";

import { LINES, WORLD } from "../data/index.ts";
import { fill } from "./screens.ts";
import { TILE, VIEW, clamp, type OfficeMap, type Person } from "./world.ts";

/**
 * The lobby as the office draws it (CO-184, ADR 0179): a window for each
 * room of the company along the wall, the door of that room under it, and a
 * floor with the lobby's own furniture. Nobody stands in it for the owner:
 * windows, doors and furniture are touched, as in any room. Whoever the owner
 * named to the counter stands behind it (CO-188).
 *
 * Up to six rooms fit on the screen at once; more make the lobby longer, and
 * it scrolls as a long room does (ADR 0149). The floor is the same size
 * whatever is over it. Pure.
 */

/** The map the lobby is drawn as. */
export const LOBBY_MAP = "lobby";

/** Wall above the windows, where the menu button and the calls are. */
const TOP = 2;
/** The windows of one row take the whole wall; of more rows, half of it. */
const TALL = 11;
const SHORT = 5;

/** A room's window, in tiles, and its door in the wall under it. */
export interface LobbyWindow {
  readonly room: LobbyRoomView;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly door: { readonly x: number; readonly y: number };
}

/** A piece of the lobby's furniture where it stands now, in map tiles. */
export interface LobbyFurniture {
  readonly key: LobbyPiece;
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  /** Whether the owner moved it from where it was written. */
  readonly moved: boolean;
}

export interface LobbyScene {
  readonly map: OfficeMap;
  readonly windows: readonly LobbyWindow[];
  readonly furniture: readonly LobbyFurniture[];
  /** The map tile of the floor's corner, from which furniture is counted. */
  readonly floor: { readonly x: number; readonly y: number };
}

/** Where each piece is written to stand, and the tiles it is drawn with. */
const PIECES: Readonly<
  Record<LobbyPiece, { x: number; y: number; tiles: string }>
> = {
  counter: { x: 7, y: 1, tiles: "KKK" },
  decisions: { x: 2, y: 1, tiles: "KK" },
  usage: { x: 14, y: 1, tiles: "TT" },
};

/** The way out of the lobby, in the middle of the wall at the bottom. */
const EXIT_X = 9;

const inside = (
  box: { x: number; y: number; width: number; height: number },
  x: number,
  y: number,
): boolean =>
  x >= box.x && y >= box.y && x < box.x + box.width && y < box.y + box.height;

export function lobbyScene(
  lobby: LobbyView,
  counter: Person | null = null,
): LobbyScene {
  const count = lobby.rooms.length;
  // Four are two over two; otherwise up to three side by side.
  const columns = count === 4 ? 2 : Math.max(1, Math.min(3, count));
  const bands = Math.max(1, Math.ceil(count / columns));
  const height = bands === 1 ? TALL : SHORT;
  const width = LOBBY_FLOOR.columns / columns;
  const windows = lobby.rooms.map((room, index): LobbyWindow => {
    const x = 1 + (index % columns) * width;
    const y = TOP + Math.floor(index / columns) * (height + 1);
    return {
      room,
      x,
      y,
      width,
      height,
      door: { x: x + Math.floor((width - 1) / 2), y: y + height },
    };
  });

  const floor = { x: 1, y: TOP + bands * (height + 1) };
  const wall = "#".repeat(LOBBY_FLOOR.columns + 2);
  const rows = [
    ...Array.from({ length: floor.y }, () => wall),
    ...Array.from(
      { length: LOBBY_FLOOR.rows },
      () => `#${".".repeat(LOBBY_FLOOR.columns)}#`,
    ),
    wall,
  ].map((row) => row.split(""));
  const exit = { x: EXIT_X, y: rows.length - 1 };
  const put = (x: number, y: number, tile: string) => {
    rows[y]![x] = tile;
  };
  for (const { door } of windows) put(door.x, door.y, "O");
  put(exit.x, exit.y, "O");

  const furniture = (Object.keys(PIECES) as LobbyPiece[]).map(
    (key): LobbyFurniture => {
      const piece = PIECES[key];
      const kept = lobby.furniture[key];
      // A place it does not fit in is not where it stands.
      const at = kept && fitsFloor(key, kept) ? kept : null;
      const { x, y } = at ?? piece;
      return {
        key,
        label: LINES.lobby.pieces[key],
        x: floor.x + x,
        y: floor.y + y,
        width: piece.tiles.length,
        moved: at !== null,
      };
    },
  );
  for (const one of furniture) {
    [...PIECES[one.key].tiles].forEach((tile, dx) =>
      put(one.x + dx, one.y, tile),
    );
  }

  const behind = furniture.find((one) => one.key === "counter");
  const people: Person[] =
    counter && behind
      ? [
          {
            ...counter,
            x: behind.x + behind.width / 2,
            y: behind.y - 0.5,
            face: "down",
          },
        ]
      : [];

  const office = WORLD.maps.office;
  return {
    map: {
      id: LOBBY_MAP,
      name: lobby.name,
      rows: rows.map((row) => row.join("")),
      ground: office.ground,
      legend: office.legend,
      solid: new Set(office.solid),
      scrolls: false,
      outside: office.outside,
      warps: [],
      people,
      objects: [{ id: "lobby-door", ...exit, label: LINES.lobby.door }],
    },
    windows,
    furniture,
    floor,
  };
}

/**
 * The rows above a piece that are its own: somebody stands behind the
 * counter, whether or not anybody does now.
 */
const rowsAbove = (key: LobbyPiece): number => (key === "counter" ? 1 : 0);

/**
 * Whether a piece fits on the floor at a tile of it. The last row is kept
 * clear, so nothing ever stands in front of the way out.
 */
function fitsFloor(key: LobbyPiece, at: { x: number; y: number }): boolean {
  return (
    at.x >= 0 &&
    at.y >= rowsAbove(key) &&
    at.x + PIECES[key].tiles.length <= LOBBY_FLOOR.columns &&
    at.y < LOBBY_FLOOR.rows - 1
  );
}

/** What of the lobby is at a point, in map pixels. */
export type LobbyTouch =
  | { readonly kind: "room"; readonly room: LobbyRoomView }
  | { readonly kind: "furniture"; readonly piece: LobbyFurniture }
  | { readonly kind: "person"; readonly person: Person }
  | { readonly kind: "door" };

export function lobbyTouch(
  scene: LobbyScene,
  px: number,
  py: number,
): LobbyTouch | null {
  const x = Math.floor(px / TILE);
  const y = Math.floor(py / TILE);
  const at = scene.windows.find(
    (one) => inside(one, x, y) || (one.door.x === x && one.door.y === y),
  );
  if (at) return { kind: "room", room: at.room };
  const piece = scene.furniture.find((one) =>
    inside({ ...one, height: 1 }, x, y),
  );
  // Whoever is behind the counter, or the counter they are behind.
  const person = scene.map.people.find(
    (one) =>
      piece?.key === "counter" ||
      (Math.floor(one.x) === x && Math.floor(one.y) === y),
  );
  if (person) return { kind: "person", person };
  if (piece) return { kind: "furniture", piece };
  return scene.map.objects.some((one) => one.x === x && one.y === y)
    ? { kind: "door" }
    : null;
}

/**
 * Where on the lobby's floor a piece would stand at a map tile, or null where
 * it may not: off the floor, on another piece, or in front of the way out.
 */
export function lobbyPlace(
  scene: LobbyScene,
  piece: LobbyFurniture,
  x: number,
  y: number,
): { x: number; y: number } | null {
  const at = { x: x - scene.floor.x, y: y - scene.floor.y };
  if (!fitsFloor(piece.key, at)) return null;
  const blocked = scene.furniture.some(
    (one) =>
      one.key !== piece.key &&
      one.y - rowsAbove(one.key) <= y &&
      y - rowsAbove(piece.key) <= one.y &&
      x < one.x + one.width &&
      one.x < x + piece.width,
  );
  return blocked ? null : at;
}

/** The frame around a window's glass, in map pixels. */
const FRAME = 3;
/** About how much of a window its words cover at the foot, in map pixels. */
const WORDS = 28;

/** What of a room is seen through its window (CO-185). */
export interface PaneSize {
  /** Where the picture is in the lobby, in map pixels. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** How much of the room's height it shows, in the room's pixels. */
  readonly pixels: number;
  /** How much of that the window's words leave uncovered. */
  readonly clear: number;
}

/**
 * The picture in a window: the room from wall to wall, as much of its length
 * as the window has, and no more than the office shows at once.
 */
export function paneSize(one: LobbyWindow): PaneSize {
  const width = one.width * TILE - FRAME * 2;
  const glass = one.height * TILE - FRAME * 2;
  const scale = VIEW / width;
  const pixels = Math.min(VIEW, Math.round(glass * scale));
  return {
    x: one.x * TILE + FRAME,
    y: one.y * TILE + FRAME,
    width,
    height: pixels / scale,
    pixels,
    clear: Math.min(pixels, Math.round((glass - WORDS) * scale)),
  };
}

/**
 * How far down a room its window looks, in map pixels: where the most people
 * at work or calling are seen above the words, then the most people at all,
 * and of two such places the higher.
 */
export function paneTop(
  people: readonly { readonly y: number; readonly lively: boolean }[],
  rows: number,
  size: Pick<PaneSize, "pixels" | "clear">,
): number {
  const last = clamp(Math.ceil((rows * TILE - size.clear) / TILE), 0, rows);
  let best = { top: 0, score: -1 };
  for (let row = 0; row <= last; row += 1) {
    const top = row * TILE;
    let score = 0;
    for (const { y, lively } of people) {
      const feet = y * TILE;
      // Somebody's whole figure, and the picture over their head.
      if (feet - TILE * 1.5 < top || feet + TILE / 2 > top + size.clear)
        continue;
      score += lively ? 1000 : 1;
    }
    if (score > best.score) best = { top, score };
  }
  return best.top;
}

/** Whether something in a room waits for the owner. */
export const roomCalls = (room: LobbyRoomView): boolean =>
  room.waiting + room.decisions > 0;

/** A room's window in words: its name, its people, and what waits there. */
export function windowWords(room: LobbyRoomView): string {
  const waits = [
    ...(room.decisions > 0
      ? [fill(LINES.lobby.decisions, { n: room.decisions })]
      : []),
    ...(room.waiting > 0
      ? [fill(LINES.lobby.waiting, { n: room.waiting })]
      : []),
  ].join("・");
  return [
    room.name,
    fill(LINES.lobby.people, { people: room.people, working: room.working }),
    ...(waits ? [waits] : []),
  ].join("\n");
}
