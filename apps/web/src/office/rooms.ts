import {
  DEFAULT_ROOM,
  LOBBY,
  type CompanyView,
  type EmployeeView,
  type RoomView,
} from "@openceo/integration-company";

/**
 * Which room of the company the office draws (CO-178, ADR 0179).
 *
 * The server says everything about the company at once; the office draws one
 * room of it. That is a choice of what to look at and nothing more: who may
 * do what is decided by the server, whatever room is on the screen. What
 * waits for the owner is never narrowed to a room, so nothing is missed by
 * standing in another one.
 *
 * A company of one room carries no `rooms`, and everything here then hands
 * back what it was given. Pure.
 */

/** The room looked at: the one asked for, or the default one. */
export function roomShown(
  view: CompanyView,
  wanted: string | null,
): RoomView | null {
  const rooms = view.rooms ?? [];
  return (
    rooms.find((room) => room.id === wanted) ??
    rooms.find((room) => room.id === DEFAULT_ROOM) ??
    null
  );
}

/**
 * Where somebody is seen: the room they work in, or the lobby for whoever is
 * at its counter (CO-188). One person is in one place.
 */
export const placeIdOf = (
  view: Pick<CompanyView, "lobby">,
  employee: Pick<EmployeeView, "id" | "room">,
): string =>
  view.lobby?.secretary === employee.id
    ? LOBBY
    : (employee.room ?? DEFAULT_ROOM);

/** The company as one room of it: its people, seats, length and teams. */
export function viewOfRoom(
  view: CompanyView,
  wanted: string | null,
): CompanyView {
  const room = roomShown(view, wanted);
  if (!room) return view;
  const seen = (place: string) =>
    view.employees.filter((one) => placeIdOf(view, one) === place);
  // The lobby is no room: nobody but who is at its counter is in it.
  if (wanted === LOBBY && view.lobby) {
    const { secretary: _none, roomExtra: _short, teams: _teams, ...all } = view;
    void _none;
    void _short;
    void _teams;
    return { ...all, employees: seen(LOBBY), layout: {} };
  }
  const { roomExtra: _extra, secretary: _secretary, ...rest } = view;
  void _extra;
  void _secretary;
  return {
    ...rest,
    employees: seen(room.id),
    layout: room.layout,
    ...(room.extra > 0 ? { roomExtra: room.extra } : {}),
    ...(room.secretary ? { secretary: room.secretary } : {}),
    ...(view.teams
      ? {
          teams: view.teams.filter(
            (team) => (team.room ?? DEFAULT_ROOM) === room.id,
          ),
        }
      : {}),
  };
}

/**
 * The view with the rooms as the server just gave them, before it is next
 * asked for everything. Down to one room, it is a company of one room again.
 */
export function withRooms(
  view: CompanyView,
  rooms: readonly RoomView[],
): CompanyView {
  if (rooms.length > 1) return { ...view, rooms };
  const { rooms: _rooms, lobby: _lobby, ...rest } = view;
  void _rooms;
  void _lobby;
  return rest;
}

/** What the owner can change of the room on the screen. */
export interface RoomChange {
  readonly layout?: NonNullable<CompanyView["layout"]>;
  readonly extra?: number;
  /** Null for nobody. */
  readonly secretary?: string | null;
}

/**
 * The view with one room changed, before the server is next asked. The
 * default room's own fields are the company's, as they were with one room.
 */
export function withRoomChanged(
  view: CompanyView,
  wanted: string | null,
  change: RoomChange,
): CompanyView {
  const room = roomShown(view, wanted);
  let next = view;
  if (!room || room.id === DEFAULT_ROOM) {
    const { roomExtra, secretary, ...rest } = view;
    const extra = change.extra ?? roomExtra ?? 0;
    const who = change.secretary === undefined ? secretary : change.secretary;
    next = {
      ...rest,
      ...(change.layout ? { layout: change.layout } : {}),
      ...(extra > 0 ? { roomExtra: extra } : {}),
      ...(who ? { secretary: who } : {}),
    };
  }
  if (!room) return next;
  const { secretary, ...rest } = room;
  const who = change.secretary === undefined ? secretary : change.secretary;
  const changed: RoomView = {
    ...rest,
    ...(change.layout ? { layout: change.layout } : {}),
    ...(change.extra === undefined ? {} : { extra: change.extra }),
    ...(who ? { secretary: who } : {}),
  };
  return {
    ...next,
    rooms: (view.rooms ?? []).map((one) =>
      one.id === changed.id ? changed : one,
    ),
  };
}
