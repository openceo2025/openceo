/**
 * Calls the owner when something waits for them, and again until it is
 * answered (ADR 0102). Runs in the OpenCEO server process, so a call goes
 * out whether or not any browser has the office open.
 */

import {
  calledSoFar,
  noteFor,
  reminderMinutes,
  type AttentionCall,
  type AttentionNote,
} from "./attention.ts";
import type { AttentionChannel } from "./attention-channels.ts";

interface Called {
  readonly first: number;
  /** How many calls were made. */
  sent: number;
}

export class AttentionWatch {
  private readonly calls: () => Promise<readonly AttentionCall[]>;
  private readonly channels: () => Promise<readonly AttentionChannel[]>;
  private readonly settle: (live: ReadonlySet<string>) => Promise<void>;
  private readonly now: () => number;
  private readonly failed: (error: unknown) => void;
  private readonly called = new Map<string, Called>();
  private started = false;
  private ticking = false;

  constructor(options: {
    readonly calls: () => Promise<readonly AttentionCall[]>;
    /** The channels to use now: the owner turns them on and off. */
    readonly channels: () => Promise<readonly AttentionChannel[]>;
    /**
     * After every look, with the calls still waiting: what a channel held
     * back and is now due goes out (CO-113).
     */
    readonly settle?: (live: ReadonlySet<string>) => Promise<void>;
    readonly now?: () => number;
    /** A channel that failed; the others are still used. */
    readonly failed?: (error: unknown) => void;
  }) {
    this.calls = options.calls;
    this.channels = options.channels;
    this.settle = options.settle ?? (() => Promise.resolve());
    this.now = options.now ?? (() => Date.now());
    this.failed = options.failed ?? (() => undefined);
  }

  /**
   * Looks once: calls what is new, calls again what is due, and forgets
   * what was answered. The first look only notes what already waits, so a
   * restart does not call everything at once; what is urgent, or waits for
   * an answer, is still called again when its next call is due — counted
   * from when it began to wait, where that is known (CO-128).
   */
  async tick(): Promise<readonly AttentionNote[]> {
    if (this.ticking) return [];
    this.ticking = true;
    try {
      const now = this.now();
      const calls = await this.calls();
      const live = new Set(calls.map((one) => one.key));
      for (const key of [...this.called.keys()]) {
        if (!live.has(key)) this.called.delete(key);
      }
      const first = !this.started;
      this.started = true;
      const due: AttentionNote[] = [];
      for (const call of calls) {
        const known = this.called.get(call.key);
        if (!known) {
          this.called.set(
            call.key,
            first ? calledSoFar(call, now) : { first: now, sent: 1 },
          );
          if (!first) due.push(noteFor(call, 1));
          continue;
        }
        const at = reminderMinutes(call)[known.sent];
        if (at !== undefined && now - known.first >= at * 60_000) {
          known.sent += 1;
          due.push(noteFor(call, known.sent));
        }
      }
      if (due.length > 0) {
        const channels = await this.channels();
        for (const note of due) {
          for (const channel of channels) {
            await channel.send(note).catch(this.failed);
          }
        }
      }
      await this.settle(live).catch(this.failed);
      return due;
    } finally {
      this.ticking = false;
    }
  }

  /** Looks every `ms` until the process ends. */
  start(ms = 15_000): void {
    const timer = setInterval(() => {
      void this.tick().catch(this.failed);
    }, ms);
    (timer as { unref?: () => void }).unref?.();
    const soon = setTimeout(() => {
      void this.tick().catch(this.failed);
    }, 2000);
    (soon as { unref?: () => void }).unref?.();
  }
}
