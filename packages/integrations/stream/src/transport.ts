import type { StreamFailureCode } from "./port.ts";

/**
 * Which stream to open.
 *
 * Every field the `/v1/events` route demands, because an aggregate identifier
 * alone is not a tenant boundary. `consumerId` is what makes a reconnection a
 * resumption: the server keeps the durable cursor against it, so this client
 * never asks to be sent history it already has.
 */
export interface StreamTarget {
  readonly companyId: string;
  readonly projectId: string;
  readonly aggregateType: string;
  readonly aggregateId: string;
  /** Stable per browser session; the server scopes it to the actor. */
  readonly consumerId: string;
}

/** One open connection, as a sequence of NDJSON lines. */
export interface StreamConnection {
  /** Yields one complete line per iteration, without the newline. */
  lines(): AsyncIterable<string>;
  /** Stops the connection. Safe to call twice. */
  close(): void;
}

export type StreamOpenResult =
  | { readonly kind: "opened"; readonly connection: StreamConnection }
  | { readonly kind: "failed"; readonly reason: StreamFailureCode };

/**
 * The smallest transport-shaped port the client needs.
 *
 * It exists so the client can be tested without a socket. Everything the
 * client decides — resuming, deduplicating, giving up — happens above this
 * line, so a recording transport exercises the real decisions rather than a
 * simplified copy of them (INV-018).
 */
export interface StreamTransport {
  open(target: StreamTarget): Promise<StreamOpenResult>;
}

export interface FetchStreamTransportOptions {
  /**
   * Where `/v1/events` lives: an origin, an origin with a prefix, or a
   * same-origin path such as `/api/control`. The path and query are built
   * here so a caller cannot smuggle a credential into the URL.
   */
  readonly endpoint: string;
  /**
   * Headers sent with the request. Credentials belong here and only here: a
   * query string is logged by every proxy it passes through.
   */
  readonly headers?: Readonly<Record<string, string>> | undefined;
  /** Injected so a test can drive this class without a global. */
  readonly fetch?: typeof globalThis.fetch | undefined;
}

/**
 * Reads the NDJSON stream over HTTP.
 *
 * This is the one place in the repository where the browser touches the
 * network for the office, which is why it is here and not in `apps/web`
 * (ADR 0039). It decides nothing about what the office shows: it hands lines
 * up and lets the client read them.
 */
export class FetchStreamTransport implements StreamTransport {
  readonly #endpoint: string;
  readonly #headers: Readonly<Record<string, string>>;
  readonly #fetch: typeof globalThis.fetch;

  constructor(options: FetchStreamTransportOptions) {
    this.#endpoint = options.endpoint.replace(/\/+$/, "");
    this.#headers = options.headers ?? {};
    const given = options.fetch ?? globalThis.fetch;
    if (typeof given !== "function") {
      throw new Error(
        "FetchStreamTransport needs a fetch implementation; this runtime has none.",
      );
    }
    // Bound, because a browser's `fetch` refuses to run with any receiver but
    // the window. Held as a field and called as `this.#fetch(...)`, an unbound
    // one throws "Illegal invocation" — which this class would then report as
    // a lost connection, and the office would sit there reconnecting forever
    // against a server that was answering fine.
    this.#fetch = (input, init) => given.call(globalThis, input, init);
  }

  async open(target: StreamTarget): Promise<StreamOpenResult> {
    // Built as a string rather than through `URL`, because a same-origin
    // endpoint has no origin to parse and the browser resolves it itself.
    const query = new URLSearchParams({
      companyId: target.companyId,
      projectId: target.projectId,
      aggregateType: target.aggregateType,
      aggregateId: target.aggregateId,
      consumerId: target.consumerId,
    });
    const url = `${this.#endpoint}/v1/events?${query.toString()}`;

    const controller = new AbortController();
    let response: Response;
    try {
      response = await this.#fetch(url, {
        method: "GET",
        headers: { accept: "application/x-ndjson", ...this.#headers },
        signal: controller.signal,
        cache: "no-store",
      });
    } catch {
      // Deliberately not reporting the thrown value. A fetch failure message
      // names the URL, and the URL names the tenant (INV-016).
      return { kind: "failed", reason: "CONNECTION_LOST" };
    }

    if (response.status === 401 || response.status === 403) {
      controller.abort();
      return { kind: "failed", reason: "NOT_AUTHORIZED" };
    }
    if (!response.ok || response.body === null) {
      controller.abort();
      return { kind: "failed", reason: "STREAM_UNAVAILABLE" };
    }

    const body = response.body;
    let closed = false;
    return {
      kind: "opened",
      connection: {
        lines: () => readLines(body),
        close: () => {
          if (closed) return;
          closed = true;
          controller.abort();
        },
      },
    };
  }
}

/**
 * Splits a byte stream into complete lines.
 *
 * A chunk boundary lands anywhere, including the middle of a multi-byte
 * character, so decoding is streaming rather than per chunk. A trailing
 * fragment with no newline is discarded: it is half an event, and half an
 * event is not a fact.
 */
async function* readLines(
  body: ReadableStream<Uint8Array>,
): AsyncIterable<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let held = "";
  try {
    for (;;) {
      const step = await reader.read();
      if (step.done) break;
      held += decoder.decode(step.value, { stream: true });
      let cut = held.indexOf("\n");
      while (cut >= 0) {
        const line = held.slice(0, cut);
        held = held.slice(cut + 1);
        if (line.trim() !== "") yield line;
        cut = held.indexOf("\n");
      }
    }
  } finally {
    reader.releaseLock();
  }
}
