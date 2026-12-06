/**
 * A clock a test controls completely.
 *
 * Nothing here reads the host clock. A fixture that captured a real instant
 * would differ on every regeneration, and the whole point of the committed
 * fixtures is that regenerating them produces the same bytes — which is what
 * makes "these files were generated" checkable rather than asserted.
 *
 * Timestamps are produced in the canonical UTC spelling the wire contracts
 * require, `YYYY-MM-DDTHH:MM:SS.mmmZ`, so a value from this clock can be put
 * straight into an event without a formatting step that could disagree.
 */

export interface FixedClock {
  /** The current instant, without advancing. */
  now(): string;
  /** The current instant, then advances by one step. */
  tick(): string;
  /** Advances by an exact number of milliseconds and returns the new instant. */
  advance(milliseconds: number): string;
  /** Returns to the instant the clock was created at. */
  reset(): void;
}

/** Fails loudly rather than producing a clock that starts at an unclear time. */
function epochMillisecondsOf(instant: string): number {
  const parsed = Date.parse(instant);
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString() !== instant) {
    throw new Error(
      `A fixed clock needs a canonical UTC instant such as 2026-08-09T00:00:00.000Z, received: ${instant}`,
    );
  }
  return parsed;
}

/**
 * Creates a clock that starts at `start` and moves only when told to.
 *
 * `stepMilliseconds` is the amount `tick` advances by. It is a whole number of
 * milliseconds because the wire format carries exactly three fractional digits:
 * a fractional step would produce an instant that has no canonical spelling.
 */
export function fixedClock(start: string, stepMilliseconds = 1000): FixedClock {
  const startMilliseconds = epochMillisecondsOf(start);
  if (!Number.isSafeInteger(stepMilliseconds) || stepMilliseconds < 0) {
    throw new Error(
      `A fixed clock step must be a non-negative whole number of milliseconds, received: ${stepMilliseconds}`,
    );
  }
  let current = startMilliseconds;

  return {
    now(): string {
      return new Date(current).toISOString();
    },
    tick(): string {
      const instant = new Date(current).toISOString();
      current += stepMilliseconds;
      return instant;
    },
    advance(milliseconds: number): string {
      if (!Number.isSafeInteger(milliseconds)) {
        throw new Error(
          `A fixed clock advances by whole milliseconds, received: ${milliseconds}`,
        );
      }
      current += milliseconds;
      return new Date(current).toISOString();
    },
    reset(): void {
      current = startMilliseconds;
    },
  };
}
