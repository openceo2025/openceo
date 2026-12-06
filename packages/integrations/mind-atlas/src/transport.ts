import { SseReader } from "./sse.ts";
import type { SseFrame } from "./sse.ts";

/**
 * How the overlay reaches Mind Atlas, and the only two things it may ask.
 *
 * Both are GET. There is no method on this port that could start, stop,
 * approve, or acknowledge anything, so no caller of it can — the read-only
 * promise is a property of the interface rather than of a caller's discipline
 * (ADR 0044). Acknowledging a run in particular is left alone: reading a run
 * here must never clear the completion notice the owner sees in Mind Atlas.
 */

export type MindAtlasFailureCode =
  "BRIDGE_UNREACHABLE" | "BRIDGE_REFUSED" | "RUN_UNKNOWN" | "UNREADABLE";

export type ListResult =
  | {
      readonly kind: "listed";
      readonly runs: readonly Readonly<Record<string, unknown>>[];
    }
  | { readonly kind: "failed"; readonly reason: MindAtlasFailureCode };

export interface EventsConnection {
  frames(): AsyncIterable<SseFrame>;
  close(): void;
}

export type OpenResult =
  | { readonly kind: "opened"; readonly connection: EventsConnection }
  | { readonly kind: "failed"; readonly reason: MindAtlasFailureCode };

export interface MindAtlasTransport {
  /** The most recent runs, newest first. */
  listRuns(limit: number): Promise<ListResult>;
  /** One run's events after `since`, replayed and then followed. */
  openEvents(runId: string, since: number): Promise<OpenResult>;
}

/**
 * The run identifiers Mind Atlas's own route accepts.
 *
 * Checked before a path is built, so an identifier from a list response cannot
 * become `../ack` on the way out.
 */
const RUN_ID = /^[A-Za-z0-9-]{6,80}$/;

export function isMindAtlasRunId(value: unknown): value is string {
  return typeof value === "string" && RUN_ID.test(value);
}

export interface FetchMindAtlasTransportOptions {
  /**
   * Where Mind Atlas's `/api` is reached from the browser: in practice the
   * same-origin proxy, such as `/api/mind-atlas`. Mind Atlas answers other
   * origins with a CORS policy that names only its own page, and widening that
   * would mean changing Mind Atlas.
   */
  readonly endpoint: string;
  readonly fetch?: typeof globalThis.fetch | undefined;
}

export class FetchMindAtlasTransport implements MindAtlasTransport {
  readonly #endpoint: string;
  readonly #fetch: typeof globalThis.fetch;

  constructor(options: FetchMindAtlasTransportOptions) {
    this.#endpoint = options.endpoint.replace(/\/+$/, "");
    const given = options.fetch ?? globalThis.fetch;
    if (typeof given !== "function") {
      throw new Error(
        "FetchMindAtlasTransport needs a fetch implementation; this runtime has none.",
      );
    }
    // Bound to the global: a browser's fetch refuses any other receiver.
    this.#fetch = (input, init) => given.call(globalThis, input, init);
  }

  async listRuns(limit: number): Promise<ListResult> {
    const bounded = Math.max(1, Math.min(200, Math.floor(limit)));
    let response: Response;
    try {
      response = await this.#fetch(
        `${this.#endpoint}/agent-runs?limit=${String(bounded)}`,
        { method: "GET", cache: "no-store" },
      );
    } catch {
      return { kind: "failed", reason: "BRIDGE_UNREACHABLE" };
    }
    if (!response.ok) {
      return {
        kind: "failed",
        reason:
          response.status >= 500 ? "BRIDGE_UNREACHABLE" : "BRIDGE_REFUSED",
      };
    }
    try {
      const body = (await response.json()) as { runs?: unknown };
      const runs = Array.isArray(body.runs)
        ? body.runs.filter(
            (one): one is Record<string, unknown> =>
              typeof one === "object" && one !== null,
          )
        : null;
      return runs === null
        ? { kind: "failed", reason: "UNREADABLE" }
        : { kind: "listed", runs };
    } catch {
      return { kind: "failed", reason: "UNREADABLE" };
    }
  }

  async openEvents(runId: string, since: number): Promise<OpenResult> {
    if (!isMindAtlasRunId(runId)) {
      return { kind: "failed", reason: "RUN_UNKNOWN" };
    }
    const from = Math.max(0, Math.floor(since));
    const controller = new AbortController();
    let response: Response;
    try {
      response = await this.#fetch(
        `${this.#endpoint}/agent-runs/${runId}/events?since=${String(from)}`,
        {
          method: "GET",
          headers: { accept: "text/event-stream" },
          cache: "no-store",
          signal: controller.signal,
        },
      );
    } catch {
      return { kind: "failed", reason: "BRIDGE_UNREACHABLE" };
    }
    if (response.status === 404) {
      controller.abort();
      return { kind: "failed", reason: "RUN_UNKNOWN" };
    }
    if (!response.ok || response.body === null) {
      controller.abort();
      return { kind: "failed", reason: "BRIDGE_UNREACHABLE" };
    }

    const body = response.body;
    let closed = false;
    return {
      kind: "opened",
      connection: {
        frames: () => readFrames(body),
        close: () => {
          if (closed) return;
          closed = true;
          controller.abort();
        },
      },
    };
  }
}

async function* readFrames(
  body: ReadableStream<Uint8Array>,
): AsyncIterable<SseFrame> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const sse = new SseReader();
  try {
    for (;;) {
      const step = await reader.read();
      if (step.done) break;
      for (const frame of sse.push(
        decoder.decode(step.value, { stream: true }),
      )) {
        yield frame;
      }
    }
  } finally {
    reader.releaseLock();
  }
}
