/**
 * Reading the time is a dependency, not a language feature.
 *
 * A service that calls `Date.now()` cannot be tested without waiting, cannot be
 * replayed, and produces a different trace on every run. Passing the clock in
 * makes "what time did the Control Plane think it was" an input the caller
 * controls, which is what lets the same scenario produce the same bytes.
 */
export interface Clock {
  /** The current instant as a canonical UTC timestamp, `...Tmm:ss.mmmZ`. */
  nowUtc(): string;
}

/**
 * A clock backed by the host. The only place in the application layer allowed
 * to read the real time, so that a search for `Date.now` finds one answer.
 */
export function systemClock(): Clock {
  return {
    nowUtc(): string {
      return new Date().toISOString();
    },
  };
}
