/**
 * How an employee's conversation goes on, and how ended turns are measured
 * (ADR 0129).
 *
 * Every turn of every employee leaves a state (`turn-state.ts`): that is not a
 * setting. What the owner may set, per employee, on the permissions panel, is
 * only whether the conversation carries on, and the default is that it does:
 * a conversation is a small part of what is read, and beginning again loses
 * its thread and reads its opening context again. The other two are there so
 * they can be tried and compared.
 *
 * - `continue`: as it has been.
 * - `grown`: begins again once each model call reads a set amount more than
 *   its first did (like the paper's EoCC).
 * - `fresh`: every conversation begins again (like the paper's SAC, at the
 *   grain of a turn: what happens inside a tool's run is not ours to replace).
 */

import type { WorkState } from "./work-state.ts";
import { isTalkState } from "./turn-state.ts";

export const CONVERSATION_MODES = ["continue", "grown", "fresh"] as const;
export type ConversationMode = (typeof CONVERSATION_MODES)[number];
export const DEFAULT_CONVERSATION_MODE: ConversationMode = "continue";

export function isConversationMode(value: unknown): value is ConversationMode {
  return (CONVERSATION_MODES as readonly unknown[]).includes(value);
}

/**
 * `grown`: how many tokens more than its first each model call may read. The
 * top of the owner's 12K–24K, measured from where the conversation began,
 * since the brief and the tool's own prompt are already larger than that.
 */
export const GROWTH_LIMIT = 24_000;

/** The labels the owner reads on the permissions panel. */
export const CONVERSATION_MODE_LABELS: Readonly<
  Record<ConversationMode, string>
> = {
  continue: "続ける（いままでどおり）",
  grown: "増えたら新しく（2.4万トークン）",
  fresh: "毎回新しく",
};

/**
 * Whether a `grown` conversation has grown past its limit, from what each
 * model call read at the run that began it (`base`) and at this run. A run
 * that did not report its tokens never begins a conversation again.
 */
export function grownPast(
  base: number | null | undefined,
  perCall: number | null,
): boolean {
  if (perCall === null || base === null || base === undefined) return false;
  return perCall - base > GROWTH_LIMIT;
}

/** What one model call read in a run, on average: input over calls. */
export function perCallOf(tokens: {
  readonly inputTokens: number | null;
  readonly calls: number | null;
}): number | null {
  if (tokens.inputTokens === null) return null;
  return Math.round(tokens.inputTokens / Math.max(1, tokens.calls ?? 1));
}

/**
 * What the brief says of it, in "your permissions". Nothing by default, so a
 * brief under the default is not changed by this setting.
 */
export function conversationModeBrief(mode: ConversationMode): string[] {
  if (mode === "continue") return [];
  return [
    mode === "grown"
      ? `- 会話の続け方: ${CONVERSATION_MODE_LABELS[mode]}（ADR 0129）。始まりより 2.4 万トークンほど増えたら、OpenCEO が新しい会話から始め直します。`
      : `- 会話の続け方: ${CONVERSATION_MODE_LABELS[mode]}（ADR 0129）。前の会話は読み直しません。`,
    `  - 新しい会話に渡るのは、あなたが持っている仕事の状態と、最近のやりとりの短い分です。`,
  ];
}

// ----------------------------------------------------------- measurement

/** How the state a turn left came to be. */
export type StateWay = "block" | "tool" | "machine" | "none";

/**
 * One ended turn, as it is measured (ADR 0129). Counts and ids only: no
 * prompt, no reply.
 */
export interface TurnMeasure {
  readonly at: string;
  readonly employeeId: string;
  /** The room they worked in then (ADR 0179). Absent: the default room. */
  readonly room?: string;
  readonly turnId: string;
  readonly runId: string | null;
  /** The mode a conversation ran under; work is always new. */
  readonly mode: ConversationMode;
  readonly purpose: "conversation" | "work" | "post" | "notice" | "system";
  /** How the turn ended: carried on later is `resuming`, not failed. */
  readonly outcome: "completed" | "failed" | "stopped" | "resuming";
  readonly session: "new" | "resume" | null;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly durationMs: number | null;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly totalTokens: number | null;
  /** What each model call read on average; null when not reported. */
  readonly perCall: number | null;
  readonly stateWay: StateWay;
  /** The work state it wrote, when it wrote one. */
  readonly stateId: string | null;
  /** Requests for approval refused or left to expire: a constraint met. */
  readonly refused: number;
  /** The turn carries on one the plan's limit stopped (ADR 0110). */
  readonly carriedOn: boolean;
}

export function isTurnMeasure(value: unknown): value is TurnMeasure {
  const one = (value ?? {}) as Record<string, unknown>;
  return (
    typeof one["at"] === "string" &&
    typeof one["employeeId"] === "string" &&
    typeof one["turnId"] === "string" &&
    isConversationMode(one["mode"]) &&
    typeof one["purpose"] === "string" &&
    typeof one["outcome"] === "string" &&
    typeof one["stateWay"] === "string" &&
    typeof one["refused"] === "number"
  );
}

/** A column of the comparison: work, or conversations under one mode. */
export type MeasureGroup = "work" | ConversationMode;

export const MEASURE_GROUPS: readonly MeasureGroup[] = [
  "work",
  ...CONVERSATION_MODES,
];

export interface MeasureFigures {
  readonly group: MeasureGroup;
  readonly label: string;
  /** Employees whose conversations go this way; everybody for work. */
  readonly employees: number;
  readonly turns: number;
  readonly completed: number;
  /** Failed or stopped, without those carried on later. */
  readonly failed: number;
  /** Turns whose tokens were reported, and their median total. */
  readonly measured: number;
  readonly medianTokens: number | null;
  readonly medianPerCall: number | null;
  readonly medianSeconds: number | null;
  /** How the state came: in the block, with the tool, made by OpenCEO. */
  readonly stateBlock: number;
  readonly stateTool: number;
  readonly stateMachine: number;
  readonly refused: number;
  readonly carriedOn: number;
  /** Work states that last ended here, and of them those finished. */
  readonly states: number;
  readonly statesDone: number;
  /** Times a state went from done back to open: work done again. */
  readonly reopened: number;
  /** Writes per state, median: how many turns it took. */
  readonly medianWrites: number | null;
}

export interface TurnComparison {
  readonly since: string | null;
  readonly groups: readonly MeasureGroup[];
  readonly figures: readonly MeasureFigures[];
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[middle] ?? null)
    : Math.round(((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2);
}

function groupOf(run: TurnMeasure): MeasureGroup {
  return run.purpose === "work" || run.purpose === "post" ? "work" : run.mode;
}

/**
 * Work and the conversation modes side by side, from the turns' records and
 * every written version of the work states. Nothing is estimated: what was
 * not reported is left out, and the count of what was is shown. A state counts
 * where the turn that last wrote it ran; a conversation's rolling state and
 * states nobody confirmed are not work finished, so they are not counted.
 */
export function turnComparison(input: {
  readonly runs: readonly TurnMeasure[];
  readonly versions: readonly WorkState[];
  readonly modes: Readonly<Record<string, ConversationMode>>;
  readonly employees: readonly string[];
}): TurnComparison {
  const byTurn = new Map(input.runs.map((run) => [run.turnId, run]));
  const byState = new Map<string, WorkState[]>();
  for (const version of input.versions) {
    if (isTalkState(version)) continue;
    const list = byState.get(version.id);
    if (list) list.push(version);
    else byState.set(version.id, [version]);
  }
  const stateFigures = [...byState.values()]
    .map((list) => [...list].sort((a, b) => a.version - b.version))
    .filter((ordered) => ordered.some((one) => one.via !== "machine"))
    .map((ordered) => {
      const last = ordered[ordered.length - 1]!;
      let reopened = 0;
      for (let index = 1; index < ordered.length; index += 1)
        if (
          ordered[index - 1]?.status === "done" &&
          ordered[index]?.status !== "done"
        )
          reopened += 1;
      const run = byTurn.get(last.where.turnId ?? "");
      return {
        group: run ? groupOf(run) : ("work" as MeasureGroup),
        done: last.status === "done" && last.via !== "machine",
        reopened,
        writes: ordered.length,
      };
    });
  const figures = MEASURE_GROUPS.map((group): MeasureFigures => {
    const runs = input.runs.filter((one) => groupOf(one) === group);
    const measured = runs.filter((one) => one.totalTokens !== null);
    const states = stateFigures.filter((one) => one.group === group);
    const way = (name: StateWay) =>
      runs.filter((one) => one.stateWay === name).length;
    return {
      group,
      label:
        group === "work" ? "仕事" : `会話: ${CONVERSATION_MODE_LABELS[group]}`,
      employees:
        group === "work"
          ? input.employees.length
          : input.employees.filter(
              (id) => (input.modes[id] ?? DEFAULT_CONVERSATION_MODE) === group,
            ).length,
      turns: runs.length,
      completed: runs.filter((one) => one.outcome === "completed").length,
      failed: runs.filter(
        (one) => one.outcome === "failed" || one.outcome === "stopped",
      ).length,
      measured: measured.length,
      medianTokens: median(measured.map((one) => one.totalTokens ?? 0)),
      medianPerCall: median(
        runs.flatMap((one) => (one.perCall === null ? [] : [one.perCall])),
      ),
      medianSeconds: median(
        runs.flatMap((one) =>
          one.durationMs === null ? [] : [Math.round(one.durationMs / 1000)],
        ),
      ),
      stateBlock: way("block"),
      stateTool: way("tool"),
      stateMachine: way("machine"),
      refused: runs.reduce((sum, one) => sum + one.refused, 0),
      carriedOn: runs.filter((one) => one.carriedOn).length,
      states: states.length,
      statesDone: states.filter((one) => one.done).length,
      reopened: states.reduce((sum, one) => sum + one.reopened, 0),
      medianWrites: median(states.map((one) => one.writes)),
    };
  });
  const first = input.runs
    .map((one) => one.at)
    .sort((a, b) => a.localeCompare(b))[0];
  return { since: first ?? null, groups: MEASURE_GROUPS, figures };
}
