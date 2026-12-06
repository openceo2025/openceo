/**
 * The state every turn leaves behind (ADR 0129, phase 2 of the owner's
 * "state, not conversation" note).
 *
 * An employee ends each reply with a ```state block: what is being done now,
 * what is next, what is left, and why. OpenCEO takes it out before anything
 * is kept or shown, and keeps it as a work state (ADR 0124). No new model
 * call, and no tool call whose answer would have to be read back.
 *
 * What the employee writes is only those four. The words that asked for the
 * work are kept by OpenCEO as they were said, never summarised by the model,
 * and the evidence comes from what happened: the turn, the run, the commits.
 *
 * A turn with no block still leaves a state, made from the same records and
 * marked as not confirmed (`via: "machine"`), so a forgotten block is seen and
 * the next run knows how far to trust it.
 *
 * A state is a record. Nothing here starts, allows or publishes anything.
 */

import {
  WORK_STATE_LIMITS,
  type WorkState,
  type WorkStatus,
} from "./work-state.ts";

export interface StateBlock {
  /** The work state it belongs to, when the writer names one. */
  readonly id?: string;
  readonly now?: string;
  readonly next?: string;
  readonly left?: readonly string[];
  readonly why?: string;
}

const OPENING = /(^|\r?\n)[ \t]*```(?:state|状態)[ \t]*\r?\n/gu;
const CLOSING = /(?:^|\r?\n)[ \t]*```[ \t]*(?=\r?\n|$)/u;
/** After the block, only the owner's choices may follow. */
const AFTER = /^\s*(?:```(?:choices|選択)[ \t]*\r?\n[\s\S]*?```\s*)?$/u;
/** A block just beginning, while the words still arrive. */
const BEGINNING =
  /(^|\r?\n)[ \t]*`{1,3}(?:s(?:t(?:a(?:te?)?)?)?|状態?)?[ \t]*$/u;

/**
 * Takes the state block off the end of a reply. Only a block at the very end
 * (or before the owner's choices) counts: one in the middle of a reply is
 * something the employee is showing, and stays. A block that reads as nothing
 * is still taken off, since it was never for the owner.
 */
export function takeStateBlock(reply: string): {
  readonly text: string;
  readonly block: StateBlock | null;
} {
  const last = [...reply.matchAll(OPENING)].at(-1);
  if (!last) return { text: reply, block: null };
  const start = last.index;
  const inner = start + last[0].length;
  const rest = reply.slice(inner);
  const closing = CLOSING.exec(rest);
  const body = closing ? rest.slice(0, closing.index) : rest;
  const after = closing ? rest.slice(closing.index + closing[0].length) : "";
  if (!AFTER.test(after)) return { text: reply, block: null };
  const before = reply.slice(0, start).trim();
  const tail = after.trim();
  return {
    text: before && tail ? `${before}\n\n${tail}` : before || tail,
    block: readStateBlock(body),
  };
}

/** A reply as it may be shown while it still arrives: no block, even half. */
export function withoutStateBlock(reply: string): string {
  const { text } = takeStateBlock(reply);
  return text === reply ? reply.replace(BEGINNING, "") : text;
}

const KEYS: Readonly<Record<string, keyof StateBlock>> = {
  id: "id",
  いま: "now",
  今: "now",
  now: "now",
  次: "next",
  next: "next",
  残り: "left",
  left: "left",
  remaining: "left",
  理由: "why",
  判断の理由: "why",
  why: "why",
  reason: "why",
};

const NOTHING = new Set(["なし", "無し", "ない", "none", "-", "ー"]);

function readStateBlock(body: string): StateBlock | null {
  const scalars: { id?: string; now?: string; next?: string; why?: string } =
    {};
  let left: string[] | undefined;
  let key: keyof StateBlock | null = null;
  for (const raw of body.split(/\r?\n/u)) {
    const line = raw.trim();
    if (!line) continue;
    const item = /^(?:[-*・]|\d+[.)．])\s+(.+)$/u.exec(line);
    if (key === "left" && item?.[1]) {
      (left ??= []).push(item[1].trim());
      continue;
    }
    const named = /^([^:：\s]+)\s*[:：]\s*(.*)$/u.exec(line);
    const found = named ? KEYS[(named[1] ?? "").toLowerCase()] : undefined;
    if (found) {
      key = found;
      const value = (named?.[2] ?? "").trim();
      if (found === "left") {
        left ??= [];
        if (value && !NOTHING.has(value))
          left.push(...value.split(/\s*／\s*|\s+\/\s+/u).filter(Boolean));
      } else {
        scalars[found] = NOTHING.has(value) ? "" : value;
      }
      continue;
    }
    // A line of its own continues what was being written.
    if (key && key !== "left" && key !== "id")
      scalars[key] = `${scalars[key] ?? ""} ${line}`.trim();
  }
  const cut = (value: string): string => value.slice(0, WORK_STATE_LIMITS.line);
  const block: StateBlock = {
    ...(scalars.id ? { id: scalars.id } : {}),
    ...(scalars.now !== undefined ? { now: cut(scalars.now) } : {}),
    ...(scalars.next !== undefined ? { next: cut(scalars.next) } : {}),
    ...(left ? { left: left.map(cut).slice(0, WORK_STATE_LIMITS.items) } : {}),
    ...(scalars.why !== undefined ? { why: cut(scalars.why) } : {}),
  };
  return Object.keys(block).length > 0 ? block : null;
}

// ------------------------------------------------------ which state it is

const idPart = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9-]/gu, "")
    .slice(0, 48);

/** The one state an employee's conversation keeps writing over. */
export function talkStateId(employeeId: string): string {
  return `talk-${idPart(employeeId) || "employee"}`;
}

export function isTalkState(state: { readonly id: string }): boolean {
  return state.id.startsWith("talk-");
}

/**
 * The state of a run of work when it names none. The same for a turn and for
 * whatever carries it on after the plan's limit (ADR 0110).
 */
export function runStateId(turn: {
  readonly id: string;
  readonly resumeOf?: string;
}): string {
  return `run-${idPart(turn.resumeOf ?? turn.id) || "turn"}`;
}

// ------------------------------------------------------ the state it leaves

/** What OpenCEO saw in the work folder over the turn; it may hold others'. */
export interface FolderChanges {
  readonly commits: readonly string[];
  readonly files: readonly string[];
}

export const NO_CHANGES: FolderChanges = { commits: [], files: [] };

const HEAD_CHARS = 200;

/** The first line that says something, cut short. */
export function headOf(text: string): string {
  const line =
    text
      .split(/\r?\n/u)
      .map((one) => one.trim())
      .find(Boolean) ?? "";
  return line.length > HEAD_CHARS ? `${line.slice(0, HEAD_CHARS)}…` : line;
}

/**
 * The state a turn leaves: the next version of `previous`, or a new one.
 *
 * - With a block, the employee's four fields, over what was there.
 * - When the employee wrote the state with the tool during the turn
 *   (`written`), what they wrote stands; only the evidence is added.
 * - With neither, OpenCEO's minimum from the records, marked not confirmed.
 *
 * The block has no field for the goal, what "done" requires, or where: those
 * stay as OpenCEO and the tool keep them.
 */
export function stateAfterTurn(input: {
  readonly id: string;
  readonly previous: WorkState | null;
  readonly block: StateBlock | null;
  readonly written: boolean;
  readonly talk: boolean;
  readonly employeeId: string;
  readonly title: string;
  /** Who asked, as said to a reader: 社長, a colleague's name, or OpenCEO. */
  readonly asker: string;
  /** Words from OpenCEO itself: a talk goes on with what it was asked. */
  readonly system: boolean;
  readonly said: string;
  /** The owner's words the work runs on, when they are not `said`. */
  readonly granted?: string;
  readonly turnId: string;
  readonly runId: string | null;
  readonly project?: string;
  readonly reply: string;
  readonly error: string;
  readonly ok: boolean;
  readonly changes: FolderChanges;
  readonly now: string;
}): WorkState {
  const { previous, block, written, talk, now } = input;
  const asked = [
    `${input.asker}（${now.slice(0, 16).replace("T", " ")} UTC）: ${input.said}`,
    ...(input.granted && input.granted !== input.said
      ? [`社長の言葉: ${input.granted}`]
      : []),
  ]
    .join("\n")
    .slice(0, WORK_STATE_LIMITS.goal);
  const goal =
    previous && !(talk && !input.system) ? previous.goal || asked : asked;

  const head = headOf(input.ok ? input.reply : input.error || input.reply);
  const machine = !block && !written;
  const current = block
    ? (block.now ?? previous?.current ?? "")
    : machine
      ? `（未確認）${input.ok ? "返事の頭" : "止まったときの言葉"}: ${head}`.slice(
          0,
          WORK_STATE_LIMITS.line,
        )
      : (previous?.current ?? "");
  const next = block?.next ?? previous?.next ?? "";
  const remaining = block?.left ?? previous?.remaining ?? [];
  const reason = block?.why ?? previous?.reason ?? "";

  // Nothing next and nothing left, in the employee's own words, ends it.
  const finished =
    block !== null &&
    (block.next !== undefined || block.left !== undefined) &&
    next === "" &&
    remaining.length === 0;
  const status: WorkStatus = finished
    ? "done"
    : previous && previous.status !== "done"
      ? previous.status
      : machine && input.ok
        ? "waiting"
        : "running";

  const stamp = now.slice(0, 16).replace("T", " ");
  const done =
    talk || !input.ok
      ? (previous?.done ?? [])
      : [...(previous?.done ?? []), `${stamp} ${headOf(input.reply)}`].slice(
          -WORK_STATE_LIMITS.items,
        );
  const seen = [
    `turn ${input.turnId}${input.runId ? `（run ${input.runId}）` : ""}`,
    ...input.changes.commits.map((one) => `同じ時間のコミット ${one}`),
    ...(input.changes.files.length > 0
      ? [
          `作業フォルダの差分 ${String(input.changes.files.length)} 件: ${input.changes.files.slice(0, 5).join("、")}`.slice(
            0,
            WORK_STATE_LIMITS.line,
          ),
        ]
      : []),
  ];
  const evidence = talk
    ? seen
    : [...new Set([...(previous?.evidence ?? []), ...seen])].slice(
        -WORK_STATE_LIMITS.items,
      );

  const firstLine = input.title.slice(0, WORK_STATE_LIMITS.title);
  return {
    id: input.id,
    version: (previous?.version ?? 0) + 1,
    title: previous?.title || firstLine || "（題なし）",
    goal: goal || "（言葉なし）",
    assignee: previous?.assignee ?? input.employeeId,
    status,
    done,
    current,
    remaining,
    next,
    doneWhen: previous?.doneWhen ?? [],
    evidence,
    where: {
      ...(previous?.where ?? {}),
      ...(input.project ? { project: input.project } : {}),
      turnId: input.turnId,
    },
    openedAt: previous?.openedAt ?? now,
    openedBy: previous?.openedBy ?? input.employeeId,
    updatedAt: now,
    updatedBy: input.employeeId,
    ...(reason ? { reason } : {}),
    // Written with the tool: what the employee wrote still stands as theirs.
    ...(machine
      ? { via: "machine" as const }
      : block
        ? { via: "block" as const }
        : {}),
  };
}

/** Machine-made states left open by one employee; older ones are closed. */
export const MACHINE_STATES_OPEN = 3;

/**
 * What a state not confirmed turns into once it has aged out of those kept
 * open, so a run of forgotten blocks does not pile up. Marked as closed by
 * OpenCEO: it says nothing about whether the work was finished.
 */
export function machineStatesToClose(
  states: readonly WorkState[],
  employeeId: string,
  now: string,
): WorkState[] {
  return states
    .filter(
      (one) =>
        one.via === "machine" &&
        one.status !== "done" &&
        one.assignee === employeeId &&
        !isTalkState(one),
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(MACHINE_STATES_OPEN)
    .map((one) => ({
      ...one,
      version: one.version + 1,
      status: "done" as const,
      current:
        `（未確認のまま OpenCEO が閉じました。済んだとは限りません）${one.current}`.slice(
          0,
          WORK_STATE_LIMITS.line,
        ),
      updatedAt: now,
    }));
}
