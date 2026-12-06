/** The most people one room holds, each with a desk (ADR 0103). */
export const MAX_EMPLOYEES = 50;

/**
 * How many rooms' worth the owner may add below the first (ADR 0149). The
 * room grows downward a whole room at a time, the same width.
 */
export const MAX_ROOM_EXTRA = 9;

/** One room's height in tiles, its top wall included (ADR 0149). */
export const ROOM_ROWS = 20;

/** Rooms added, as a whole number the room may have (ADR 0149). */
export function roomExtraOf(value: unknown): number {
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= MAX_ROOM_EXTRA
    ? value
    : 0;
}

/**
 * The most people the company employs at once with `extra` rooms added
 * (ADR 0149): fifty a room, each with a desk.
 */
export function employeesFor(extra: number): number {
  return MAX_EMPLOYEES * (1 + roomExtraOf(extra));
}

/**
 * The lowest row inside the room with `extra` rooms added (ADR 0149): the
 * first room's floor ends at 18, and each added room is twenty rows more.
 */
export function lastRoomRow(extra: number): number {
  return 18 + ROOM_ROWS * roomExtraOf(extra);
}

/** UTF-16 units in an adult owner's individual request or its delegation. */
export const MAX_EMPLOYEE_REQUEST = 32_000;
