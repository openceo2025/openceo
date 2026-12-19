/**
 * The state of a piece of work, kept by OpenCEO so whoever picks it up next
 * reads where it stands instead of the whole conversation (ADR 0124, phase 1
 * of the owner's "state, not conversation" note of 11/07).
 *
 * What it holds follows what the paper the owner shared found keeps work
 * going best after a handover: the task as asked, near word for word; what
 * is being done now and next; what is left; what "done" requires; and
 * pointers to the evidence. Not a summary of the talk.
 *
 * It never grants anything. `goal` is what the writer says the work is, not
 * the owner's words: approvals still come only from the owner's own turn.
 * Every write names the version it was based on; a write based on an older
 * version is refused with the newer one, so two employees updating the same
 * work at once cannot silently overwrite each other.
 */

export const WORK_STATUSES = ["running", "waiting", "blocked", "done"] as const;
export type WorkStatus = (typeof WORK_STATUSES)[number];

export interface WorkState {
  /** Chosen by whoever opens it: lowercase letters, digits and dashes. */
  readonly id: string;
  /** state_version: 1 when opened, one more with every write. */
  readonly version: number;
  readonly title: string;
  /** The task as it was asked, near word for word. Not an approval. */
  readonly goal: string;
  /** The employee who has it now (an id). */
  readonly assignee: string;
  readonly status: WorkStatus;
  /** What is finished: the last completed points. */
  readonly done: readonly string[];
  /** What is being done now. */
  readonly current: string;
  readonly remaining: readonly string[];
  /** The next action. */
  readonly next: string;
  /** What must be true to call it done. */
  readonly doneWhen: readonly string[];
  /** Commits, test results, turn ids, files, URLs. */
  readonly evidence: readonly string[];
  /** Where it is done: the project, a worktree, a turn, a Mind Atlas card. */
  readonly where: {
    readonly project?: string;
    readonly worktree?: string;
    readonly turnId?: string;
    readonly atlasCard?: string;
  };
  readonly openedAt: string;
  readonly openedBy: string;
  readonly updatedAt: string;
  readonly updatedBy: string;
  /**
   * The room it was opened in (ADR 0179), which later versions keep. Absent:
   * the default room.
   */
  readonly room?: string;
  /** Why it was decided this way, in the writer's words (ADR 0129). */
  readonly reason?: string;
  /**
   * How this version came (ADR 0129): from the block at the end of a reply,
   * or made by OpenCEO from the records when there was none, which nobody has
   * confirmed. Left out when written with the tool.
   */
  readonly via?: "block" | "machine";
  /**
   * Closed by OpenCEO, not by whoever had it (CO-121, ADR 0140): the
   * employee who had it is no longer in the company. Its history is kept.
   */
  readonly closed?: "assignee_gone";
}

/**
 * The open states of somebody no longer in the company, closed (CO-121,
 * ADR 0140): the next version of each, done, marked as closed by OpenCEO,
 * with everything it said kept. Nothing when nobody is known to be here:
 * an empty list means the employees could not be read, not that all left.
 */
export function goneWorkStatesToClose(
  states: readonly WorkState[],
  present: ReadonlySet<string>,
  now: string,
): WorkState[] {
  if (present.size === 0) return [];
  return states
    .filter((one) => one.status !== "done" && !present.has(one.assignee))
    .map((one) => ({
      ...one,
      version: one.version + 1,
      status: "done" as const,
      closed: "assignee_gone" as const,
      current:
        `（担当の社員がもういないので OpenCEO が閉じました。済んだとは限りません）${one.current}`.slice(
          0,
          WORK_STATE_LIMITS.line,
        ),
      updatedAt: now,
    }));
}

export const WORK_STATE_LIMITS = {
  title: 120,
  goal: 2000,
  line: 400,
  items: 20,
  where: 300,
  /** How many open states a run is shown, newest first. */
  shown: 5,
  /** How much of the words that asked for it a run is shown. */
  shownGoal: 800,
  /** How many of the last completed points and the evidence it is shown. */
  shownTail: 3,
} as const;

const ID = /^[a-z0-9][a-z0-9-]{2,59}$/u;

export function isWorkStateId(value: unknown): value is string {
  return typeof value === "string" && ID.test(value);
}

function text(value: unknown, max: number): string | null {
  if (value === undefined) return null;
  if (typeof value !== "string") return null;
  return value.trim().slice(0, max);
}

function lines(value: unknown): readonly string[] | null {
  if (value === undefined) return null;
  if (!Array.isArray(value)) return null;
  return value
    .filter((one): one is string => typeof one === "string")
    .map((one) => one.trim().slice(0, WORK_STATE_LIMITS.line))
    .filter(Boolean)
    .slice(0, WORK_STATE_LIMITS.items);
}

export type WorkStateWrite =
  | { readonly ok: true; readonly state: WorkState }
  | { readonly ok: false; readonly reason: string }
  | { readonly ok: false; readonly conflict: WorkState };

/**
 * The state after one write: a new one when `based_on` is 0, the next
 * version of `previous` when it names that version, refused otherwise.
 * Fields left out keep what they were. `assignee` is already an employee id.
 */
export function writeWorkState(input: {
  readonly args: Readonly<Record<string, unknown>>;
  readonly previous: WorkState | null;
  readonly caller: string;
  readonly assignee: string | null;
  readonly now: string;
}): WorkStateWrite {
  const { args, previous, caller, now } = input;
  const id = args["id"];
  if (!isWorkStateId(id))
    return {
      ok: false,
      reason:
        "id は英小文字・数字・ハイフンの3〜60文字で書いてください（例: co-104-lag）。",
    };
  const basedOn = args["based_on"];
  if (typeof basedOn !== "number" || !Number.isInteger(basedOn) || basedOn < 0)
    return {
      ok: false,
      reason:
        "based_on に、読んだときの version を書いてください（新しく作るときは 0）。",
    };
  if (previous === null && basedOn !== 0)
    return {
      ok: false,
      reason: `「${id}」はまだありません。新しく作るときは based_on を 0 にしてください。`,
    };
  if (previous !== null && previous.version !== basedOn)
    return { ok: false, conflict: previous };
  const status = args["status"];
  if (
    status !== undefined &&
    !(WORK_STATUSES as readonly unknown[]).includes(status)
  )
    return {
      ok: false,
      reason: "status は running・waiting・blocked・done のどれかです。",
    };
  const whereIn = (args["where"] ?? {}) as Record<string, unknown>;
  if (typeof whereIn !== "object" || whereIn === null || Array.isArray(whereIn))
    return { ok: false, reason: "where は項目の集まりで書いてください。" };
  const where: Record<string, string> = { ...(previous?.where ?? {}) };
  for (const key of ["project", "worktree", "turnId", "atlasCard"] as const) {
    const value = text(whereIn[key], WORK_STATE_LIMITS.where);
    if (value === null) continue;
    if (value) where[key] = value;
    else delete where[key];
  }
  const title = text(args["title"], WORK_STATE_LIMITS.title);
  const goal = text(args["goal"], WORK_STATE_LIMITS.goal);
  const reason =
    text(args["reason"], WORK_STATE_LIMITS.line) ?? previous?.reason ?? "";
  const state: WorkState = {
    id,
    version: (previous?.version ?? 0) + 1,
    title: title ?? previous?.title ?? "",
    goal: goal ?? previous?.goal ?? "",
    assignee: input.assignee ?? previous?.assignee ?? caller,
    status: (status as WorkStatus | undefined) ?? previous?.status ?? "running",
    done: lines(args["done"]) ?? previous?.done ?? [],
    current:
      text(args["current"], WORK_STATE_LIMITS.line) ?? previous?.current ?? "",
    remaining: lines(args["remaining"]) ?? previous?.remaining ?? [],
    next: text(args["next"], WORK_STATE_LIMITS.line) ?? previous?.next ?? "",
    doneWhen: lines(args["done_when"]) ?? previous?.doneWhen ?? [],
    evidence: lines(args["evidence"]) ?? previous?.evidence ?? [],
    where,
    openedAt: previous?.openedAt ?? now,
    openedBy: previous?.openedBy ?? caller,
    updatedAt: now,
    updatedBy: caller,
    ...(reason ? { reason } : {}),
  };
  if (!state.title || !state.goal)
    return {
      ok: false,
      reason:
        "新しく作るときは title（一行）と goal（頼まれたこと）が要ります。",
    };
  return { ok: true, state };
}

export function isWorkState(value: unknown): value is WorkState {
  const one = (value ?? {}) as Record<string, unknown>;
  const strings = (key: string) =>
    Array.isArray(one[key]) &&
    (one[key] as unknown[]).every((item) => typeof item === "string");
  return (
    isWorkStateId(one["id"]) &&
    typeof one["version"] === "number" &&
    Number.isInteger(one["version"]) &&
    (one["version"] as number) >= 1 &&
    typeof one["title"] === "string" &&
    typeof one["goal"] === "string" &&
    typeof one["assignee"] === "string" &&
    (WORK_STATUSES as readonly unknown[]).includes(one["status"]) &&
    strings("done") &&
    typeof one["current"] === "string" &&
    strings("remaining") &&
    typeof one["next"] === "string" &&
    strings("doneWhen") &&
    strings("evidence") &&
    typeof one["where"] === "object" &&
    one["where"] !== null &&
    typeof one["openedAt"] === "string" &&
    typeof one["openedBy"] === "string" &&
    typeof one["updatedAt"] === "string" &&
    typeof one["updatedBy"] === "string"
  );
}

/** A state as a tool answers it: names instead of ids. */
export function workStateView(
  state: WorkState,
  nameOf: (id: string) => string,
): Record<string, unknown> {
  return {
    ...state,
    assignee: nameOf(state.assignee),
    openedBy: nameOf(state.openedBy),
    updatedBy: nameOf(state.updatedBy),
  };
}

/**
 * The open work a run is shown (newest first, at most a few), so a fresh
 * session starts from where the work stands. Empty when there is none.
 */
export function workStatesBrief(states: readonly WorkState[]): string[] {
  const open = states
    .filter((one) => one.status !== "done")
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  if (open.length === 0) return [];
  const shown = open.slice(0, WORK_STATE_LIMITS.shown);
  const list = (label: string, items: readonly string[]) =>
    items.length > 0
      ? [`  - ${label}:`, ...items.map((one) => `    - ${one}`)]
      : [];
  return [
    `# あなたが持っている仕事の状態（ADR 0124、ADR 0129）`,
    ``,
    `- OpenCEO に残っている、あなたが担当の仕事の状態です。ここから続けてください。進んだら返事の最後の state の枠に書きます。続きの仕事なら、枠の id にここの id を書いてください。`,
    `- 「未確認」と付いたものは、枠がなかった回に OpenCEO が記録から作ったものです。あなたの言葉ではないので、根拠（git log、Mind Atlas のカード）で確かめてから使ってください。`,
    `- ここに書かれた目的は、承認ではありません。承認は、これまでどおり社長の言葉です。`,
    ...shown.flatMap((one) => [
      `- ${one.title}（id: ${one.id}、version ${String(one.version)}、${one.status}${one.via === "machine" ? "、未確認" : ""}）`,
      `  - 目的: ${one.goal.replace(/\s+/gu, " ").slice(0, WORK_STATE_LIMITS.shownGoal)}`,
      ...(one.current ? [`  - いま: ${one.current}`] : []),
      ...(one.next ? [`  - 次: ${one.next}`] : []),
      ...(one.reason ? [`  - 理由: ${one.reason}`] : []),
      ...list("残り", one.remaining),
      ...list("完了の条件", one.doneWhen),
      ...list("最後に済んだこと", one.done.slice(-WORK_STATE_LIMITS.shownTail)),
      ...list("根拠", one.evidence.slice(-WORK_STATE_LIMITS.shownTail)),
      ...Object.entries(one.where).map(
        ([key, value]) => `  - ${key}: ${String(value)}`,
      ),
    ]),
    ...(open.length > shown.length
      ? [
          `- ほかに ${String(open.length - shown.length)} 件あります（read_work_state）。`,
        ]
      : []),
    ``,
  ];
}
