/**
 * Taking turns on a shared foundation that only one can use at a time
 * (ADR 0096), like R10, which moves this PC's own mouse and browser.
 *
 * A shared foundation has nobody in charge (ADR 0095): anybody may use it.
 * Some can only be used by one at a time. An employee takes a turn before
 * using one and gives it back after. A turn left at the end of the work it
 * was taken in is given back by OpenCEO. Whoever was waiting is told when it
 * is free.
 */

export interface FoundationHold {
  readonly projectId: string;
  readonly employeeId: string;
  /** The turn it was taken in; it ends with it. */
  readonly turnId: string;
  readonly at: string;
}

export interface FoundationWait {
  readonly projectId: string;
  readonly employeeId: string;
  readonly at: string;
  /**
   * The work they were doing when they had to wait, to go on with as work
   * again in that project when it is free (not as a conversation, which may
   * only read).
   */
  readonly workProjectId?: string;
  readonly request?: string;
  /** The owner's words that work had, its approval (ADR 0098). */
  readonly granted?: {
    readonly said: string;
    readonly at: string;
    /** The owner's own turn the words came from (ADR 0100). */
    readonly turnId?: string;
  };
}

export interface Foundations {
  readonly holds: readonly FoundationHold[];
  readonly waits: readonly FoundationWait[];
}

export const NO_FOUNDATIONS: Foundations = Object.freeze({
  holds: [],
  waits: [],
});

export function isFoundations(value: unknown): value is Foundations {
  const one = (value ?? {}) as Record<string, unknown>;
  return (
    Array.isArray(one["holds"]) &&
    Array.isArray(one["waits"]) &&
    (one["holds"] as unknown[]).every(isHold) &&
    (one["waits"] as unknown[]).every(isWait)
  );
}

function isHold(value: unknown): value is FoundationHold {
  const one = (value ?? {}) as Record<string, unknown>;
  return (
    typeof one["projectId"] === "string" &&
    typeof one["employeeId"] === "string" &&
    typeof one["turnId"] === "string" &&
    typeof one["at"] === "string"
  );
}

function isWait(value: unknown): value is FoundationWait {
  const one = (value ?? {}) as Record<string, unknown>;
  return (
    typeof one["projectId"] === "string" &&
    typeof one["employeeId"] === "string" &&
    typeof one["at"] === "string"
  );
}

/** What the office is told: who uses what, who waits. */
export interface FoundationView {
  readonly projectId: string;
  readonly holder: string;
  readonly waiting: readonly string[];
}

export function foundationViews(state: Foundations): FoundationView[] {
  return state.holds.map((hold) => ({
    projectId: hold.projectId,
    holder: hold.employeeId,
    waiting: state.waits
      .filter((one) => one.projectId === hold.projectId)
      .map((one) => one.employeeId),
  }));
}
