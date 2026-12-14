import { OWNER_SPEAKER } from "./conversation.ts";
import { ownersOwnTurn } from "./owner-turns.ts";
import type { PageView } from "./pages.ts";
import type {
  QueuedMessage,
  Schedule,
  WaitNote,
  WorkNotice,
} from "./records.ts";
import { repeatText } from "./schedule-repeat.ts";
import type { TurnStatus, TurnView } from "./types.ts";

/**
 * What the owner asked of whom, and what became of it (CO-093, ADR 0116).
 *
 * Every row is something the owner said to an employee in their own words:
 * a turn OpenCEO recorded for those words, or words still kept for a busy
 * employee (ADR 0078). What the employee did about it — work it granted, the
 * turns carrying it on, a colleague it handed the work to, and the report
 * that came back — is found from the records themselves: `granted.turnId`,
 * `resumeOf`, `noticeId` and the kept notices. Nothing here is typed in by
 * hand, and nothing is inferred from what an employee said about itself.
 *
 * The rows are what the owner's request list shows. The state and what is
 * waited for are read from those records, never stored separately.
 */

export type RequestState =
  "running" | "waiting" | "done" | "failed" | "stopped";

/** What has to happen before the request can go on. */
export type RequestWaiting =
  /** Somebody is working on it now. */
  | { readonly kind: "answer"; readonly who: readonly string[] }
  /** Words kept for a busy employee, said when they are free (ADR 0078). */
  | { readonly kind: "free"; readonly who: string }
  /** The plan's limit stopped it; OpenCEO carries it on at a time (ADR 0110). */
  | { readonly kind: "resume"; readonly at: string }
  /** A colleague has finished; OpenCEO will tell the employee (ADR 0068). */
  | { readonly kind: "result"; readonly who: readonly string[] }
  /** The employee waits for the owner to do something (ADR 0104). */
  | { readonly kind: "owner"; readonly what: string }
  /** What the employee said they wait for (ADR 0104). */
  | {
      readonly kind: "note";
      readonly what: string;
      readonly nextCheck: string;
    }
  /** Booked to happen again (ADR 0109). */
  | {
      readonly kind: "schedule";
      readonly at: string;
      readonly what: string;
      readonly repeat: string;
    }
  | { readonly kind: "none" };

/** A colleague who worked on somebody else's request. */
export interface RequestHelper {
  readonly id: string;
  readonly name: string;
  readonly state: TurnStatus;
}

/** One thing the owner asked of one employee. */
export interface RequestView {
  /** The owner's turn, or `queued:<id>` for words still kept. */
  readonly id: string;
  readonly employeeId: string;
  readonly employeeName: string;
  /** Their name tag's title, or "". */
  readonly employeeTitle: string;
  /** The owner's words, as they were said. */
  readonly said: string;
  /** When they said them (UTC ISO). */
  readonly at: string;
  /** The words are still kept for a busy employee. */
  readonly queued: boolean;
  /** The owner said it to everybody. */
  readonly toAll: boolean;
  readonly state: RequestState;
  readonly waiting: RequestWaiting;
  /** The newest answer in the chain, full text. */
  readonly reply: string;
  /** The turn that answered, when there is one. */
  readonly replyTurnId: string | null;
  readonly error: string;
  readonly finishedAt: string | null;
  /** Colleagues who worked on it, each by their newest turn. */
  readonly helpers: readonly RequestHelper[];
  /** Report pages and previews the chain made (ADR 0095). */
  readonly pages: readonly PageView[];
  /** The newest answer has not been read in the office (ADR 0083). */
  readonly unread: boolean;
  /**
   * What the request cost, from the measured runs of every turn on it
   * (CO-139, ADR 0165): their tokens, and how many ended turns have no
   * measure (before measuring began, or a run that never said).
   */
  readonly tokens?: { readonly measured: number; readonly unmeasured: number };
}

/** What the request list page is shown. */
export interface RequestsView {
  /** Newest first; open requests are never left out. */
  readonly requests: readonly RequestView[];
  /** How many were found, before the kept ones were taken. */
  readonly total: number;
  readonly generatedAt: string;
  /** Set when older, finished requests are not shown. */
  readonly left?: number;
}

/** A request row's employee, as the list needs them. */
export interface RequestEmployee {
  readonly id: string;
  readonly name: string;
  readonly title: string;
}

export interface RequestListInput {
  readonly employees: readonly RequestEmployee[];
  /** Every turn of every current employee, by employee id. */
  readonly turns: ReadonlyMap<string, readonly TurnView[]>;
  readonly queued: readonly QueuedMessage[];
  /** Notices still waiting to be delivered: those are real pending work. */
  readonly notices: readonly WorkNotice[];
  readonly schedules: readonly Schedule[];
  readonly waitNotes: Readonly<Record<string, WaitNote>>;
  readonly pages: readonly PageView[];
  readonly seen: readonly string[];
  readonly now: string;
  /** How many recent requests to keep. Open ones are kept past it. */
  readonly limit?: number;
  /** Each measured turn's tokens, by turn id (ADR 0129, ADR 0165). */
  readonly measured?: ReadonlyMap<string, number>;
}

/** The requests the page keeps unless the caller says otherwise. */
export const REQUESTS_KEPT = 200;

const QUEUED_PREFIX = "（予約していたこと）";
const REVIEW_CARD_PREFIX = "社長が会話の確認欄で";

/**
 * The owner's request list, built from the records alone.
 *
 * Pure: the same records give the same list. The service reads the records
 * and calls this; the page only shows what comes back.
 */
export function requestList(input: RequestListInput): RequestsView {
  const employees = new Map(input.employees.map((one) => [one.id, one]));
  const all: TurnView[] = [];
  for (const list of input.turns.values()) all.push(...list);
  const byId = new Map(all.map((one) => [one.id, one]));

  // What belongs to what: work granted on the owner's words, turns carrying
  // a stopped one on, and the turns that deliver a notice about it.
  const next = new Map<string, string[]>();
  const link = (from: string, to: string): void => {
    const kept = next.get(from);
    if (kept) kept.push(to);
    else next.set(from, [to]);
  };
  for (const turn of all) {
    if (turn.granted?.turnId !== undefined) link(turn.granted.turnId, turn.id);
    if (turn.resumeOf !== undefined) link(turn.resumeOf, turn.id);
  }
  const turnsByNotice = new Map<string, string[]>();
  for (const turn of all) {
    if (turn.noticeId === undefined) continue;
    const kept = turnsByNotice.get(turn.noticeId);
    if (kept) kept.push(turn.id);
    else turnsByNotice.set(turn.noticeId, [turn.id]);
  }
  for (const notice of input.notices)
    for (const turnId of turnsByNotice.get(notice.id) ?? [])
      link(notice.turnId, turnId);

  const nameOf = (id: string): string => employees.get(id)?.name ?? "元の社員";

  const drafts: Draft[] = [];
  for (const employee of input.employees) {
    for (const turn of input.turns.get(employee.id) ?? []) {
      // A carried-on turn is part of the turn it carries on, not a new ask.
      if (turn.resumeOf !== undefined) continue;
      if (!ownersOwnTurn(turn)) continue;
      const chain = reach(turn.id, byId, next);
      drafts.push({
        id: turn.id,
        employee,
        said: turn.said,
        at: turn.startedAt,
        queued: false,
        toAll: turn.toAll === true,
        chain,
        chainIds: new Set(chain.map((one) => one.id)),
      });
    }
  }

  for (const one of input.queued) {
    if (one.from !== OWNER_SPEAKER) continue;
    if (one.resume !== undefined) continue;
    if (
      one.text.startsWith(QUEUED_PREFIX) ||
      one.text.startsWith(REVIEW_CARD_PREFIX)
    )
      continue;
    const employee = employees.get(one.to);
    if (!employee) continue;
    drafts.push({
      id: `queued:${one.id}`,
      employee,
      said: one.text,
      at: one.at,
      queued: true,
      toAll: false,
      chain: [],
      chainIds: new Set(),
    });
  }

  // A wait note is what an employee said after their newest conversation
  // (ADR 0104). It belongs to the request that conversation was about, and
  // only when the newest conversation is part of one: a note left after a
  // colleague's question cannot be pinned on an owner's request.
  const rowOfTurn = new Map<string, string>();
  for (const draft of drafts)
    for (const turnId of draft.chainIds)
      if (!rowOfTurn.has(turnId)) rowOfTurn.set(turnId, draft.id);
  const noteOfRow = new Map<string, WaitNote>();
  for (const [employeeId, note] of Object.entries(input.waitNotes)) {
    const newest = newestTurn(input.turns.get(employeeId) ?? []);
    if (!newest || note.at < newest.startedAt) continue;
    const rowId = rowOfTurn.get(newest.id);
    if (rowId) noteOfRow.set(rowId, note);
  }

  const seen = new Set(input.seen);
  const rows = drafts.map((draft) =>
    rowOf(
      draft,
      noteOfRow.get(draft.id),
      input.notices,
      input.schedules,
      input.pages,
      seen,
      nameOf,
      input.measured,
    ),
  );
  rows.sort(byNewest);
  const total = rows.length;
  const limit = Math.max(1, input.limit ?? REQUESTS_KEPT);
  let kept = rows.slice(0, limit);
  // Open requests are the reason to look: they stay even when old.
  for (const row of rows.slice(limit))
    if (row.state === "running" || row.state === "waiting") kept.push(row);
  kept = kept.sort(byNewest);
  return {
    requests: kept,
    total,
    generatedAt: input.now,
    ...(kept.length < total ? { left: total - kept.length } : {}),
  };
}

interface Draft {
  readonly id: string;
  readonly employee: RequestEmployee;
  readonly said: string;
  readonly at: string;
  readonly queued: boolean;
  readonly toAll: boolean;
  readonly chain: readonly TurnView[];
  readonly chainIds: ReadonlySet<string>;
}

/** Everything reachable from one turn by the links above, oldest first. */
function reach(
  start: string,
  byId: ReadonlyMap<string, TurnView>,
  next: ReadonlyMap<string, readonly string[]>,
): TurnView[] {
  const found: TurnView[] = [];
  const seen = new Set<string>();
  const queue = [start];
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const turn = byId.get(id);
    if (!turn) continue;
    found.push(turn);
    queue.push(...(next.get(id) ?? []));
  }
  return found.sort(byStarted);
}

function rowOf(
  draft: Draft,
  note: WaitNote | undefined,
  notices: readonly WorkNotice[],
  schedules: readonly Schedule[],
  pages: readonly PageView[],
  seen: ReadonlySet<string>,
  nameOf: (id: string) => string,
  measured?: ReadonlyMap<string, number>,
): RequestView {
  const newest = draft.chain[draft.chain.length - 1];
  const running = draft.chain.filter(
    (one) => one.status === "starting" || one.status === "running",
  );
  const waiting = waitingOf(draft, note, running, notices, schedules, nameOf);
  const answered = [...draft.chain]
    .reverse()
    .find((one) => one.reply.trim() !== "");
  const state: RequestState = draft.queued
    ? "waiting"
    : running.length > 0
      ? "running"
      : waiting.kind !== "none"
        ? "waiting"
        : newest?.status === "failed"
          ? newest.stopped === true
            ? "stopped"
            : "failed"
          : "done";
  return {
    id: draft.id,
    employeeId: draft.employee.id,
    employeeName: draft.employee.name,
    employeeTitle: draft.employee.title,
    said: draft.said,
    at: draft.at,
    queued: draft.queued,
    toAll: draft.toAll,
    state,
    waiting,
    reply: answered?.reply ?? "",
    replyTurnId: answered?.id ?? null,
    error: newest?.status === "failed" ? newest.error : "",
    finishedAt: answered?.finishedAt ?? null,
    helpers: helpersOf(draft, nameOf),
    pages: pages
      .filter((one) => draft.chainIds.has(one.turnId))
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)),
    unread:
      answered !== undefined && answered.finishedAt !== null
        ? !seen.has(answered.id)
        : false,
    ...(measured ? { tokens: tokensOf(draft.chain, measured) } : {}),
  };
}

/** The tokens of a request's turns, and the ended ones nobody measured. */
function tokensOf(
  chain: readonly TurnView[],
  measured: ReadonlyMap<string, number>,
): { measured: number; unmeasured: number } {
  let total = 0;
  let unmeasured = 0;
  for (const turn of chain) {
    const tokens = measured.get(turn.id);
    if (tokens !== undefined) total += tokens;
    else if (turn.status !== "starting" && turn.status !== "running")
      unmeasured += 1;
  }
  return { measured: total, unmeasured };
}

function waitingOf(
  draft: Draft,
  note: WaitNote | undefined,
  running: readonly TurnView[],
  notices: readonly WorkNotice[],
  schedules: readonly Schedule[],
  nameOf: (id: string) => string,
): RequestWaiting {
  if (draft.queued) return { kind: "free", who: draft.employee.name };
  if (running.length > 0)
    return { kind: "answer", who: namesOf(running, nameOf) };
  if (note?.ownerAction === true) return { kind: "owner", what: note.what };
  const resume = schedules
    .filter(
      (one) =>
        one.resume !== undefined &&
        one.pausedBy === undefined &&
        draft.chainIds.has(one.resume.turnId),
    )
    .sort(byAt)[0];
  if (resume) return { kind: "resume", at: resume.at };
  const result = notices.filter((one) => draft.chainIds.has(one.turnId));
  if (result.length > 0)
    return {
      kind: "result",
      who: unique(result.map((one) => nameOf(one.to))),
    };
  if (note) return { kind: "note", what: note.what, nextCheck: note.nextCheck };
  const booked = schedules
    .filter(
      (one) =>
        one.resume === undefined &&
        one.pausedBy === undefined &&
        one.granted?.turnId !== undefined &&
        draft.chainIds.has(one.granted.turnId),
    )
    .sort(byAt)[0];
  if (booked)
    return {
      kind: "schedule",
      at: booked.at,
      what: booked.text,
      repeat: booked.repeat ? repeatText(booked.repeat) : "",
    };
  return { kind: "none" };
}

/** Everybody who worked on it besides the employee asked, newest turn each. */
function helpersOf(
  draft: Draft,
  nameOf: (id: string) => string,
): RequestHelper[] {
  const newest = new Map<string, TurnView>();
  for (const turn of draft.chain) {
    if (turn.employeeId === draft.employee.id) continue;
    const kept = newest.get(turn.employeeId);
    if (!kept || kept.startedAt < turn.startedAt)
      newest.set(turn.employeeId, turn);
  }
  return [...newest.entries()]
    .map(([id, turn]) => ({ id, name: nameOf(id), state: turn.status }))
    .sort((a, b) => (a.name < b.name ? -1 : 1));
}

function namesOf(
  turns: readonly TurnView[],
  nameOf: (id: string) => string,
): string[] {
  return unique(turns.map((one) => nameOf(one.employeeId)));
}

function unique(names: readonly string[]): string[] {
  return [...new Set(names)];
}

function newestTurn(turns: readonly TurnView[]): TurnView | null {
  let newest: TurnView | null = null;
  for (const turn of turns)
    if (!newest || newest.startedAt < turn.startedAt) newest = turn;
  return newest;
}

function byStarted(a: TurnView, b: TurnView): number {
  if (a.startedAt !== b.startedAt) return a.startedAt < b.startedAt ? -1 : 1;
  return a.id < b.id ? -1 : 1;
}

function byAt(a: { readonly at: string }, b: { readonly at: string }): number {
  return a.at < b.at ? -1 : a.at > b.at ? 1 : 0;
}

function byNewest(a: RequestView, b: RequestView): number {
  if (a.at !== b.at) return a.at < b.at ? 1 : -1;
  return a.id < b.id ? 1 : -1;
}
