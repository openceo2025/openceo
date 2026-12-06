/**
 * Whether what an employee said they wait for may be out of date
 * (ADR 0104, CO-108). An out-of-date wait is kept, shown as such, does not
 * say 社長の操作待ち, and does not call the owner. Only a note last written
 * over a month ago is removed by OpenCEO (ADR 0128, `expiredWaitNotes`).
 *
 * - `later`: a conversation or a work run of theirs started after they
 *   wrote it, and ended without their writing it again. Every conversation
 *   that ends with work open is to say what it waits for, so the newer one
 *   ending without it means the wait was not carried on. A colleague's
 *   question to them does not count: answering it is not their own work.
 * - `overdue`: the time they said they would look again passed an hour
 *   ago, and they have not said anything since.
 */

import type { TurnView } from "./types.ts";

/** How long after its next check a wait is still taken as it was said. */
export const WAIT_OVERDUE_MS = 60 * 60 * 1000;

export type WaitStale = "later" | "overdue";

export function waitStaleness(
  note: { readonly at: string; readonly nextCheck: string },
  turns: readonly (TurnView | null | undefined)[],
  now: Date,
): WaitStale | null {
  const noted = Date.parse(note.at);
  if (Number.isNaN(noted)) return null;
  for (const turn of turns) {
    if (!turn) continue;
    // A colleague's question to them, not work of their own.
    if (turn.from && !turn.projectId) continue;
    if (turn.status !== "completed" && turn.status !== "failed") continue;
    if (Date.parse(turn.startedAt) > noted) return "later";
  }
  // A next check already past when it was written says nothing of when.
  const next = Date.parse(note.nextCheck);
  if (
    !Number.isNaN(next) &&
    next > noted &&
    now.getTime() > next + WAIT_OVERDUE_MS
  )
    return "overdue";
  return null;
}

/**
 * How long a wait note is kept after it was last written (ADR 0128). The
 * owner said a month; a month is taken as 30 days. Writing it again starts
 * the count again.
 */
export const WAIT_KEPT_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Whose wait notes were last written over a month ago, to be removed
 * (ADR 0128). Exactly 30 days is kept. A note whose time does not read is
 * kept: nobody can say how old it is.
 */
export function expiredWaitNotes(
  notes: Readonly<Record<string, { readonly at: string }>>,
  now: Date,
): string[] {
  const expired: string[] = [];
  for (const [employeeId, note] of Object.entries(notes)) {
    const noted = Date.parse(note.at);
    if (Number.isNaN(noted)) continue;
    if (now.getTime() - noted > WAIT_KEPT_MS) expired.push(employeeId);
  }
  return expired;
}
