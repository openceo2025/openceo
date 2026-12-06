/**
 * Which requests may pass through to Mind Atlas.
 *
 * The rewrite in `next.config.ts` forwards three Mind Atlas paths, but a
 * rewrite cannot tell GET from POST: without this gate, the same proxy that
 * reads a run could be used to start one. So `proxy.ts` asks this first, and it
 * answers with the two things that make the overlay read-only by construction
 * — only GET and HEAD, and only the list, one run, and one run's events
 * (ADR 0044).
 *
 * Pure, so the rule is tested without a server.
 */

export const MIND_ATLAS_PREFIX = "/api/mind-atlas";

/** The run identifiers Mind Atlas's own route accepts, and nothing wider. */
const RUN = "[A-Za-z0-9-]{6,80}";

const READABLE: readonly RegExp[] = [
  /^\/api\/mind-atlas\/agent-runs$/,
  new RegExp(`^/api/mind-atlas/agent-runs/${RUN}$`),
  new RegExp(`^/api/mind-atlas/agent-runs/${RUN}/events$`),
];

export type GateDecision =
  | { readonly allow: true }
  | { readonly allow: false; readonly status: 404 | 405 };

export function mindAtlasGate(method: string, pathname: string): GateDecision {
  const ours =
    pathname === MIND_ATLAS_PREFIX ||
    pathname.startsWith(`${MIND_ATLAS_PREFIX}/`);
  if (!ours) return { allow: true };

  // The method is checked before the path, so a write to a real Mind Atlas
  // route is refused as a write rather than reported as not found.
  const verb = method.toUpperCase();
  if (verb !== "GET" && verb !== "HEAD") return { allow: false, status: 405 };

  return READABLE.some((pattern) => pattern.test(pathname))
    ? { allow: true }
    : { allow: false, status: 404 };
}

/**
 * Whether a request was addressed to this machine (ADR 0057).
 *
 * The server listens on the Wi-Fi so the owner's phone can reach the company,
 * but what it forwards — a Mind Atlas bridge that runs shell commands, the
 * Control Plane — stays on this machine. The Host header says where the
 * browser sent the request; a phone's request names the PC's address.
 */
export function addressedToThisMachine(host: string | null): boolean {
  if (host === null) return false;
  const name = host.startsWith("[")
    ? host.slice(0, host.indexOf("]") + 1)
    : (host.split(":")[0] ?? "");
  return ["localhost", "127.0.0.1", "[::1]"].includes(name.toLowerCase());
}
