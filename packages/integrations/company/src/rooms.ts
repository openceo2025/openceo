import { roomExtraOf } from "./limits.ts";
import type { Organization } from "./organization.ts";

/**
 * The rooms inside one company (CO-171, ADR 0179).
 *
 * A room is a part of the company: it has its own people, seats, teams and
 * secretary, while the plans, the owner's decisions and the projects stay
 * the company's. `rooms.json` in the company's folder lists them. A company
 * without that file has the one room it always had, the default room, and
 * reads and behaves as before.
 *
 * What the default room already kept elsewhere stays there and only there:
 * its secretary in `organization.json`, its length in `settings.json`, its
 * seats in `layout.json`. So taking `rooms.json` away gives back the company
 * as it is, not as it was when the file was first written.
 *
 * A room here is never an employee's own folder, which the store has called
 * their room since ADR 0049. Pure.
 */

/** The room everybody is in unless a mark says otherwise. */
export const DEFAULT_ROOM = "main";

/** What the default room is called until the owner names it. */
export const DEFAULT_ROOM_NAME = "オフィス";

/** What the lobby is called until the owner names it. */
export const DEFAULT_LOBBY_NAME = "ロビー";

/**
 * What the lobby is called where a room's id is asked for: which room to
 * show, whose furniture moved. No room can have it, since an id has no
 * underscore.
 */
export const LOBBY = "_lobby";

/** What stands in the lobby and can be moved, by key. */
export const LOBBY_PIECES = ["counter", "decisions", "usage"] as const;
export type LobbyPiece = (typeof LOBBY_PIECES)[number];

/**
 * The lobby's floor, in tiles inside its walls. It is the same however many
 * rooms have a window over it, and furniture is placed from its corner, so a
 * room made or removed moves nothing on it.
 */
export const LOBBY_FLOOR = { columns: 18, rows: 5 } as const;

/** More than this is a file gone wrong, not a company. */
export const MAX_ROOMS = 12;

export const ROOM_NAME_LIMIT = 20;

const ROOM_ID = /^[a-z0-9][a-z0-9-]{0,39}$/u;

export function isRoomId(value: unknown): value is string {
  return typeof value === "string" && ROOM_ID.test(value);
}

/** One room as the company uses it. */
export interface Room {
  readonly id: string;
  readonly name: string;
  /** Who takes the owner's requests first there, or null (ADR 0066). */
  readonly secretary: string | null;
  /** Rooms' worth added below the first (ADR 0149). */
  readonly extra: number;
  /** The Mind Atlas space it works in, by title. */
  readonly space?: string;
}

/** The lobby holds nothing but these (ADR 0179): it is a view of the rooms. */
export interface Lobby {
  readonly name: string;
  /** Who stands at its counter, or null while nobody does. */
  readonly secretary: string | null;
  readonly furniture: Readonly<
    Record<string, { readonly x: number; readonly y: number }>
  >;
}

export interface Rooms {
  /** In the owner's order. The default room is always one of them. */
  readonly rooms: readonly Room[];
  readonly lobby: Lobby;
}

/** One room as `rooms.json` keeps it: the default room has only its name. */
export interface SavedRoom {
  readonly id: string;
  readonly name: string;
  readonly secretary?: string;
  readonly extra?: number;
  readonly space?: string;
}

export interface SavedRooms {
  readonly version: 1;
  readonly rooms: readonly SavedRoom[];
  readonly lobby?: Partial<Lobby>;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** A room's name as it can be used, or null. */
export function roomName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.replace(/\s+/gu, " ").trim();
  return name && [...name].length <= ROOM_NAME_LIMIT ? name : null;
}

/**
 * `rooms.json` read back, or why it cannot be. Strict on purpose: a file
 * half understood could put somebody in the wrong room, so anything wrong
 * makes the whole file unread, and the company is then its one room.
 */
export function savedRoomsFrom(value: unknown): SavedRooms | string {
  if (!isObject(value) || value["version"] !== 1) return "not version 1";
  const list = value["rooms"];
  if (!Array.isArray(list)) return "rooms is not a list";
  if (list.length > MAX_ROOMS) return "too many rooms";
  const rooms: SavedRoom[] = [];
  for (const one of list as unknown[]) {
    if (!isObject(one)) return "a room is not an object";
    const { id, secretary, extra, space, kind } = one;
    if (!isRoomId(id)) return "a room has no usable id";
    if (rooms.some((room) => room.id === id)) return `two rooms are ${id}`;
    // Other kinds of room come later (ADR 0179, the detached one). Until
    // they are known here, they are not to be taken for an ordinary room.
    if (kind !== undefined && kind !== "room") return `${id}: unknown kind`;
    const name = roomName(one["name"]);
    if (!name) return `${id}: no usable name`;
    if (rooms.some((room) => room.name === name)) {
      return `two rooms are called ${name}`;
    }
    if (secretary !== undefined && typeof secretary !== "string")
      return `${id}: secretary is not an employee id`;
    if (extra !== undefined && roomExtraOf(extra) !== extra)
      return `${id}: extra is not a room's length`;
    if (space !== undefined && typeof space !== "string")
      return `${id}: space is not a title`;
    rooms.push({
      id,
      name,
      ...(secretary ? { secretary } : {}),
      ...(extra ? { extra: roomExtraOf(extra) } : {}),
      ...(space ? { space } : {}),
    });
  }
  if (!rooms.some((room) => room.id === DEFAULT_ROOM))
    return "the default room is missing";
  const lobby = lobbyFrom(value["lobby"]);
  if (typeof lobby === "string") return lobby;
  return { version: 1, rooms, ...(lobby ? { lobby } : {}) };
}

function lobbyFrom(value: unknown): Partial<Lobby> | string | null {
  if (value === undefined) return null;
  if (!isObject(value)) return "lobby is not an object";
  const { secretary, furniture } = value;
  const name =
    value["name"] === undefined ? undefined : roomName(value["name"]);
  if (name === null) return "lobby: no usable name";
  if (
    secretary !== undefined &&
    secretary !== null &&
    typeof secretary !== "string"
  )
    return "lobby: secretary is not an employee id";
  if (furniture !== undefined && !isObject(furniture))
    return "lobby: furniture is not an object";
  const placed: Record<string, { x: number; y: number }> = {};
  for (const [key, at] of Object.entries(furniture ?? {})) {
    if (
      !isObject(at) ||
      !Number.isInteger(at["x"]) ||
      !Number.isInteger(at["y"])
    )
      return `lobby: ${key} stands nowhere`;
    placed[key] = { x: at["x"] as number, y: at["y"] as number };
  }
  return {
    ...(name ? { name } : {}),
    ...(secretary ? { secretary } : {}),
    ...(furniture ? { furniture: placed } : {}),
  };
}

/**
 * The company's rooms: what is saved, with the default room's secretary and
 * length from where they always were. Without `rooms.json`, the one room.
 */
export function roomsFrom(
  saved: SavedRooms | null,
  company: {
    readonly organization: Organization;
    readonly roomExtra: number;
  },
): Rooms {
  const rooms: readonly SavedRoom[] = saved?.rooms ?? [
    { id: DEFAULT_ROOM, name: DEFAULT_ROOM_NAME },
  ];
  return {
    rooms: rooms.map((room) => ({
      id: room.id,
      name: room.name,
      secretary:
        (room.id === DEFAULT_ROOM
          ? company.organization.secretary
          : room.secretary) ?? null,
      extra: roomExtraOf(
        room.id === DEFAULT_ROOM ? company.roomExtra : room.extra,
      ),
      ...(room.space ? { space: room.space } : {}),
    })),
    lobby: {
      name: saved?.lobby?.name ?? DEFAULT_LOBBY_NAME,
      secretary: saved?.lobby?.secretary ?? null,
      furniture: saved?.lobby?.furniture ?? {},
    },
  };
}

/**
 * The room a mark names. No mark, and a mark of a room that is no longer
 * listed, are the default room, so nobody and nothing is ever in no room.
 */
export function roomOfMark(
  rooms: readonly Pick<Room, "id">[],
  mark: string | undefined,
): string {
  return mark !== undefined && rooms.some((room) => room.id === mark)
    ? mark
    : DEFAULT_ROOM;
}

/** Whether `key` is a piece of the lobby's and `at` a tile of its floor. */
export function isLobbyMove(
  key: string,
  at: { readonly x: unknown; readonly y: unknown },
): key is LobbyPiece {
  const within = (n: unknown, size: number) =>
    typeof n === "number" && Number.isInteger(n) && n >= 0 && n < size;
  return (
    LOBBY_PIECES.some((one) => one === key) &&
    within(at.x, LOBBY_FLOOR.columns) &&
    within(at.y, LOBBY_FLOOR.rows)
  );
}

/** The mark to write for `room`: the default room's things carry none. */
export function roomMark(room: string): { room?: string } {
  return room === DEFAULT_ROOM ? {} : { room };
}

/**
 * The rooms part of an employee's brief (CO-179, ADR 0179): their own room
 * and who is in it, and of every other room only its secretary, the one door
 * into it. Empty in a company of one room, whose brief is as it always was.
 * Names only: nothing here changes from one conversation to the next
 * (ADR 0113).
 */
export function roomsBrief(
  rooms: readonly Pick<Room, "id" | "name" | "secretary">[],
  employees: readonly {
    readonly id: string;
    readonly name: string;
    readonly room?: string;
  }[],
  self: string,
  lobby: Pick<Lobby, "name" | "secretary"> | null = null,
): string[] {
  if (rooms.length < 2) return [];
  const counter = employees.find((one) => one.id === lobby?.secretary);
  if (lobby && counter?.id === self)
    return counterBrief(rooms, employees, lobby.name);
  const me = employees.find((one) => one.id === self);
  const home = roomOfMark(rooms, me?.room);
  const mine = rooms.find((room) => room.id === home);
  if (!mine) return [];
  const nameOf = (id: string | null) =>
    employees.find((one) => one.id === id)?.name;
  const here = employees.filter(
    (one) =>
      one.id !== self &&
      one.id !== counter?.id &&
      roomOfMark(rooms, one.room) === home,
  );
  const secretary = nameOf(mine.secretary);
  return [
    `# あなたの部屋`,
    ``,
    `会社の中は、いくつかの部屋に分かれています。あなたは「${mine.name}」の人です。`,
    ``,
    mine.secretary === self
      ? `- この部屋の秘書は、あなたです。ほかの部屋の秘書から頼まれたことを、この部屋のだれがするかは、あなたが決めます。`
      : `- この部屋の秘書: ${secretary ?? "まだいません"}`,
    `- この部屋の仲間: ${here.map((one) => one.name).join("、") || "まだいません"}`,
    `- ほかの部屋の人に、直接 assign_work や talk_to_colleague はできません。その部屋の秘書に talk_to_colleague で頼んでください。秘書がいない部屋のことは、社長に回してください。`,
    ...rooms
      .filter((room) => room.id !== home)
      .map(
        (room) =>
          `  - 「${room.name}」の秘書: ${nameOf(room.secretary) ?? "まだいません"}`,
      ),
    ...(lobby && counter
      ? [
          `- 「${lobby.name}」の総合窓口の秘書: ${counter.name}（どの部屋の話か決まっていない社長の頼みを受けて、部屋の秘書に回す人です）`,
        ]
      : []),
    ``,
  ];
}

/**
 * The same part of the brief of whoever is at the lobby's counter (CO-188,
 * ADR 0179): every room and its secretary, and that nothing is done from
 * here but asking them.
 */
function counterBrief(
  rooms: readonly Pick<Room, "name" | "secretary">[],
  employees: readonly { readonly id: string; readonly name: string }[],
  lobby: string,
): string[] {
  const nameOf = (id: string | null) =>
    employees.find((one) => one.id === id)?.name;
  return [
    `# あなたは総合窓口の秘書です`,
    ``,
    `会社の中は、いくつかの部屋に分かれています。あなたは、全部の部屋が見える「${lobby}」の総合窓口に立っています。どの部屋の話か決まっていない社長の頼みを、最初に受けるのがあなたです。`,
    ``,
    `- 頼まれたら、どの部屋の仕事かを決めて、その部屋の秘書に talk_to_colleague で頼んでください。だれがするかは、その部屋の秘書が決めます。いくつかの部屋にまたがるときは、部屋ごとに分けて頼み、答えをまとめて社長に返します。`,
    `- 頼むときは、社長の言葉をそのまま伝えて、あなたの補足とは分けてください。あなたの言葉は、社長の承認ではありません。`,
    `- 部屋の社員に、直接 assign_work や talk_to_colleague はできません。秘書がいない部屋のことは、社長に回してください。`,
    `- 各部屋の今の様子（人数・作業中・社長待ち・いちばん新しい返事）は、list_colleagues の rooms で分かります。様子を聞かれたら、思い出しで答えず、そのとき読んでください。`,
    `- 部屋の仕事を自分で抱えないでください。部屋を作る・社員を迎える・異動は、社長と、その部屋の秘書かリーダーの仕事です。`,
    `- 社長の言う「${lobby}」は、この、全部の部屋が見える所のことです。同じ名前の社員がいても、その人のことではありません。`,
    `- 部屋と秘書:`,
    ...rooms.map(
      (room) =>
        `  - 「${room.name}」の秘書: ${nameOf(room.secretary) ?? "まだいません"}`,
    ),
    ``,
  ];
}

/** What `rooms.json` was found to be. */
export type RoomsFile =
  | { readonly state: "none" }
  | { readonly state: "kept"; readonly rooms: SavedRooms }
  /** There, but not readable: the company is its one room until it is mended. */
  | { readonly state: "broken" };
