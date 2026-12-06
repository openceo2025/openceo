/**
 * What one run used, from what Mind Atlas reported for it (ADR 0112).
 *
 * Claude reports, at a run's end, what that run used: its input is the
 * uncached input, what it read from the cache and what it wrote to it, and
 * its output already holds its thinking. Codex reports what its whole thread
 * has used so far, so a run is the thread's total at its end less the total
 * before it: nothing for a new thread, and for a continued one what was kept
 * when the run before it ended. When that is not known, or nothing was
 * reported, the run is unmeasured: never zero.
 */

/** What a Codex thread had used, kept with its session to count the next run. */
export interface ThreadTotals {
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly totalTokens: number | null;
}

export interface RunTokens {
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly totalTokens: number | null;
  /** Of the input, read from the cache; null when not reported. */
  readonly cacheReadTokens: number | null;
  /** Of the input, written to the cache; null when not reported. */
  readonly cacheWriteTokens: number | null;
  /** Model calls in the run, when the provider says (Claude's num_turns). */
  readonly calls: number | null;
  readonly measured: "complete" | "missing";
}

const MISSING: RunTokens = {
  inputTokens: null,
  outputTokens: null,
  totalTokens: null,
  cacheReadTokens: null,
  cacheWriteTokens: null,
  calls: null,
  measured: "missing",
};

function count(usage: Record<string, unknown>, key: string): number | null {
  const value = usage[key];
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : null;
}

/** A Codex thread's totals so far, as its last usage said them. */
export function threadTotalsOf(
  usage: Record<string, unknown> | null,
): ThreadTotals | null {
  if (!usage) return null;
  const totals = {
    inputTokens: count(usage, "inputTokens"),
    outputTokens: count(usage, "outputTokens"),
    totalTokens: count(usage, "totalTokens"),
  };
  return totals.totalTokens === null &&
    totals.inputTokens === null &&
    totals.outputTokens === null
    ? null
    : totals;
}

/**
 * One run's tokens.
 *
 * `before` is a Codex thread's totals before the run: null for a thread the
 * run began, `unknown` for a continued thread whose totals were not kept.
 */
export function runTokens(
  provider: "claude" | "codex",
  usage: Record<string, unknown> | null,
  before: ThreadTotals | null | "unknown",
): RunTokens {
  if (!usage) return MISSING;
  if (provider === "codex") {
    const after = threadTotalsOf(usage);
    if (!after || before === "unknown") return MISSING;
    const less = (
      end: number | null,
      start: number | null | undefined,
    ): number | null | "reset" => {
      if (end === null) return null;
      const from = start ?? 0;
      // The thread was compacted or begun again: what this run used is not
      // what the figures say, and a negative is not rounded to zero.
      return end < from ? "reset" : end - from;
    };
    const input = less(after.inputTokens, before?.inputTokens);
    const output = less(after.outputTokens, before?.outputTokens);
    const total = less(after.totalTokens, before?.totalTokens);
    if (input === "reset" || output === "reset" || total === "reset")
      return MISSING;
    return {
      inputTokens: input,
      outputTokens: output,
      totalTokens:
        total ??
        (input === null && output === null
          ? null
          : (input ?? 0) + (output ?? 0)),
      // Codex's cached input is inside its input, counted over the thread.
      cacheReadTokens: null,
      cacheWriteTokens: null,
      calls: null,
      measured: "complete",
    };
  }
  const uncached = count(usage, "inputTokens");
  const cacheRead = count(usage, "cachedInputTokens");
  const cacheWrite = count(usage, "cacheWriteInputTokens");
  const output = count(usage, "outputTokens");
  const input =
    uncached === null && cacheRead === null && cacheWrite === null
      ? null
      : (uncached ?? 0) + (cacheRead ?? 0) + (cacheWrite ?? 0);
  const total =
    input === null && output === null
      ? count(usage, "totalTokens")
      : (input ?? 0) + (output ?? 0);
  if (input === null && output === null && total === null) return MISSING;
  return {
    inputTokens: input,
    outputTokens: output,
    totalTokens: total,
    cacheReadTokens: cacheRead,
    cacheWriteTokens: cacheWrite,
    calls: count(usage, "numTurns"),
    measured: "complete",
  };
}
