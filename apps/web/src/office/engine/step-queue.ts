import { whereabouts, type Whereabouts } from "./places.ts";

/**
 * The steps one employee's run took, shown one at a time (CO-008).
 *
 * The company is read every second or so, and a run can reach for three
 * tools in that time. Showing only the newest step would skip the others, and
 * the owner would never see the shelf somebody visited between two reads. So
 * every step the company hands over is queued, in order, and each one is
 * shown until the employee has stood at its place for a moment.
 *
 * Every step still comes from a delivered event (INV-002): the queue changes
 * when a step is shown, never whether it happened.
 *
 * Pure: the time is passed in, so a test runs it without a clock.
 */

/** How long somebody stays at a place once there, before the next step. */
export const DWELL_SECONDS = 1.5;
/** The longest a step is held when the walk there has not finished. */
export const MAX_HOLD_SECONDS = 6;
/** Steps waiting their turn beyond this are dropped, oldest first. */
export const MAX_PENDING = 6;
/** How many step identifiers are remembered, to recognise a repeat. */
const MAX_SEEN = 200;

interface Shown {
  readonly key: string;
  readonly where: Whereabouts;
  readonly since: number;
  arrivedAt: number | null;
}

export class StepQueue {
  #shown: Shown | null = null;
  readonly #pending: { key: string; where: Whereabouts }[] = [];
  readonly #seen: string[] = [];

  /**
   * Takes what the company says the run did, oldest first. Steps already
   * seen are ignored, so the same list read twice queues nothing new.
   */
  offer(steps: readonly unknown[]): void {
    for (const step of steps) {
      const where = whereabouts(step);
      if (where === null) continue;
      const key = where.eventId ?? JSON.stringify(step).slice(0, 300);
      if (this.#seen.includes(key)) continue;
      this.#seen.push(key);
      if (this.#seen.length > MAX_SEEN) this.#seen.shift();
      this.#pending.push({ key, where });
      if (this.#pending.length > MAX_PENDING) this.#pending.shift();
    }
  }

  /** The employee has reached the place of the step being shown. */
  arrived(now: number): void {
    if (this.#shown && this.#shown.arrivedAt === null) {
      this.#shown.arrivedAt = now;
    }
  }

  /**
   * The step to show at `now`, or null for the employee's own spot.
   *
   * `working` says whether the run is still going. Once it is not, whatever
   * is left in the queue is still shown in turn, and then the employee goes
   * back to their spot.
   */
  current(now: number, working: boolean): Whereabouts | null {
    const shown = this.#shown;
    const settled =
      shown !== null &&
      ((shown.arrivedAt !== null && now - shown.arrivedAt >= DWELL_SECONDS) ||
        now - shown.since >= MAX_HOLD_SECONDS);
    if (shown === null || settled) {
      const next = this.#pending.shift();
      if (next) {
        this.#shown = { ...next, since: now, arrivedAt: null };
      } else if (shown !== null && !working) {
        this.#shown = null;
      }
    }
    return this.#shown?.where ?? null;
  }

  /** How many steps are waiting behind the one shown. */
  get waiting(): number {
    return this.#pending.length;
  }
}
