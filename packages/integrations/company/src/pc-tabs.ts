/**
 * The office tabs on this PC that show notifications themselves (CO-076,
 * CO-106). While one is open, OpenCEO leaves calling the owner to it: its
 * own notification, touched, brings that same tab back, where a Windows
 * notification from this process would make Windows open a new tab.
 *
 * Each tab says so with every look it takes, under an id of its own. A tab
 * in the background is woken by Chrome only about once a minute, so a tab
 * counts as open for a while after its last look; one that is closed says
 * so on its way out and stops counting at once.
 *
 * Leaving a call to a tab is not the end of it (CO-113): the tab says what
 * became of each call, and a call no tab answers for goes out as a Windows
 * notification after all, so that a call is never lost in silence.
 */

import type { AttentionChannel } from "./attention-channels.ts";
import type { AttentionNote } from "./attention.ts";

/** How long a tab counts as open after its last look. */
export const PC_TAB_MS = 150_000;

/**
 * How long a tab has to answer for a first call. The server hands a call
 * over within 15 seconds of it being there, and a background tab sees it
 * within a minute of that, at worst.
 */
export const TAB_NOTICE_MS = 90_000;

/**
 * How long a tab has to answer for a reminder. The tab keeps its own plan,
 * which may start a minute after the server's, and it may be woken a minute
 * after that.
 */
export const TAB_REMINDER_NOTICE_MS = 150_000;

/**
 * How long before the server hands a call over a tab's answer still counts:
 * a tab that looks often tells the owner before the server's next look.
 */
const NOTICE_EARLY_MS = 60_000;

/**
 * What became of a call at a tab. `shown` is that the browser took the
 * notification: whether Windows then shows it, no browser can say.
 * `in-front` is that the owner is looking at the office, which says it.
 */
export type TabNotice = "shown" | "in-front" | "failed";

/** Why a call left to a tab goes out as a Windows notification after all. */
export type OverdueReason = "failed" | "silent" | "closed";

const KEY_LENGTH = 200;
const REASON_LENGTH = 120;

/** What a tab said, checked: null for anything else. */
export function tabNoticeFrom(body: unknown): {
  readonly call: string;
  readonly outcome: TabNotice;
  readonly reason: string;
} | null {
  if (!body || typeof body !== "object") return null;
  const { call, outcome, reason } = body as Record<string, unknown>;
  if (typeof call !== "string" || !call || call.length > KEY_LENGTH)
    return null;
  if (outcome !== "shown" && outcome !== "in-front" && outcome !== "failed")
    return null;
  return {
    call,
    outcome,
    reason:
      typeof reason === "string"
        ? // eslint-disable-next-line no-control-regex
          reason.replace(/[\u0000-\u001f]+/gu, " ").slice(0, REASON_LENGTH)
        : "",
  };
}

export class PcTabs {
  private readonly seen = new Map<string, number>();
  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  /** A tab that notifies looked. "" is a tab that gave no id. */
  look(tab: string): void {
    this.seen.set(tab.slice(0, 64), this.now());
  }

  /** A tab was closed or stopped notifying. */
  leave(tab: string): void {
    this.seen.delete(tab.slice(0, 64));
  }

  /** Whether a tab that notifies is open on this PC now. */
  open(): boolean {
    const now = this.now();
    for (const [tab, at] of this.seen) {
      if (now - at <= PC_TAB_MS) return true;
      this.seen.delete(tab);
    }
    return false;
  }
}

/**
 * The calls left to the tabs, until a tab answers for them or their time is
 * up (CO-113). By the call's key and the time, not by how many calls were
 * made: a tab counts its own, and starts again when it is reloaded.
 */
export class CallsLeftToTabs {
  private readonly held = new Map<
    string,
    { readonly note: AttentionNote; readonly since: number }
  >();
  private readonly notices = new Map<
    string,
    { readonly outcome: TabNotice; readonly at: number }
  >();
  private readonly tabs: PcTabs;
  private readonly now: () => number;

  constructor(tabs: PcTabs, now: () => number = Date.now) {
    this.tabs = tabs;
    this.now = now;
  }

  /** The server would call now, and leaves it to the tabs. */
  hold(note: AttentionNote): void {
    this.held.set(note.key, { note, since: this.now() });
  }

  /**
   * A tab says what became of a call. With two tabs, the one that told the
   * owner is not undone by the other that could not.
   */
  notice(call: string, outcome: TabNotice): void {
    const now = this.now();
    const known = this.notices.get(call);
    if (
      outcome === "failed" &&
      known &&
      known.outcome !== "failed" &&
      now - known.at < NOTICE_EARLY_MS
    )
      return;
    this.notices.set(call, { outcome, at: now });
  }

  /**
   * The calls no tab will tell the owner of, each once. What was answered
   * meanwhile (`live` no longer has it) is forgotten.
   */
  overdue(
    live: ReadonlySet<string>,
  ): readonly { note: AttentionNote; why: OverdueReason }[] {
    const now = this.now();
    for (const [call, notice] of this.notices) {
      // Kept a while though not live: a tab may see a call before the server.
      if (!live.has(call) && now - notice.at > NOTICE_EARLY_MS)
        this.notices.delete(call);
    }
    const due: { note: AttentionNote; why: OverdueReason }[] = [];
    for (const [call, { note, since }] of this.held) {
      if (!live.has(call)) {
        this.held.delete(call);
        continue;
      }
      const notice = this.notices.get(call);
      const said =
        notice && notice.at >= since - NOTICE_EARLY_MS ? notice : null;
      if (said && said.outcome !== "failed") {
        this.held.delete(call);
        continue;
      }
      const why: OverdueReason | null = said
        ? "failed"
        : !this.tabs.open()
          ? "closed"
          : now - since >=
              (note.count > 1 ? TAB_REMINDER_NOTICE_MS : TAB_NOTICE_MS)
            ? "silent"
            : null;
      if (!why) continue;
      this.held.delete(call);
      due.push({ note, why });
    }
    return due;
  }
}

/**
 * The PC's channel: a Windows notification, unless a tab that notifies is
 * open, which is then left to call first (CO-076, CO-113).
 */
export function pcChannel(
  toast: AttentionChannel,
  tabs: PcTabs,
  calls: CallsLeftToTabs,
): AttentionChannel {
  return {
    name: toast.name,
    send: async (note) => {
      if (tabs.open()) calls.hold(note);
      else await toast.send(note);
    },
  };
}
