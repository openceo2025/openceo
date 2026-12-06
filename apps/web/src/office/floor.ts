import type { EventDelivery } from "../client/ports.ts";
import {
  initialOfficeState,
  reduceOffice,
  type OfficeActivity,
  type OfficeState,
} from "./projection.ts";

/**
 * The whole office, reduced from one stream.
 *
 * `projection.ts` folds the events of a single run. A company has many runs at
 * once and one employment may hold several of them, so this keeps one run
 * projection per run and groups them by whoever the stream said did the work.
 *
 * Grouping by employment rather than by persona is the point. Two hires of the
 * same model are two people with one face (ADR 0038), and only the employment
 * tells them apart, so a floor keyed on the model would merge two colleagues
 * into one figure and halve the office.
 *
 * Every delivery rule stays where it was. Each run is its own aggregate with
 * its own sequence, so duplicates and gaps are still decided per run by the
 * projection this delegates to (INV-004).
 */

export interface RunOnTheFloor {
  readonly runId: string;
  readonly activity: OfficeActivity;
  /** True once the run reached a terminal activity and stopped. */
  readonly finished: boolean;
}

export interface EmploymentOnTheFloor {
  readonly employmentId: string;
  /**
   * The runs this employment is holding, oldest first.
   *
   * Finished runs stay in the list. What somebody just did is part of reading
   * the office, and dropping them would make a completed run look like a run
   * that never happened.
   */
  readonly runs: readonly RunOnTheFloor[];
  /** How many of those runs are still going. More than one means busy. */
  readonly load: number;
  /**
   * What to draw them doing.
   *
   * With several runs in flight this is the newest one that is still going: a
   * figure can only be in one place, and the most recent thing they picked up
   * is the honest answer to "what are they doing". How the office shows that
   * they are also holding others is the renderer's problem, not this one's.
   */
  readonly activity: OfficeActivity;
}

export interface Floor {
  /** One entry per employment the stream has attributed work to. */
  readonly employments: readonly EmploymentOnTheFloor[];
  /** The per-run projections, by run. */
  readonly runs: Readonly<Record<string, OfficeState>>;
  /** True when any run is missing a sequence and wants a replay. */
  readonly replayNeeded: boolean;
  /** Deliveries nothing could be done with, kept for diagnosis. */
  readonly diagnostics: readonly string[];
  /** Approvals waiting, by the employment being asked. */
  readonly approvals: Readonly<Record<string, string>>;
  /** Every artifact the office has been handed, in arrival order. */
  readonly artifacts: readonly string[];
  /** How many deliveries reached the floor, including ones it could not use. */
  readonly delivered: number;
}

/** Activities a run does not come back from. */
const TERMINAL: ReadonlySet<OfficeActivity> = new Set<OfficeActivity>([
  "finished",
  "failed",
]);

export function emptyFloor(): Floor {
  return Object.freeze({
    employments: Object.freeze([]),
    runs: Object.freeze({}),
    replayNeeded: false,
    diagnostics: Object.freeze([]),
    approvals: Object.freeze({}),
    artifacts: Object.freeze([]),
    delivered: 0,
  });
}

/**
 * Folds one delivery into the floor.
 *
 * A delivery that names no run cannot be attributed to a desk. It still counts
 * as delivered and its diagnostics are kept, because losing count of what
 * arrived is how a stream quietly falls behind.
 */
export function reduceFloor(floor: Floor, delivery: EventDelivery): Floor {
  const runId = runOf(delivery);
  const delivered = floor.delivered + 1;

  if (runId === null) {
    return Object.freeze({
      ...floor,
      delivered,
      replayNeeded: floor.replayNeeded || delivery.kind === "gap",
      diagnostics: Object.freeze([
        ...floor.diagnostics,
        ...(delivery.kind === "undecodable"
          ? [`undecodable: ${delivery.diagnostic.reason}`]
          : delivery.kind === "gap"
            ? [
                "stream gap before sequence " +
                  String(delivery.expectedSequence),
              ]
            : []),
      ]),
    });
  }

  const before = floor.runs[runId] ?? initialOfficeState();
  const after = reduceOffice(before, delivery);
  const runs = Object.freeze({ ...floor.runs, [runId]: after });

  return Object.freeze({
    employments: employmentsOf(runs),
    runs,
    replayNeeded: Object.values(runs).some((run) => run.replayNeeded),
    diagnostics: Object.freeze(
      Object.values(runs).flatMap((run) => run.diagnostics),
    ),
    approvals: approvalsOf(runs),
    artifacts: Object.freeze(
      Object.values(runs).flatMap((run) => run.artifacts),
    ),
    delivered,
  });
}

export function reduceFloorAll(
  floor: Floor,
  deliveries: readonly EventDelivery[],
): Floor {
  return deliveries.reduce(reduceFloor, floor);
}

/** What the office draws for one employment, or nothing if it holds no runs. */
export const onTheFloor = (
  floor: Floor,
  employmentId: string,
): EmploymentOnTheFloor | null =>
  floor.employments.find((one) => one.employmentId === employmentId) ?? null;

/** The run an event belongs to. Every runtime event is scoped to one. */
function runOf(delivery: EventDelivery): string | null {
  if (delivery.kind === "event") return delivery.event.aggregateId;
  if (delivery.kind === "unknown_type") return delivery.envelope.aggregateId;
  return null;
}

function employmentsOf(
  runs: Readonly<Record<string, OfficeState>>,
): readonly EmploymentOnTheFloor[] {
  const byEmployment = new Map<string, RunOnTheFloor[]>();
  for (const [runId, run] of Object.entries(runs)) {
    // A run nobody is named for is real work that no desk can show. It is not
    // dropped from the floor's counts, only from the figures.
    if (run.employmentId === null) continue;
    const held = byEmployment.get(run.employmentId) ?? [];
    held.push({
      runId,
      activity: run.activity,
      finished: TERMINAL.has(run.activity),
    });
    byEmployment.set(run.employmentId, held);
  }

  return Object.freeze(
    [...byEmployment.entries()].map(([employmentId, held]) => {
      const working = held.filter((run) => !run.finished);
      const showing = working.at(-1) ?? held.at(-1);
      return Object.freeze({
        employmentId,
        runs: Object.freeze(held),
        load: working.length,
        activity: showing?.activity ?? "idle",
      });
    }),
  );
}

function approvalsOf(
  runs: Readonly<Record<string, OfficeState>>,
): Readonly<Record<string, string>> {
  const waiting: Record<string, string> = {};
  for (const run of Object.values(runs)) {
    if (run.approvalPending === null || run.employmentId === null) continue;
    waiting[run.employmentId] = run.approvalPending;
  }
  return Object.freeze(waiting);
}
