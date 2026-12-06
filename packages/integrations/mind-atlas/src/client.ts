import { decodeRuntimeEvent } from "@openceo/contracts";

import {
  HANDED_OFF_STATUSES,
  RunTranslation,
  TERMINAL_STATUSES,
  readManifest,
} from "./mapping.ts";
import type { RunManifest } from "./mapping.ts";
import type {
  EventDelivery,
  ObservedEmployment,
  OverlayStatus,
} from "./port.ts";
import type { MindAtlasFailureCode, MindAtlasTransport } from "./transport.ts";

export interface MindAtlasOverlayOptions {
  readonly transport: MindAtlasTransport;
  /** How often the run list is read again. */
  readonly pollMilliseconds?: number | undefined;
  /** How many of the newest runs are shown. */
  readonly runLimit?: number | undefined;
  /**
   * How many runs are read at once. A browser holds only a few connections
   * per host, and a run still in progress holds one for as long as it runs;
   * leaving headroom is what keeps the run list itself readable.
   */
  readonly concurrency?: number | undefined;
  readonly setTimeout?: ((run: () => void, ms: number) => unknown) | undefined;
  readonly clearTimeout?: ((handle: unknown) => void) | undefined;
}

interface Followed {
  translation: RunTranslation;
  manifest: RunManifest;
  following: boolean;
  done: boolean;
}

/** Consecutive failures after which the office is told it is offline. */
const OFFLINE_AFTER = 3;

/**
 * Mind Atlas's runs, delivered to the office as runtime events.
 *
 * It reads the run list, follows each run's event stream, translates what it
 * reads, and hands the office decoded deliveries through the same port every
 * other source uses. It never writes: the transport it holds has no way to
 * (ADR 0044). If Mind Atlas is not running it says so and keeps looking, so
 * starting Mind Atlas later is enough for the office to fill.
 */
export class MindAtlasOverlayClient {
  readonly #transport: MindAtlasTransport;
  readonly #poll: number;
  readonly #limit: number;
  readonly #concurrency: number;
  readonly #setTimeout: (run: () => void, ms: number) => unknown;
  readonly #clearTimeout: (handle: unknown) => void;

  readonly #listeners = new Set<(delivery: EventDelivery) => void>();
  readonly #watchers = new Set<(status: OverlayStatus) => void>();
  readonly #rosterWatchers = new Set<
    (roster: readonly ObservedEmployment[]) => void
  >();
  readonly #cursors = new Map<string, number>();
  readonly #seen = new Set<string>();
  readonly #runs = new Map<string, Followed>();
  readonly #queue: string[] = [];
  readonly #roster = new Map<string, ObservedEmployment>();
  /** How to close each stream being read, so stopping closes them all. */
  readonly #closers = new Map<string, () => void>();

  #status: OverlayStatus = { kind: "connecting", attempt: 0 };
  #failures = 0;
  #active = 0;
  #handedOff = 0;
  #timer: unknown = null;
  #stopped = false;
  #started = false;

  constructor(options: MindAtlasOverlayOptions) {
    this.#transport = options.transport;
    this.#poll = options.pollMilliseconds ?? 4_000;
    this.#limit = options.runLimit ?? 50;
    this.#concurrency = Math.max(1, options.concurrency ?? 3);
    this.#setTimeout =
      options.setTimeout ??
      ((run, ms) => globalThis.setTimeout(run, ms) as unknown);
    this.#clearTimeout =
      options.clearTimeout ??
      ((handle) => {
        globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>);
      });
  }

  subscribe(listener: (delivery: EventDelivery) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  watch(watcher: (status: OverlayStatus) => void): () => void {
    this.#watchers.add(watcher);
    watcher(this.#status);
    return () => {
      this.#watchers.delete(watcher);
    };
  }

  /** Told the full roster whenever somebody new is seen or changes effort. */
  watchEmployments(
    watcher: (roster: readonly ObservedEmployment[]) => void,
  ): () => void {
    this.#rosterWatchers.add(watcher);
    watcher([...this.#roster.values()]);
    return () => {
      this.#rosterWatchers.delete(watcher);
    };
  }

  cursor(aggregateId: string): number {
    return this.#cursors.get(aggregateId) ?? 0;
  }

  /** Runs handed to a native application, which the office does not draw. */
  get handedOff(): number {
    return this.#handedOff;
  }

  start(): void {
    if (this.#stopped || this.#started) return;
    this.#started = true;
    void this.#tick();
  }

  stop(): void {
    this.#stopped = true;
    if (this.#timer !== null) {
      this.#clearTimeout(this.#timer);
      this.#timer = null;
    }
    for (const close of this.#closers.values()) close();
    this.#queue.length = 0;
  }

  async #tick(): Promise<void> {
    if (this.#stopped) return;
    await this.#refresh();
    if (this.#stopped) return;
    this.#timer = this.#setTimeout(() => {
      this.#timer = null;
      void this.#tick();
    }, this.#poll);
  }

  async #refresh(): Promise<void> {
    const listed = await this.#transport.listRuns(this.#limit);
    if (this.#stopped) return;
    if (listed.kind === "failed") {
      this.#fail(listed.reason);
      return;
    }
    this.#failures = 0;
    if (this.#status.kind !== "connected")
      this.#announce({ kind: "connected" });

    const manifests = listed.runs
      .map(readManifest)
      .filter((one): one is RunManifest => one !== null);

    let handedOff = 0;
    let rosterChanged = false;
    // Oldest first, so seats are handed out in the order people started work.
    for (const manifest of [...manifests].reverse()) {
      if (HANDED_OFF_STATUSES.has(manifest.status)) {
        handedOff += 1;
        continue;
      }
      const known = this.#runs.get(manifest.runId);
      if (known === undefined) {
        const translation = new RunTranslation(manifest);
        this.#runs.set(manifest.runId, {
          translation,
          manifest,
          following: false,
          done: false,
        });
        rosterChanged = this.#enrol(translation, manifest) || rosterChanged;
        this.#enqueue(manifest.runId, !TERMINAL_STATUSES.has(manifest.status));
      } else if (!known.done && !known.following) {
        // Dropped before it finished: pick it up again from where it stopped.
        known.manifest = manifest;
        this.#enqueue(manifest.runId, true);
      }
    }
    this.#handedOff = handedOff;
    if (rosterChanged) this.#announceRoster();
    this.#drain();
  }

  /** Records who a run belongs to. Returns whether the roster changed. */
  #enrol(translation: RunTranslation, manifest: RunManifest): boolean {
    const employment = translation.employment;
    const held = this.#roster.get(employment.employmentId);
    if (held === undefined) {
      this.#roster.set(employment.employmentId, employment);
      return true;
    }
    // Runs are enrolled oldest first, so the effort that stays is the latest
    // one somebody was set to.
    if (manifest.effort !== "" && held.effort !== employment.effort) {
      this.#roster.set(employment.employmentId, employment);
      return true;
    }
    return false;
  }

  #enqueue(runId: string, urgent: boolean): void {
    if (this.#queue.includes(runId)) return;
    // Work in progress goes to the front: it is what somebody opened the
    // office to watch, and history can wait a poll.
    if (urgent) this.#queue.unshift(runId);
    else this.#queue.push(runId);
  }

  #drain(): void {
    while (
      !this.#stopped &&
      this.#active < this.#concurrency &&
      this.#queue.length > 0
    ) {
      const runId = this.#queue.shift();
      if (runId === undefined) break;
      const followed = this.#runs.get(runId);
      if (!followed || followed.done || followed.following) continue;
      this.#active += 1;
      followed.following = true;
      void this.#follow(runId, followed.translation)
        .then((outcome) => {
          // Settled here, synchronously, from what the follow reported. The
          // follow itself awaits, and must not write shared state across it.
          if (outcome !== "dropped") followed.done = true;
        })
        .finally(() => {
          followed.following = false;
          this.#active -= 1;
          this.#drain();
        });
    }
  }

  /**
   * Reads one run's stream until it ends or drops, and says which.
   *
   * It returns the outcome rather than recording it, so nothing shared is
   * written after an await from a view of the run that may have gone stale.
   */
  async #follow(
    runId: string,
    translation: RunTranslation,
  ): Promise<"finished" | "dropped" | "unknown"> {
    const opened = await this.#transport.openEvents(
      runId,
      translation.sourceCursor,
    );
    if (opened.kind === "failed") {
      return opened.reason === "RUN_UNKNOWN" ? "unknown" : "dropped";
    }
    this.#closers.set(runId, () => opened.connection.close());
    try {
      for await (const frame of opened.connection.frames()) {
        if (this.#stopped) break;
        if (frame.event === "end") {
          // Mind Atlas says the run has ended, and with which status. When its
          // journal carried no terminal event, this is what finishes it.
          const ending = endingOf(frame.data);
          const envelope = ending === null ? null : translation.finish(ending);
          if (envelope !== null) this.#deliver(envelope);
          return "finished";
        }
        if (frame.event !== "run") continue;
        let event: unknown;
        try {
          event = JSON.parse(frame.data);
        } catch {
          continue;
        }
        if (typeof event !== "object" || event === null) continue;
        const envelope = translation.translate(
          event as Record<string, unknown>,
        );
        if (envelope !== null) this.#deliver(envelope);
      }
    } catch {
      // The connection died. The next poll resumes from the source cursor.
    } finally {
      opened.connection.close();
      this.#closers.delete(runId);
    }
    return translation.finished ? "finished" : "dropped";
  }

  #deliver(envelope: Readonly<Record<string, unknown>>): void {
    const decoded = decodeRuntimeEvent(envelope);
    if (decoded.kind === "event") {
      if (this.#seen.has(decoded.event.eventId)) return;
      this.#seen.add(decoded.event.eventId);
      const held = this.cursor(decoded.event.aggregateId);
      if (decoded.event.sequence === held + 1) {
        this.#cursors.set(decoded.event.aggregateId, decoded.event.sequence);
      }
      this.#emit({ kind: "event", event: decoded.event });
      return;
    }
    // A translation this build produced and cannot read is a bug here, not
    // in Mind Atlas. Delivered as a diagnostic so the office shows it.
    if (decoded.kind === "unknown_event_type") {
      this.#emit({
        kind: "unknown_type",
        envelope: decoded.envelope,
        diagnostic: decoded.diagnostic,
      });
      return;
    }
    this.#emit({ kind: "undecodable", diagnostic: decoded.diagnostic });
  }

  #fail(reason: MindAtlasFailureCode): void {
    this.#failures += 1;
    this.#announce(
      this.#failures >= OFFLINE_AFTER
        ? { kind: "offline", reason }
        : { kind: "reconnecting", attempt: this.#failures, reason },
    );
  }

  #emit(delivery: EventDelivery): void {
    for (const listener of this.#listeners) listener(delivery);
  }

  #announce(status: OverlayStatus): void {
    this.#status = status;
    for (const watcher of this.#watchers) watcher(status);
  }

  #announceRoster(): void {
    const roster = [...this.#roster.values()];
    for (const watcher of this.#rosterWatchers) watcher(roster);
  }
}

/** The status a closing frame states, or null when it states none. */
function endingOf(data: string): string | null {
  try {
    const value = JSON.parse(data) as { status?: unknown };
    return typeof value.status === "string" ? value.status : null;
  } catch {
    return null;
  }
}
