import { attentionCalls } from "./attention.ts";
import {
  DEFAULT_ROOM,
  DEFAULT_ROOM_NAME,
  roomOfMark,
  type Lobby,
} from "./rooms.ts";
import type {
  CompanyView,
  EmployeeView,
  LobbyRoomView,
  LobbyView,
} from "./types.ts";

/**
 * The lobby (CO-182, ADR 0179): every room of the company seen at once.
 *
 * It is a way of looking, not a place: it has no people, no teams, no
 * schedules and no records of its own. Everything here is read from the
 * company's view; only what it is called, where its furniture stands and who
 * is at its counter are the lobby's. The child's room is another company and
 * is never among these rooms (ADR 0091).
 *
 * Pure.
 */

/** A window's line is read at a glance, so it is short. */
export const LOBBY_LINE_LIMIT = 60;

/** The company's rooms as the lobby's windows, in the owner's order. */
export function lobbyView(view: CompanyView, lobby: Lobby): LobbyView {
  // A company of one room lists none: its one room is everybody.
  const rooms = view.rooms ?? [
    {
      id: DEFAULT_ROOM,
      name: DEFAULT_ROOM_NAME,
      ...(view.secretary ? { secretary: view.secretary } : {}),
    },
  ];
  const calls = attentionCalls(view);
  const counter = view.employees.find((one) => one.id === lobby.secretary);
  return {
    name: lobby.name,
    // Somebody who has left the company does not stand at the counter.
    ...(counter ? { secretary: counter.id } : {}),
    furniture: lobby.furniture,
    rooms: rooms.map((room): LobbyRoomView => {
      const people = view.employees.filter(
        (one) => roomOfMark(rooms, one.room) === room.id,
      );
      const ids = new Set(people.map((one) => one.id));
      const theirs = calls.filter((one) => ids.has(one.employeeId));
      const decisions = theirs.filter((one) => one.kind === "decision").length;
      const latest = latestLine(people);
      return {
        id: room.id,
        name: room.name,
        ...(room.secretary && ids.has(room.secretary)
          ? { secretary: room.secretary }
          : {}),
        people: people.length,
        working: people.filter(isWorking).length,
        sleeping: people.filter((one) => one.resting !== undefined).length,
        waiting: theirs.length - decisions,
        decisions,
        ...(latest ? { latest } : {}),
      };
    }),
  };
}

function isWorking(one: EmployeeView): boolean {
  return (
    one.state === "thinking" ||
    one.state === "responding" ||
    one.state === "using_tool"
  );
}

/** The newest finished conversation in a room, as one line of its answer. */
function latestLine(
  people: readonly EmployeeView[],
): LobbyRoomView["latest"] | null {
  let latest: LobbyRoomView["latest"] | null = null;
  for (const one of people) {
    for (const turn of [one.lastTurn, one.ownerTurn]) {
      // Sorting for the owner is OpenCEO's errand, not a conversation
      // (ADR 0171).
      if (!turn || turn.status !== "completed" || turn.sorting) continue;
      const at = turn.finishedAt ?? turn.startedAt;
      if (latest && latest.at >= at) continue;
      const line = firstLine(turn.reply);
      if (line) latest = { employeeId: one.id, name: one.name, at, line };
    }
  }
  return latest;
}

/** The first line of an answer with words in it, without its markings. */
function firstLine(reply: string): string {
  for (const raw of reply.split(/\r?\n/u)) {
    if (/^\s*```/u.test(raw)) continue;
    const line = raw
      .replace(/^\s*(?:#{1,6}|[-*>])\s+/u, "")
      .replace(/\*\*|`/gu, "")
      .replace(/\s+/gu, " ")
      .trim();
    if (!line) continue;
    const letters = [...line];
    return letters.length > LOBBY_LINE_LIMIT
      ? `${letters.slice(0, LOBBY_LINE_LIMIT).join("")}…`
      : line;
  }
  return "";
}
