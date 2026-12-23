/**
 * What the company tried when a newer model came out (ADR 0202).
 *
 * The company makes things with models it does not own: a language model
 * for writing, an image model, a video model. Newer ones come out often. An
 * employee who looks after them tries a candidate on a fixed set of tasks
 * beside the model in use, and records what it found: how the two compared
 * on quality, speed and cost, where the evidence is, and what it would
 * recommend. The next trial, and the owner, read the history instead of the
 * employee's memory.
 *
 * A trial is a record, never a change. Its recommendation is the employee's
 * word: no model, setting, key or plan changes because of it. Switching is
 * the owner's choice, asked with ask_owner, and done by whoever the owner
 * tells. The records are kept in one append-only file for the whole company,
 * because the models are the company's, not one person's.
 *
 * Pure: the store keeps the file and the service gives the tools.
 */

/** What a trial recommends. */
export const TOOL_TRIAL_VERDICTS = ["switch", "keep", "undecided"] as const;
export type ToolTrialVerdict = (typeof TOOL_TRIAL_VERDICTS)[number];

export const TOOL_TRIAL_VERDICT_LABELS: Record<ToolTrialVerdict, string> = {
  switch: "入れ替えを勧める",
  keep: "今のまま",
  undecided: "決めきれない",
};

export function isToolTrialVerdict(value: unknown): value is ToolTrialVerdict {
  return (
    typeof value === "string" &&
    (TOOL_TRIAL_VERDICTS as readonly string[]).includes(value)
  );
}

/** How much a record keeps. A reading stays small on purpose. */
export const TOOL_TRIAL_LIMITS = {
  /** What the model is for, e.g. 画像生成, 記事の下書き. */
  purpose: 60,
  current: 120,
  candidate: 120,
  /** Where the fixed tasks are, or their name. */
  evalSet: 200,
  finding: 200,
  evidence: 300,
  note: 300,
  /** How many trials one reading shows (older ones with `before`). */
  readTrials: 12,
  /** How many purposes the latest-per-purpose list shows. */
  purposes: 20,
} as const;

export interface ToolTrial {
  readonly kind: "trial";
  readonly id: string;
  /** Its place in the company's file, from 1. */
  readonly seq: number;
  /** When it was recorded (UTC ISO). */
  readonly at: string;
  /** The employee who recorded it. */
  readonly by: string;
  readonly purpose: string;
  /** The model in use. May be empty when nothing is in use yet. */
  readonly current: string;
  readonly candidate: string;
  readonly evalSet: string;
  readonly quality: string;
  readonly speed: string;
  readonly cost: string;
  readonly verdict: ToolTrialVerdict;
  /** Where the outputs and figures are (paths, Mind Atlas branches). */
  readonly evidence: string;
  readonly note: string;
}

export type ToolTrialDraft = Omit<ToolTrial, "seq">;

function text(value: unknown, max: number): string {
  return typeof value === "string"
    ? value.replace(/\s+/gu, " ").trim().slice(0, max)
    : "";
}

function stamp(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

/**
 * A trial from a tool call, or what is missing. The purpose, the candidate,
 * the set it was tried on, the evidence and a recommendation are needed,
 * and at least one finding (quality, speed or cost): a trial with nothing
 * found is not a trial.
 */
export function toolTrialFrom(
  args: Record<string, unknown>,
  by: string,
  at: string,
  id: string,
): ToolTrialDraft | { readonly problem: string } {
  const purpose = text(args["purpose"], TOOL_TRIAL_LIMITS.purpose);
  const candidate = text(args["candidate"], TOOL_TRIAL_LIMITS.candidate);
  const evalSet = text(args["eval_set"], TOOL_TRIAL_LIMITS.evalSet);
  const evidence = text(args["evidence"], TOOL_TRIAL_LIMITS.evidence);
  const quality = text(args["quality"], TOOL_TRIAL_LIMITS.finding);
  const speed = text(args["speed"], TOOL_TRIAL_LIMITS.finding);
  const cost = text(args["cost"], TOOL_TRIAL_LIMITS.finding);
  const missing: string[] = [];
  if (!purpose) missing.push("purpose（何に使うモデルか）");
  if (!candidate) missing.push("candidate（試したモデル）");
  if (!evalSet) missing.push("eval_set（試したお題の場所か名前）");
  if (!evidence) missing.push("evidence（結果の置き場所）");
  if (!quality && !speed && !cost)
    missing.push("quality・speed・cost のどれか（比べて分かったこと）");
  if (!isToolTrialVerdict(args["verdict"]))
    missing.push("verdict（switch・keep・undecided のどれか）");
  if (missing.length > 0)
    return {
      problem: `記録していません。足りないもの: ${missing.join("、")}。`,
    };
  return {
    kind: "trial",
    id,
    at,
    by,
    purpose,
    current: text(args["current"], TOOL_TRIAL_LIMITS.current),
    candidate,
    evalSet,
    quality,
    speed,
    cost,
    verdict: args["verdict"] as ToolTrialVerdict,
    evidence,
    note: text(args["note"], TOOL_TRIAL_LIMITS.note),
  };
}

export function isToolTrial(value: unknown): value is ToolTrial {
  if (!value || typeof value !== "object") return false;
  const one = value as Record<string, unknown>;
  return (
    one["kind"] === "trial" &&
    typeof one["id"] === "string" &&
    one["id"].length > 0 &&
    typeof one["seq"] === "number" &&
    Number.isSafeInteger(one["seq"]) &&
    one["seq"] >= 1 &&
    stamp(one["at"]) !== null &&
    typeof one["by"] === "string" &&
    typeof one["purpose"] === "string" &&
    typeof one["current"] === "string" &&
    typeof one["candidate"] === "string" &&
    typeof one["evalSet"] === "string" &&
    typeof one["quality"] === "string" &&
    typeof one["speed"] === "string" &&
    typeof one["cost"] === "string" &&
    isToolTrialVerdict(one["verdict"]) &&
    typeof one["evidence"] === "string" &&
    typeof one["note"] === "string"
  );
}

export interface ToolTrialView {
  readonly id: string;
  readonly seq: number;
  readonly at: string;
  /** The employee's name, or their id when they are gone. */
  readonly by: string;
  readonly purpose: string;
  readonly current: string;
  readonly candidate: string;
  readonly evalSet: string;
  readonly quality: string;
  readonly speed: string;
  readonly cost: string;
  readonly verdict: ToolTrialVerdict;
  readonly verdictLabel: string;
  readonly evidence: string;
  readonly note: string;
}

export interface ToolTrialsView {
  /** Newest first, at most `readTrials`. */
  readonly trials: readonly ToolTrialView[];
  /** The newest trial of each purpose, newest first. */
  readonly latestByPurpose: readonly ToolTrialView[];
  /** How many older trials `before` would show. */
  readonly more: number;
  readonly total: number;
  readonly note: string;
}

function viewOf(
  trial: ToolTrial,
  nameOf: (id: string) => string,
): ToolTrialView {
  return {
    id: trial.id,
    seq: trial.seq,
    at: trial.at,
    by: nameOf(trial.by) || trial.by,
    purpose: trial.purpose,
    current: trial.current,
    candidate: trial.candidate,
    evalSet: trial.evalSet,
    quality: trial.quality,
    speed: trial.speed,
    cost: trial.cost,
    verdict: trial.verdict,
    verdictLabel: TOOL_TRIAL_VERDICT_LABELS[trial.verdict],
    evidence: trial.evidence,
    note: trial.note,
  };
}

/**
 * A reading of the trials: the newest ones (before `before`, when given),
 * of one purpose when `purpose` is given, and the newest of every purpose.
 */
export function toolTrialsView(input: {
  trials: readonly ToolTrial[];
  nameOf?: (id: string) => string;
  before?: number;
  purpose?: string;
}): ToolTrialsView {
  const nameOf = input.nameOf ?? (() => "");
  const purpose = text(input.purpose, TOOL_TRIAL_LIMITS.purpose);
  const newest = [...input.trials].sort((a, b) => b.seq - a.seq);
  const matching = newest.filter(
    (one) =>
      (!purpose || one.purpose === purpose) &&
      (input.before === undefined || one.seq < input.before),
  );
  const shown = matching.slice(0, TOOL_TRIAL_LIMITS.readTrials);
  const seen = new Set<string>();
  const latest: ToolTrial[] = [];
  for (const one of newest) {
    if (seen.has(one.purpose)) continue;
    seen.add(one.purpose);
    latest.push(one);
    if (latest.length >= TOOL_TRIAL_LIMITS.purposes) break;
  }
  return {
    trials: shown.map((one) => viewOf(one, nameOf)),
    latestByPurpose: latest.map((one) => viewOf(one, nameOf)),
    more: matching.length - shown.length,
    total: input.trials.length,
    note: "試しの記録は勧めであって、変更ではありません。入れ替えるかどうかは社長が決めます（ask_owner で1問）。",
  };
}
