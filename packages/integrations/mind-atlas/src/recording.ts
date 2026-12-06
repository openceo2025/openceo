import type { SseFrame } from "./sse.ts";
import type {
  ListResult,
  MindAtlasTransport,
  OpenResult,
} from "./transport.ts";

/**
 * Mind Atlas, played back from a script.
 *
 * The runs and events here are shaped like the bridge's — manifests, a
 * `manifest` frame first, `run` frames with sequences, an `end` frame for a
 * finished run — but contain no real prompt, answer, or path. It records every
 * request it was asked for, so a test can assert that the overlay only ever
 * asked to read (INV-018, ADR 0044).
 */

export interface RecordedRun {
  readonly manifest: Readonly<Record<string, unknown>>;
  readonly events: readonly Readonly<Record<string, unknown>>[];
  /** Whether the stream ends after the events, as a finished run's does. */
  readonly ends?: boolean | undefined;
}

export interface RecordingMindAtlasTransportOptions {
  runs: RecordedRun[];
  /** Every `listRuns` call fails with this code instead, when set. */
  unreachable?: boolean | undefined;
}

export class RecordingMindAtlasTransport implements MindAtlasTransport {
  readonly #options: RecordingMindAtlasTransportOptions;
  readonly requests: string[] = [];

  constructor(options: RecordingMindAtlasTransportOptions) {
    this.#options = options;
  }

  /** Replaces or adds runs, the way a bridge gains new work between polls. */
  setRuns(runs: RecordedRun[]): void {
    this.#options.runs = runs;
  }

  setUnreachable(unreachable: boolean): void {
    this.#options.unreachable = unreachable;
  }

  async listRuns(limit: number): Promise<ListResult> {
    this.requests.push(`GET /agent-runs?limit=${String(limit)}`);
    if (this.#options.unreachable) {
      return { kind: "failed", reason: "BRIDGE_UNREACHABLE" };
    }
    return {
      kind: "listed",
      runs: this.#options.runs.slice(0, limit).map((run) => run.manifest),
    };
  }

  async openEvents(runId: string, since: number): Promise<OpenResult> {
    this.requests.push(
      `GET /agent-runs/${runId}/events?since=${String(since)}`,
    );
    if (this.#options.unreachable) {
      return { kind: "failed", reason: "BRIDGE_UNREACHABLE" };
    }
    const run = this.#options.runs.find(
      (one) => one.manifest["runId"] === runId,
    );
    if (run === undefined) return { kind: "failed", reason: "RUN_UNKNOWN" };

    const frames: SseFrame[] = [
      { event: "manifest", id: null, data: JSON.stringify(run.manifest) },
      ...run.events
        .filter((event) => Number(event["sequence"]) > since)
        .map((event) => ({
          event: "run",
          id: String(event["sequence"]),
          data: JSON.stringify(event),
        })),
    ];
    if (run.ends) {
      frames.push({
        event: "end",
        id: null,
        data: JSON.stringify({ runId, status: run.manifest["status"] }),
      });
    }

    let closed = false;
    return {
      kind: "opened",
      connection: {
        frames: async function* () {
          for (const frame of frames) {
            if (closed) return;
            yield frame;
          }
        },
        close: () => {
          closed = true;
        },
      },
    };
  }
}
