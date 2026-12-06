import type { Principal } from "@openceo/application";
import type { Configuration } from "@openceo/config";

/**
 * How a request becomes an authenticated principal.
 *
 * The port exists so that the fake below and a real authenticator are the same
 * shape to every caller. Nothing downstream may read identity from anywhere
 * else: the `actor` field of a command is a claim, and `authorizeCommand`
 * checks it against what this returns.
 */
export interface IdentityProvider {
  /** The principal for a request, or `null` when it is not authenticated. */
  authenticate(headers: Readonly<Record<string, unknown>>): Principal | null;
}

export class FakeIdentityRefusedError extends Error {
  constructor() {
    super(
      "The fake identity provider cannot be constructed in the production profile.",
    );
    this.name = "FakeIdentityRefusedError";
  }
}

const ACTOR_HEADER = "x-openceo-actor";
function readHeader(
  headers: Readonly<Record<string, unknown>>,
  name: string,
): string | null {
  const value = headers[name];
  if (typeof value !== "string" || value.trim() === "") {
    return null;
  }
  return value.trim();
}

/**
 * Development identity: the caller states who they are and it is believed.
 *
 * This is not a weak authenticator, it is the absence of one, and it is written
 * so that nobody can mistake it for the real thing. It refuses to exist in the
 * production profile — the check is in the constructor rather than in
 * `authenticate`, because a service that starts and only fails on the first
 * request has already told an operator it is healthy.
 *
 * `@openceo/config` independently refuses to produce a production configuration
 * with `OPENCEO_AUTH_MODE=fake`, so this is the second of two locks rather than
 * the only one.
 */
export class FakeIdentityProvider implements IdentityProvider {
  constructor(configuration: Configuration) {
    if (configuration.profile === "production") {
      throw new FakeIdentityRefusedError();
    }
    if (configuration.authentication !== "fake") {
      throw new Error(
        "The fake identity provider requires the fake authentication mode.",
      );
    }
  }

  authenticate(headers: Readonly<Record<string, unknown>>): Principal | null {
    const actorId = readHeader(headers, ACTOR_HEADER);
    if (actorId === null) {
      return null;
    }
    return Object.freeze({
      actorId,
      actorKind: "human" as const,
    });
  }
}
