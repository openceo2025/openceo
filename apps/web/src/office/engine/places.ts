import { decodeRuntimeEvent, type RuntimeEventOf } from "@openceo/contracts";

import { WORLD } from "../data/index.ts";
import type { Facing } from "./world.ts";

/**
 * Where an employee goes for the step their run is on (CO-004, ADR 0051).
 *
 * The step arrives as an `agent.stepped` runtime event the company server
 * translated from the bridge (`agent.observed` from before ADR 0055 is read
 * the same way). It is decoded here with the contract, and only a
 * step that decodes moves anybody: the office walks people to a place because
 * an event said so, never because of anything a model said about itself
 * (INV-002). A step it cannot decode, or a tool the room has no place for,
 * goes to the toolbox, the neutral place.
 *
 * Pure: no DOM, no clock. The room's furniture and its rules are data in
 * `WORLD.room.places`.
 */

export interface Place {
  readonly id: string;
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly facing: Facing;
  /**
   * Used at each employee's own desk, not at a piece of the room's
   * furniture (CO-078): Mind Atlas, on the desk's PC.
   */
  readonly atDesk?: boolean;
}

export type StepKind =
  RuntimeEventOf<"agent.observed">["payload"]["activity"] | "unknown";

export interface Whereabouts {
  readonly kind: StepKind;
  /** Where to stand, or null for the employee's own spot. */
  readonly place: Place | null;
  /** The short heading of a thought, while thinking. */
  readonly thought: string | null;
  /** The event, so a bubble can be shown once per thought. */
  readonly eventId: string | null;
}

type Shelf = Place & { readonly prefixes: readonly string[] };
type McpPlace = Place & { readonly servers: readonly string[] };

const PLACES = WORLD.room.places as unknown as {
  readonly shelves: readonly Shelf[];
  readonly terminal: Place;
  readonly web: Place;
  readonly mcp: readonly McpPlace[];
  readonly toolbox: Place;
};

/** Every place in the room, by id. */
export const ROOM_PLACES: ReadonlyMap<string, Place> = new Map(
  [
    ...PLACES.shelves,
    PLACES.terminal,
    PLACES.web,
    ...PLACES.mcp,
    PLACES.toolbox,
  ].map((one) => [one.id, one]),
);

/**
 * The shelf a path is read from.
 *
 * The first shelf with a matching prefix; otherwise one picked from the path's
 * characters, so the same path is on the same shelf every time; and the last
 * shelf when there is no path to show.
 */
export function shelfFor(path: string | null): Place {
  const shelves = PLACES.shelves;
  const last = shelves[shelves.length - 1] as Shelf;
  if (path === null) return last;
  const matched = shelves.find((shelf) =>
    shelf.prefixes.some((prefix) => path.startsWith(prefix)),
  );
  if (matched) return matched;
  let hash = 0x811c9dc5;
  for (let at = 0; at < path.length; at += 1) {
    hash ^= path.charCodeAt(at);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return shelves[hash % shelves.length] as Shelf;
}

/** The place for an MCP server or plugin, or the toolbox. */
export function mcpPlaceFor(server: string | null): Place {
  const name = (server ?? "").toLowerCase();
  const found =
    name === ""
      ? undefined
      : PLACES.mcp.find((place) =>
          place.servers.some((word) => name.includes(word)),
        );
  return found ?? PLACES.toolbox;
}

/** Where a delivered step puts somebody. Null `doing` is their own spot. */
export function whereabouts(doing: unknown): Whereabouts | null {
  if (doing === null || doing === undefined) return null;
  const decoded = decodeRuntimeEvent(doing);
  if (
    decoded.kind !== "event" ||
    (decoded.event.eventType !== "agent.stepped" &&
      decoded.event.eventType !== "agent.observed")
  ) {
    return {
      kind: "unknown",
      place: PLACES.toolbox,
      thought: null,
      eventId: null,
    };
  }
  const { payload, eventId } = decoded.event;
  const at = (place: Place | null): Whereabouts => ({
    kind: payload.activity,
    place,
    thought: payload.activity === "thinking" ? payload.thought : null,
    eventId,
  });
  switch (payload.activity) {
    case "reading":
      return at(shelfFor(payload.path));
    case "running_command":
      return at(PLACES.terminal);
    case "browsing_web":
      return at(PLACES.web);
    case "using_mcp":
      return at(mcpPlaceFor(payload.server));
    case "using_tool":
      return at(PLACES.toolbox);
    case "thinking":
    case "responding":
    case "editing":
    case "waiting_for_approval":
    case "waiting_for_input":
      return at(null);
  }
}

/** The small pictures drawn over somebody's head for what they are doing. */
export type StepIcon =
  | "book"
  | "terminal"
  | "globe"
  | "chat"
  | "cloud"
  | "toolbox"
  | "thinking"
  | "pen"
  | "waiting"
  | "unknown";

/**
 * The picture for what somebody is doing, or null for nothing to show.
 *
 * A step that was delivered decides it when there is one (CO-008). Without
 * one, the office's own word for the activity does: the owner's room says
 * `thinking` or `responding` before the first tool, and the other offices
 * have the activities their events put people in.
 */
export function iconFor(
  where: Whereabouts | null,
  activity: string,
): StepIcon | null {
  if (where) {
    switch (where.kind) {
      case "reading":
        return "book";
      case "running_command":
        return "terminal";
      case "browsing_web":
        return "globe";
      case "using_mcp":
        return where.place?.id === "chat"
          ? "chat"
          : where.place?.id === "cloud"
            ? "cloud"
            : "toolbox";
      case "using_tool":
        return "toolbox";
      case "thinking":
        return "thinking";
      case "responding":
      case "editing":
        return "pen";
      case "waiting_for_approval":
      case "waiting_for_input":
        return "waiting";
      case "unknown":
        return "unknown";
    }
  }
  switch (activity) {
    case "reading":
      return "book";
    case "running_command":
      return "terminal";
    case "typing":
    case "responding":
      return "pen";
    case "thinking":
    case "starting":
      return "thinking";
    case "building":
    case "using_tool":
    case "carrying_artifact":
      return "toolbox";
    case "waiting_for_approval":
    case "waiting_for_input":
      return "waiting";
    case "unknown":
      return "unknown";
    default:
      return null;
  }
}
