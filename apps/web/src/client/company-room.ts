/**
 * What the page decides about the owner's room, kept pure so it is tested
 * without a browser.
 *
 * Which office is shown, where the PC on the desk leads, and the one small
 * thing the page remembers in the browser: which replies the owner has
 * already read. It is a convenience. Losing it costs a badge shown twice,
 * never a conversation, which the server keeps (ADR 0049). Where the owner
 * stood is no longer kept: there is nobody standing (ADR 0053).
 */

/** Mind Atlas's own screen on this machine, when nothing else is configured. */
export const DEFAULT_ATLAS_URL = "http://127.0.0.1:5173/";

export type OfficeSource = "company" | "mind-atlas" | "events";

/**
 * Which office the page mounts.
 *
 * The owner's room unless something else is asked for by name: `mind-atlas`
 * keeps the read-only overlay of ADR 0044, and `events` the written opening or
 * the Control Plane stream that the office showed before there was a company.
 */
export function officeSource(value: string | undefined): OfficeSource {
  const chosen = value?.trim();
  if (chosen === "mind-atlas") return "mind-atlas";
  if (chosen === "events") return "events";
  return "company";
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

/**
 * Where the PC leads.
 *
 * Only Mind Atlas on this machine. Anything else falls back to the default
 * rather than sending the owner somewhere a typo pointed.
 */
export function atlasUrl(value: string | undefined): string {
  const given = value?.trim();
  if (!given) return DEFAULT_ATLAS_URL;
  try {
    const url = new URL(given);
    if (
      (url.protocol === "http:" || url.protocol === "https:") &&
      LOOPBACK.has(url.hostname)
    ) {
      return url.toString();
    }
  } catch {
    // Not a URL: fall through to the default.
  }
  return DEFAULT_ATLAS_URL;
}

/**
 * Mind Atlas's address with the way back to this office attached.
 *
 * Mind Atlas shows a "back to the office" button when it is opened with
 * `from=openceo` and a `return` address on this machine; it holds the back
 * button on phones, so this is how the owner gets back (Mind Atlas 1bea052).
 */
export function atlasLink(target: string, office: string): string {
  const url = new URL(target);
  url.searchParams.set("from", "openceo");
  url.searchParams.set("return", office);
  return url.toString();
}

/** The room an address asks for (`?room=<id>`), or null (ADR 0179). */
export function roomInAddress(href: string): string | null {
  return new URL(href).searchParams.get("room") || null;
}

/**
 * The address with the room looked at; null, the default room, leaves it as
 * it always was. A path on the same site, for the address bar.
 */
export function addressOfRoom(href: string, room: string | null): string {
  const url = new URL(href);
  if (room) url.searchParams.set("room", room);
  else url.searchParams.delete("room");
  return `${url.pathname}${url.search}${url.hash}`;
}

/** The part of Web Storage this file uses. */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const SEEN_KEY = "openceo.office.seen";
/** Enough to cover every employee's latest reply many times over. */
const SEEN_LIMIT = 200;

/** The replies the owner has read, so a new one can be marked. */
export function seenStore(storage: StorageLike | null): {
  has(turnId: string): boolean;
  add(turnId: string): void;
} {
  let seen: string[] = [];
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(SEEN_KEY) ?? "[]");
    if (Array.isArray(parsed)) {
      seen = parsed.filter((one): one is string => typeof one === "string");
    }
  } catch {
    seen = [];
  }
  return {
    has: (turnId) => seen.includes(turnId),
    add(turnId) {
      if (seen.includes(turnId)) return;
      seen = [...seen, turnId].slice(-SEEN_LIMIT);
      try {
        storage?.setItem(SEEN_KEY, JSON.stringify(seen));
      } catch {
        // Unavailable storage: the badge may show again after a reload.
      }
    },
  };
}
