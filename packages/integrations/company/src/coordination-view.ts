import type { CoordinationState } from "./coordination.ts";
import { scheduleResultFrom, type ScheduleResult } from "./answer-inbox.ts";
import type { TurnView } from "./types.ts";
export interface ScheduleProgress {
  readonly id: string;
  readonly runs: number;
  readonly ended: number;
  readonly unchanged: number;
  readonly result: ScheduleResult | null;
}
export interface CoordinationView {
  readonly state: CoordinationState;
  readonly names: Readonly<Record<string, string>>;
  readonly schedules: readonly ScheduleProgress[];
  readonly at: string;
}
/** Recorded engine completion and reported business results stay separate. */
export function scheduleProgress(
  turns: readonly TurnView[],
): ScheduleProgress[] {
  const grouped = new Map<string, TurnView[]>();
  for (const turn of turns) {
    const id = turn.source?.scheduleId;
    if (!id || turn.source?.origin !== "schedule") continue;
    grouped.set(id, [...(grouped.get(id) ?? []), turn]);
  }
  const signature = (r: ScheduleResult) =>
    JSON.stringify([
      r.reason,
      r.state,
      r.outcome,
      r.ownerAction,
      r.date,
      r.timeZone,
      Object.entries(r.current).sort(),
      Object.entries(r.daily).sort(),
    ]);
  return [...grouped].map(([id, rows]) => {
    const ended = rows
      .filter((one) => !["starting", "running"].includes(one.status))
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    const latest = scheduleResultFrom(ended[0]?.scheduleResult);
    let unchanged = 0;
    for (const row of ended) {
      const result = scheduleResultFrom(row.scheduleResult);
      if (!latest || !result || signature(result) !== signature(latest)) break;
      unchanged += 1;
    }
    return {
      id,
      runs: rows.length,
      ended: ended.length,
      unchanged,
      result: latest,
    };
  });
}
