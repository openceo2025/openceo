import type { PageView } from "./pages.ts";
import type { TurnView } from "./types.ts";

/** Display provenance only. Never used as authority (ADR 0117). */
export interface TurnSource {
  readonly origin: "owner" | "schedule" | "colleague" | "system" | "unknown";
  readonly parentTurnId?: string;
  readonly scheduleId?: string;
  readonly occurrenceId?: string;
  readonly scheduledAt?: string;
  /**
   * The owner's words are a pressed answer (ADR 0171): to a decision
   * (`decision:<id>`) or to a button of a report page (`page:<id>`). The
   * reply to it is not one the owner asked to hear.
   */
  readonly answerTo?: string;
}

/** Employee-reported observations, not a Publisher ledger or permission. */
export interface ScheduleResult {
  readonly reason: string;
  readonly state: string;
  readonly ownerAction: boolean;
  readonly outcome: string;
  readonly current: Readonly<Record<string, number | null>>;
  readonly daily: Readonly<Record<string, number | null>>;
  readonly date: string;
  readonly timeZone: string;
  readonly observedAt: string;
  readonly evidence: string;
}

export interface AnswerEntry {
  readonly turn: TurnView;
  readonly seen: boolean;
  readonly pages: readonly PageView[];
  /**
   * Kept from the owner's desk (ADR 0171): waiting for the secretary, kept,
   * or given back. Absent on what the owner is called for.
   */
  readonly held?: "pending" | "hold" | "return";
}
export interface AnswerThread {
  readonly id: string;
  readonly title: string;
  readonly source: TurnSource;
  readonly answers: readonly AnswerEntry[];
}
export interface ScheduleDigest {
  readonly id: string;
  readonly source: TurnSource;
  readonly result: ScheduleResult | null;
  readonly count: number;
  readonly lastAt: string;
  readonly entries: readonly AnswerEntry[];
  /** One stable notification per unchanged run group; all history remains. */
  readonly notification: AnswerEntry;
}

export function sourceOf(
  turn: TurnView,
  turns: ReadonlyMap<string, TurnView>,
  visited = new Set<string>(),
): TurnSource {
  if (turn.source) return turn.source;
  if (visited.has(turn.id)) return { origin: "unknown" };
  visited.add(turn.id);
  const parent = turn.resumeOf ?? turn.granted?.turnId;
  const found = parent ? turns.get(parent) : undefined;
  if (found)
    return { ...sourceOf(found, turns, visited), parentTurnId: found.id };
  if (turn.said.startsWith("（予約していたこと）"))
    return { origin: "schedule" };
  if (turn.from) return { origin: "colleague" };
  if (turn.system) return { origin: "system" };
  // Absence of old metadata cannot establish that these were owner words.
  return { origin: "unknown", ...(parent ? { parentTurnId: parent } : {}) };
}

export function scheduleResultFrom(value: unknown): ScheduleResult | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  for (const key of [
    "reason",
    "state",
    "outcome",
    "date",
    "timeZone",
    "observedAt",
    "evidence",
  ]) {
    if (
      typeof v[key] !== "string" ||
      !(v[key] as string).trim() ||
      (v[key] as string).length > 1000
    )
      return null;
  }
  if (
    typeof v["ownerAction"] !== "boolean" ||
    !/^\d{4}-\d{2}-\d{2}$/u.test(String(v["date"])) ||
    !Number.isFinite(Date.parse(String(v["observedAt"])))
  )
    return null;
  try {
    new Intl.DateTimeFormat("en", { timeZone: String(v["timeZone"]) });
  } catch {
    return null;
  }
  const counts = (input: unknown): input is Record<string, number | null> =>
    typeof input === "object" &&
    input !== null &&
    !Array.isArray(input) &&
    Object.keys(input).length > 0 &&
    Object.keys(input).length <= 20 &&
    Object.entries(input).every(
      ([k, n]) =>
        /^[a-z][a-z0-9_-]{0,39}$/u.test(k) &&
        (n === null || (Number.isSafeInteger(n) && n >= 0)),
    );
  if (!counts(v["current"]) || !counts(v["daily"])) return null;
  if (
    Object.keys(v["current"]).sort().join() !==
    Object.keys(v["daily"]).sort().join()
  )
    return null;
  return {
    reason: String(v["reason"]),
    state: String(v["state"]),
    outcome: String(v["outcome"]),
    ownerAction: v["ownerAction"],
    current: v["current"],
    daily: v["daily"],
    date: String(v["date"]),
    timeZone: String(v["timeZone"]),
    observedAt: String(v["observedAt"]),
    evidence: String(v["evidence"]),
  };
}

const arrived = (turn: TurnView): string => turn.finishedAt ?? turn.startedAt;
const stableCounts = (v: Readonly<Record<string, number | null>>): string =>
  JSON.stringify(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)));

/** Full persisted turns, never the forty-line memory/log window. */
export function answerInbox(
  turns: readonly TurnView[],
  seen: readonly string[],
  pages: readonly PageView[],
  /** What keeps a reply from the owner's desk, if anything (ADR 0171). */
  heldOf: (turn: TurnView) => AnswerEntry["held"] = () => undefined,
): { questions: AnswerThread[]; schedules: ScheduleDigest[] } {
  const byId = new Map(turns.map((t) => [t.id, t]));
  const read = new Set(seen);
  const questions = new Map<
    string,
    { id: string; title: string; source: TurnSource; answers: AnswerEntry[] }
  >();
  const schedules: ScheduleDigest[] = [];
  const previous = new Map<string, { key: string; index: number }>();
  const occurrences = new Map<
    string,
    { source: TurnSource; entries: AnswerEntry[] }
  >();
  const rootOf = (turn: TurnView, visited = new Set<string>()): TurnView => {
    if (visited.has(turn.id)) return turn;
    visited.add(turn.id);
    const id =
      turn.source?.parentTurnId ?? turn.resumeOf ?? turn.granted?.turnId;
    const parent = id ? byId.get(id) : undefined;
    return parent ? rootOf(parent, visited) : turn;
  };
  for (const turn of [...byId.values()].sort(
    (a, b) => arrived(a).localeCompare(arrived(b)) || a.id.localeCompare(b.id),
  )) {
    if (
      turn.from ||
      // OpenCEO's own request to the secretary to sort (ADR 0171): not a
      // reply, a question or a scheduled run to show the owner.
      turn.sorting === true ||
      (turn.status !== "completed" && turn.status !== "failed") ||
      (!turn.reply && !turn.error)
    )
      continue;
    const source = sourceOf(turn, byId);
    const held = heldOf(turn);
    const entry: AnswerEntry = {
      turn,
      seen: read.has(turn.id),
      pages: pages.filter(
        (p) => p.turnId === turn.id && p.employeeId === turn.employeeId,
      ),
      ...(held ? { held } : {}),
    };
    if (source.origin !== "schedule") {
      const root = rootOf(turn);
      const thread = questions.get(root.id) ?? {
        id: root.id,
        title: root.said,
        source: sourceOf(root, byId),
        answers: [],
      };
      thread.answers.push(entry);
      questions.set(root.id, thread);
      continue;
    }
    const distinct = `${source.scheduleId ?? "unknown"}:${source.occurrenceId ?? rootOf(turn).id}`;
    const occurrence = occurrences.get(distinct) ?? { source, entries: [] };
    occurrence.entries.push(entry);
    occurrences.set(distinct, occurrence);
  }
  for (const occurrence of occurrences.values()) {
    const source = occurrence.source;
    const entry = occurrence.entries.at(-1)!;
    const turn = entry.turn;
    const result = scheduleResultFrom(turn.scheduleResult);

    // The schedule's acknowledgement and its self-assigned work belong to
    // one occurrence. Only a structured final observation can coalesce.
    const scope = source.scheduleId ?? `unknown:${turn.id}`;

    const quiet =
      result &&
      source.scheduleId &&
      !result.ownerAction &&
      result.outcome === "none" &&
      Object.values(result.current).every((n) => n === 0) &&
      occurrence.entries.every((e) => e.pages.length === 0);
    const key = quiet
      ? JSON.stringify([
          result.reason,
          result.state,
          result.date,
          result.timeZone,
          stableCounts(result.daily),
        ])
      : turn.id;
    const prior = previous.get(scope);
    const group = prior?.key === key ? schedules[prior.index] : undefined;
    if (group) {
      schedules[prior!.index] = {
        ...group,
        result,
        count: group.count + 1,
        lastAt: arrived(turn),
        entries: [...group.entries, ...occurrence.entries],
      };
    } else {
      // Unknown/unstructured observations and every meaningful change stay
      // separate. A word such as “0本” never suppresses a notification.
      schedules.push({
        id: turn.id,
        source,
        result,
        count: 1,
        lastAt: arrived(turn),
        entries: occurrence.entries,
        notification: entry,
      });
      previous.set(scope, { key, index: schedules.length - 1 });
    }
  }
  return {
    questions: [...questions.values()].reverse(),
    schedules: schedules.reverse(),
  };
}
