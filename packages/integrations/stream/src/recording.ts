import type {
  StreamOpenResult,
  StreamTarget,
  StreamTransport,
} from "./transport.ts";

/** One scripted connection: the lines it yields, then how it ends. */
export interface RecordedConnection {
  readonly lines: readonly string[];
  /**
   * What happens after the last line. `end` closes the body, which the client
   * reads as a dropped connection; `refuse` never opens at all.
   */
  readonly ending?: "end" | "refuse" | undefined;
  readonly refusal?:
    "NOT_AUTHORIZED" | "STREAM_UNAVAILABLE" | "CONNECTION_LOST" | undefined;
  /** Throws part-way through, the way a socket dies mid-line. */
  readonly failAfter?: number | undefined;
}

export interface RecordingStreamTransportOptions {
  /** One entry per `open`. Once they run out, opening fails. */
  readonly connections: readonly RecordedConnection[];
}

/**
 * A transport that replays a script.
 *
 * It is not a simplified stand-in: it delivers duplicates, gaps, unreadable
 * lines, and mid-stream deaths, because those are what an at-least-once stream
 * over a real network delivers. A double that only produced well-formed events
 * in order would let the client be written as though none of that happens
 * (INV-018).
 */
export class RecordingStreamTransport implements StreamTransport {
  readonly #connections: readonly RecordedConnection[];
  readonly opened: StreamTarget[] = [];
  #calls = 0;

  constructor(options: RecordingStreamTransportOptions) {
    if (options.connections.length === 0) {
      throw new Error("A recording transport needs at least one connection.");
    }
    this.#connections = options.connections;
  }

  /** How many times a caller asked to open, including refusals. */
  get attempts(): number {
    return this.#calls;
  }

  async open(target: StreamTarget): Promise<StreamOpenResult> {
    this.opened.push(target);
    const recorded = this.#connections[this.#calls];
    this.#calls += 1;
    if (recorded === undefined) {
      // A script that repeated its last entry would let a client that never
      // gives up look like one that does. Running out is an answer.
      return { kind: "failed", reason: "STREAM_UNAVAILABLE" };
    }
    if (recorded.ending === "refuse") {
      return {
        kind: "failed",
        reason: recorded.refusal ?? "STREAM_UNAVAILABLE",
      };
    }

    let closed = false;
    return {
      kind: "opened",
      connection: {
        lines: async function* () {
          let written = 0;
          for (const line of recorded.lines) {
            if (closed) return;
            if (
              recorded.failAfter !== undefined &&
              written === recorded.failAfter
            ) {
              throw new Error("recorded connection died");
            }
            written += 1;
            yield line;
          }
          if (
            recorded.failAfter !== undefined &&
            written === recorded.failAfter
          ) {
            throw new Error("recorded connection died");
          }
        },
        close: () => {
          closed = true;
        },
      },
    };
  }
}

/** Writes one server frame as the line the route would have written. */
export function frameLine(frame: Readonly<Record<string, unknown>>): string {
  return JSON.stringify(frame);
}
