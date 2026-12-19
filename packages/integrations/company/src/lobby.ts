import {
  attentionCalls,
  type AttentionCall,
  type CallKind,
} from "./attention.ts";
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
        // Whoever is at the counter is seen there, not at a desk.
        (one) => one !== counter && roomOfMark(rooms, one.room) === room.id,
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

/** Something that waits for the owner, as the decision desk lists it. */
export interface OwnerCall {
  /** The call's own key: what opens it. */
  readonly key: string;
  readonly kind: CallKind;
  /** Whose it is, or the account that is held. */
  readonly name: string;
  /** The room it is from, by name; "" for what is the whole company's. */
  readonly room: string;
  /** What it is about, in a few words. */
  readonly what: string;
  /** Since when it waits, UTC ISO; "" where no record says. */
  readonly at: string;
  readonly urgent: boolean;
}

/**
 * What waits for the owner in every room, in one list (CO-186, ADR 0179):
 * the calls the windows count, and the accounts held for the owner, which are
 * no room's. A morning or evening report waits for nothing and is left out.
 * Whoever keeps the owner off the PC comes first (ADR 0102), then the newest.
 * It says where to look and answers nothing: each opens where it always did.
 */
export function ownerCalls(
  view: CompanyView,
  calls: readonly AttentionCall[],
): OwnerCall[] {
  const rooms = view.rooms ?? [];
  return calls
    .filter((call) => call.kind !== "digest")
    .map((call): OwnerCall => {
      const who = view.employees.find((one) => one.id === call.employeeId);
      const room = who
        ? rooms.find((one) => one.id === roomOfMark(rooms, who.room))
        : undefined;
      return {
        key: call.key,
        kind: call.kind,
        name: call.name,
        room:
          who && who.id === view.lobby?.secretary
            ? view.lobby.name
            : (room?.name ?? ""),
        what: (who && call.kind === "needed" && neededWords(who)) || call.about,
        at: call.since ?? (who ? turnTime(who, call.turnId) : ""),
        urgent: call.urgent,
      };
    })
    .sort(
      (a, b) =>
        Number(b.urgent) - Number(a.urgent) ||
        (a.at === b.at ? 0 : a.at < b.at ? 1 : -1),
    );
}

/** What somebody said the owner has to do, short (ADR 0104). */
function neededWords(who: EmployeeView): string {
  const wait = (who.pending ?? []).find(
    (one) =>
      one.kind === "waiting" && one.ownerAction && !one.stale && !one.held,
  );
  if (wait?.kind !== "waiting") return "";
  const letters = [...wait.what.replace(/\s+/gu, " ").trim()];
  return letters.length > LOBBY_LINE_LIMIT
    ? `${letters.slice(0, LOBBY_LINE_LIMIT).join("")}…`
    : letters.join("");
}

/** When the turn a call is from ended, or began while it goes on. */
function turnTime(who: EmployeeView, id: string | undefined): string {
  const turns = [
    who.lastTurn,
    who.ownerTurn,
    ...(who.questions ?? []).flatMap((one) =>
      one.answers.map((answer) => answer.turn),
    ),
    ...(who.scheduleDigests ?? []).map((one) => one.notification.turn),
  ];
  const turn = turns.find((one) => one?.id === id);
  return turn ? (turn.finishedAt ?? turn.startedAt) : "";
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
