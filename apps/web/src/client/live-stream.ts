import {
  FetchStreamTransport,
  NdjsonEventStreamClient,
} from "@openceo/integration-stream";
import type { StreamTarget } from "@openceo/integration-stream";

/**
 * Where the office gets its events, decided once, here.
 *
 * This is the composition point ADR 0039 described and ADR 0041 made possible:
 * the office holds a port, and this file is the only thing in `apps/web` that
 * knows a transport exists. The transport itself lives in
 * `@openceo/integration-stream` and opens the socket there — nothing under
 * `apps/web` may name `fetch`, and `check:external-io` keeps it that way.
 *
 * Configuration is read from the build's public environment because it is a
 * browser: there is no server to ask at the moment the office mounts. Nothing
 * secret is read here. A credential belongs in a header the API sets on a
 * same-origin request, never in a value baked into a bundle every visitor can
 * read (INV-008).
 */

/** What the page needs before it can subscribe to anything. */
export interface LiveStreamSettings {
  readonly endpoint: string;
  readonly companyId: string;
  readonly projectId: string;
  readonly aggregateType: string;
  readonly aggregateId: string;
  /** Development-only actor claim; see `KEYS.actor`. */
  readonly devActor?: string | undefined;
}

/**
 * The public environment, as the bundler inlines it.
 *
 * A value the caller supplies rather than something read from here, so the
 * office can be tested with a written environment instead of a rebuilt one.
 *
 * The caller has to read each name as a literal — `process.env.NEXT_PUBLIC_X`
 * — because that is a textual substitution the bundler performs, not a lookup
 * the browser can do. An indexed read compiles to `process.env[…]` against an
 * object that is empty in the browser, and the office silently runs offline.
 * `publicEnvironment()` below is the one place those literals live.
 */
export type PublicEnvironment = Readonly<Record<string, string | undefined>>;

/**
 * Every public name, read the way the bundler can see.
 *
 * Nothing secret is here. A `NEXT_PUBLIC_` value is compiled into a file
 * every visitor downloads, so a credential in one is a published credential
 * (INV-008).
 */
export function publicEnvironment(): PublicEnvironment {
  return {
    NEXT_PUBLIC_OPENCEO_EVENTS_ENDPOINT:
      process.env.NEXT_PUBLIC_OPENCEO_EVENTS_ENDPOINT,
    NEXT_PUBLIC_OPENCEO_COMPANY_ID: process.env.NEXT_PUBLIC_OPENCEO_COMPANY_ID,
    NEXT_PUBLIC_OPENCEO_PROJECT_ID: process.env.NEXT_PUBLIC_OPENCEO_PROJECT_ID,
    NEXT_PUBLIC_OPENCEO_AGGREGATE_TYPE:
      process.env.NEXT_PUBLIC_OPENCEO_AGGREGATE_TYPE,
    NEXT_PUBLIC_OPENCEO_AGGREGATE_ID:
      process.env.NEXT_PUBLIC_OPENCEO_AGGREGATE_ID,
    NEXT_PUBLIC_OPENCEO_DEV_ACTOR: process.env.NEXT_PUBLIC_OPENCEO_DEV_ACTOR,
    NEXT_PUBLIC_OPENCEO_SOURCE: process.env.NEXT_PUBLIC_OPENCEO_SOURCE,
    NEXT_PUBLIC_OPENCEO_MIND_ATLAS_ENDPOINT:
      process.env.NEXT_PUBLIC_OPENCEO_MIND_ATLAS_ENDPOINT,
    NEXT_PUBLIC_OPENCEO_ATLAS_URL: process.env.NEXT_PUBLIC_OPENCEO_ATLAS_URL,
  };
}

const KEYS = {
  endpoint: "NEXT_PUBLIC_OPENCEO_EVENTS_ENDPOINT",
  companyId: "NEXT_PUBLIC_OPENCEO_COMPANY_ID",
  projectId: "NEXT_PUBLIC_OPENCEO_PROJECT_ID",
  aggregateType: "NEXT_PUBLIC_OPENCEO_AGGREGATE_TYPE",
  aggregateId: "NEXT_PUBLIC_OPENCEO_AGGREGATE_ID",
  /**
   * Development only.
   *
   * The Control Plane's development build has no authenticator: it believes
   * the actor header (`FakeIdentityProvider`, which refuses to exist in the
   * production profile). This value is therefore a claim, not a credential,
   * and a bundle is a fine place for a claim. When a real authenticator
   * arrives the browser will send a same-origin cookie through the proxy and
   * this key goes away — it must never be used to carry a token (INV-008).
   */
  actor: "NEXT_PUBLIC_OPENCEO_DEV_ACTOR",
} as const;

/**
 * Reads the settings, or `null` when the office is meant to run offline.
 *
 * Partial configuration is `null` rather than a guess. An endpoint with no
 * company would open a stream scoped to nothing, and an aggregate identifier
 * alone is not a tenant boundary.
 */
export function liveStreamSettings(
  environment: PublicEnvironment,
): LiveStreamSettings | null {
  const endpoint = trimmed(environment[KEYS.endpoint]);
  if (endpoint === null) return null;

  const companyId = trimmed(environment[KEYS.companyId]);
  const projectId = trimmed(environment[KEYS.projectId]);
  const aggregateId = trimmed(environment[KEYS.aggregateId]);
  if (companyId === null || projectId === null || aggregateId === null) {
    return null;
  }
  const devActor = trimmed(environment[KEYS.actor]);
  return {
    endpoint,
    companyId,
    projectId,
    aggregateType: trimmed(environment[KEYS.aggregateType]) ?? "run",
    aggregateId,
    ...(devActor === null ? {} : { devActor }),
  };
}

function trimmed(value: string | undefined): string | null {
  if (typeof value !== "string") return null;
  const cut = value.trim();
  return cut === "" ? null : cut;
}

export interface LiveStreamOptions {
  readonly settings: LiveStreamSettings;
  /**
   * Identifies this browser to the server, which holds the durable cursor
   * against it. Stable across a reconnection and unique across tabs, or two
   * tabs would resume each other's position.
   */
  readonly consumerId: string;
}

/** Builds the office's client. Starting it is the caller's to do. */
export function liveStream(options: LiveStreamOptions): {
  client: NdjsonEventStreamClient;
  target: StreamTarget;
} {
  const target: StreamTarget = {
    companyId: options.settings.companyId,
    projectId: options.settings.projectId,
    aggregateType: options.settings.aggregateType,
    aggregateId: options.settings.aggregateId,
    consumerId: options.consumerId,
  };
  const actor = options.settings.devActor;
  const client = new NdjsonEventStreamClient({
    transport: new FetchStreamTransport({
      endpoint: options.settings.endpoint,
      ...(actor === undefined
        ? {}
        : {
            headers: {
              "x-openceo-actor": actor,
              "x-openceo-company": options.settings.companyId,
            },
          }),
    }),
    target,
  });
  return { client, target };
}
