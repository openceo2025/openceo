/**
 * What waits for the owner, and how hard to call them (ADR 0102).
 *
 * An employee who stops for the owner — a request for approval, a question,
 * a reply, a lost sign-in — waits until the owner notices. An employee
 * working the PC itself (computer use: the desktop, Chrome, a one-at-a-time
 * foundation such as R10) is worse: the owner keeps their hands off the PC
 * and holds back other work meanwhile. Those calls are urgent, and repeated
 * until answered.
 *
 * Pure: the company's view in, the calls out. Sending them is the watch's.
 */

import { DEFAULT_TIME_ZONE, clockIn, nextAt } from "./schedule-repeat.ts";
import type { CompanyView, EmployeeView, TurnView } from "./types.ts";

export type CallKind =
  | "approval"
  | "question"
  | "reply"
  | "fallen"
  | "credit"
  | "needed"
  | "missed"
  | "decision"
  | "digest"
  | "hold";

export interface AttentionCall {
  /** The same call keeps the same key until it is answered. */
  readonly key: string;
  readonly kind: CallKind;
  readonly employeeId: string;
  readonly name: string;
  /** The employee works the PC itself: the owner is holding off (ADR 0102). */
  readonly urgent: boolean;
  /**
   * Which work it is about (CO-076): the project's name for work in a
   * project, "" for a conversation.
   */
  readonly project: string;
  readonly turnId?: string;
  /** The owner's words the conversation or work began with, short. */
  readonly about: string;
  /** Why a scheduled run could not start, short (CO-120). */
  readonly reason?: string;
  /**
   * When it began to wait, where the record says so: a restart or a reload
   * goes on with its reminders instead of starting them again (CO-128).
   */
  readonly since?: string;
  /**
   * A morning or evening report (ADR 0153): how many moved, stopped and
   * need the owner. Numbers only, so a call can leave this PC.
   */
  readonly counts?: readonly [number, number, number];
  /** The owner's clock, for a call that keeps quiet at night (ADR 0175). */
  readonly timeZone?: string;
}

/**
 * The tools and MCP servers that drive the desktop or a browser. Matched
 * against a step's tool and server names, as the bridge reports them.
 */
export const COMPUTER_USE =
  /computer[-_ ]?use|claude[-_]in[-_]chrome|chrome|browser|playwright|puppeteer|desktop/iu;

/** Whether one recorded step drove the desktop or a browser. */
export function drivesThePc(step: Readonly<Record<string, unknown>>): boolean {
  const payload = (step["payload"] ?? {}) as Record<string, unknown>;
  return [payload["tool"], payload["server"]].some(
    (one) => typeof one === "string" && COMPUTER_USE.test(one),
  );
}

/**
 * Whether the employee is working the PC itself now: holding a one-at-a-time
 * foundation, or in a run that drove the desktop or a browser. A turn that
 * ended works nothing (CO-128); `stoppedAsking` says whether it stopped for
 * the owner.
 */
export function worksThePc(
  employee: EmployeeView,
  view: Pick<CompanyView, "foundations">,
): boolean {
  if ((view.foundations ?? []).some((one) => one.holder === employee.id))
    return true;
  if (employee.lastTurn?.computerUse === true && isRunning(employee.lastTurn))
    return true;
  return employee.recentSteps.some(drivesThePc);
}

function isRunning(turn: TurnView): boolean {
  return turn.status === "starting" || turn.status === "running";
}

/**
 * Whether a turn that worked the PC ended asking the owner (ADR 0102): its
 * reply carries the owner's choices, as employees are told to write when
 * they stop midway, or ends with a question. A report of finished PC work
 * does neither.
 */
export function stoppedAsking(turn: TurnView | null | undefined): boolean {
  return (
    turn?.computerUse === true &&
    turn.status === "completed" &&
    (/^```(?:choices|選択)[ \t]*\r?$/mu.test(turn.reply) ||
      /[？?]\s*$/u.test(turn.reply))
  );
}

/** Everything that waits for the owner now, the urgent first. */
export function attentionCalls(view: CompanyView): AttentionCall[] {
  const calls: AttentionCall[] = [];
  for (const employee of view.employees) {
    if (employee.onLeave) continue;
    const working = worksThePc(employee, view);
    const call = (
      kind: CallKind,
      id: string,
      urgent: boolean,
      about: TurnView | null = employee.lastTurn,
      more: { readonly reason?: string; readonly since?: string } = {},
    ): void => {
      calls.push({
        key: `${kind}:${employee.id}:${id}`,
        kind,
        employeeId: employee.id,
        name: employee.name,
        ...(about ? { turnId: about.id } : {}),
        ...more,
        urgent,
        project: about?.projectId
          ? ((view.projects ?? []).find((one) => one.id === about.projectId)
              ?.name ?? "")
          : "",
        about: about ? shortWords(about.said) : "",
      });
    };
    const turn = employee.lastTurn;
    // The owner's newest report, even with a colleague's talk after it
    // (ADR 0104).
    const report =
      turn && !turn.from
        ? { turn, seen: employee.lastTurnSeen === true }
        : employee.ownerTurn
          ? { turn: employee.ownerTurn, seen: employee.ownerTurnSeen === true }
          : null;
    if (employee.approval) {
      call("approval", employee.approval.requestId, working);
    } else if (turn && isRunning(turn) && waitingForInput(employee)) {
      call("question", turn.id, working);
    }
    const inbox =
      employee.questions === undefined
        ? null
        : [
            ...employee.questions.flatMap((q) => q.answers),
            ...(employee.scheduleDigests ?? []).map((d) => d.notification),
          ];
    if (inbox)
      for (const entry of inbox) {
        // Only what reached the owner's desk calls them (ADR 0171).
        if (!entry.seen && !entry.held && entry.turn.status === "completed")
          call("reply", entry.turn.id, stoppedAsking(entry.turn), entry.turn);
      }
    if (
      !inbox &&
      report &&
      report.turn.status === "completed" &&
      !report.seen &&
      !(employee.approval && report.turn.id === turn?.id)
    ) {
      call("reply", report.turn.id, stoppedAsking(report.turn), report.turn);
    }
    // The sign-in lost in the middle of PC work stops that work.
    if (employee.fallen)
      call(
        "fallen",
        "signin",
        working || (turn?.computerUse === true && turn.status === "failed"),
      );
    // Their agency's money ran out (ADR 0178): one call for the failure that
    // says so, until the owner has read it. Nothing else wakes them, so no
    // more failures come to call again.
    if (employee.outOfCredit && turn && turn.status === "failed") {
      const read =
        (employee.lastTurnSeen === true && !turn.from) ||
        (inbox ?? []).some((entry) => entry.turn.id === turn.id && entry.seen);
      if (!read) call("credit", turn.id, false, turn);
    }
    // They said the owner must act for the work to go on (ADR 0104), and
    // it is not out of date (CO-108).
    const needed = (employee.pending ?? []).find(
      (one) =>
        one.kind === "waiting" && one.ownerAction && !one.stale && !one.held,
    );
    if (needed && needed.kind === "waiting") {
      // Urgent only when the PC work itself stopped for it (CO-128): said in
      // the run that works the PC now, or in one that ended asking.
      const midway =
        working &&
        turn !== null &&
        Date.parse(needed.at) >= Date.parse(turn.startedAt);
      call(
        "needed",
        needed.at,
        midway || stoppedAsking(report?.turn),
        employee.lastTurn,
        { since: needed.at },
      );
    }
    // A scheduled run that could not start (CO-120, ADR 0139). Not while
    // they sleep: a plan's limit carries the run on by itself (ADR 0110).
    // Nor out of credit: the one credit call says it (ADR 0178).
    if (!employee.resting && !employee.outOfCredit)
      for (const one of missedStarts(employee))
        // It never began, so it works nothing.
        call("missed", one.id, false, one.turn, {
          ...(one.reason ? { reason: one.reason } : {}),
        });
  }
  // What an employee asked the owner to decide (ADR 0153).
  for (const decision of view.decisions ?? []) {
    calls.push({
      key: `decision:${decision.employeeId}:${decision.id}`,
      kind: "decision",
      employeeId: decision.employeeId,
      name: decision.name,
      urgent: false,
      project: decision.project ?? "",
      about: shortWords(decision.question),
      ...(decision.since ? { since: decision.since } : {}),
      ...(view.timeZone ? { timeZone: view.timeZone } : {}),
    });
  }
  // The morning or evening report the owner has not read (ADR 0153). It is
  // OpenCEO's, so it names no employee.
  if (view.digest)
    calls.push({
      key: `digest:openceo:${view.digest.id}`,
      kind: "digest",
      employeeId: "",
      name: view.digest.title,
      urgent: false,
      project: "",
      about: "",
      counts: view.digest.counts,
      since: view.digest.at,
    });
  // An account waiting for the owner's own check (ADR 0154). OpenCEO's, so
  // it names no employee; the account and what showed stay on this PC.
  for (const hold of view.accountHolds ?? [])
    calls.push({
      key: `hold:openceo:${hold.account}`,
      kind: "hold",
      employeeId: "",
      name: hold.account,
      urgent: false,
      project: "",
      about: hold.reason,
      since: hold.since,
    });
  return calls.sort((a, b) => Number(b.urgent) - Number(a.urgent));
}

/**
 * How soon after it began a failed run counts as one that never started
 * (CO-120): the process did not start, or ended before it said anything.
 */
export const START_FAILURE_MS = 60_000;

/** A run that failed before it began its work, and not by the owner. */
export function failedAtStart(turn: TurnView): boolean {
  if (turn.status !== "failed" || turn.stopped === true) return false;
  if (turn.reply.trim()) return false;
  if (turn.runId === null) return true;
  const began = Date.parse(turn.startedAt);
  const ended = Date.parse(turn.finishedAt ?? "");
  return (
    Number.isFinite(began) &&
    Number.isFinite(ended) &&
    ended - began <= START_FAILURE_MS
  );
}

/** A failure's cause, without the ids, numbers and paths that differ each time. */
export function causeOf(error: string): string {
  return error
    .replace(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/giu,
      "#",
    )
    .replace(/\d+/gu, "#")
    .replace(/\s+/gu, " ")
    .trim()
    .slice(0, 120);
}

/**
 * The schedules whose newest occurrence could not start and is not read yet,
 * one call each (CO-120). Occurrences before it that failed the same way
 * are the same call: the key names the first of them, so a schedule that
 * keeps failing for the same cause calls once, not every time it comes.
 */
function missedStarts(
  employee: EmployeeView,
): { id: string; turn: TurnView; reason: string }[] {
  const bySchedule = new Map<string, TurnView[]>();
  // Digests come newest first.
  for (const digest of employee.scheduleDigests ?? []) {
    const schedule = digest.source.scheduleId ?? `turn-${digest.id}`;
    const list = bySchedule.get(schedule) ?? [];
    list.push(digest.notification.turn);
    bySchedule.set(schedule, list);
  }
  const out: { id: string; turn: TurnView; reason: string }[] = [];
  for (const [schedule, turns] of bySchedule) {
    const newest = turns[0];
    if (!newest || !failedAtStart(newest)) continue;
    const digest = (employee.scheduleDigests ?? []).find(
      (one) => one.notification.turn.id === newest.id,
    );
    if (digest?.notification.seen) continue;
    const cause = causeOf(newest.error);
    let first = newest;
    for (const turn of turns.slice(1)) {
      if (!failedAtStart(turn) || causeOf(turn.error) !== cause) break;
      first = turn;
    }
    out.push({
      id: `${schedule}:${first.id}`,
      turn: newest,
      reason: shortWords(newest.error, 80),
    });
  }
  return out;
}

/** Somebody's words, on one line and short enough for a notification. */
function shortWords(text: string, max = 40): string {
  const line = text.replace(/\s+/gu, " ").trim();
  return line.length > max ? `${line.slice(0, max)}…` : line;
}

/** The run's newest step asks the owner something (AskUserQuestion). */
function waitingForInput(employee: EmployeeView): boolean {
  const last = employee.recentSteps.at(-1);
  const payload = (last?.["payload"] ?? {}) as Record<string, unknown>;
  return payload["activity"] === "waiting_for_input";
}

/**
 * When to call again, in minutes after the first call, by how many calls
 * were made. Urgent calls go on until answered or six calls; an approval
 * three times; anything else once. A decision goes on after these, every
 * `DECISION_EVERY_MINUTES` (ADR 0175).
 */
export function reminderMinutes(call: AttentionCall): readonly number[] {
  if (call.urgent) return [0, 2, 5, 10, 20, 40];
  if (
    call.kind === "approval" ||
    call.kind === "question" ||
    call.kind === "needed" ||
    call.kind === "decision" ||
    call.kind === "hold"
  )
    return [0, 10, 30];
  return [0];
}

/** After its first calls, a decision calls this often until it is settled. */
export const DECISION_EVERY_MINUTES = 120;
/** A decision does not ring from 23:00 to 7:00 on the owner's clock. */
const QUIET = { from: "23:00", until: "07:00" } as const;

function quietAt(call: AttentionCall, time: number): boolean {
  if (call.kind !== "decision") return false;
  const zone = call.timeZone ?? DEFAULT_TIME_ZONE;
  const clock = clockIn(new Date(time), zone).slice(-5);
  return clock >= QUIET.from || clock < QUIET.until;
}

/** The moment itself, or the morning after it when it falls in the quiet. */
function afterQuiet(call: AttentionCall, time: number): number {
  if (!quietAt(call, time)) return time;
  return nextAt(
    { every: "day", time: QUIET.until },
    new Date(time),
    call.timeZone ?? DEFAULT_TIME_ZONE,
  ).getTime();
}

/**
 * How many calls should have gone out by now, counted from when it began to
 * wait. Nothing but that moment and the clock goes into it, so the server
 * and an open office agree, and a restart finds its place again (ADR 0175).
 */
export function callsDue(
  call: AttentionCall,
  first: number,
  now: number,
): number {
  const plan = reminderMinutes(call).map((one) => first + one * 60_000);
  if (call.kind !== "decision") return plan.filter((at) => at <= now).length;
  let count = 0;
  let last = Number.NEGATIVE_INFINITY;
  for (const planned of plan) {
    const at = afterQuiet(call, planned);
    if (at > now) return count;
    // What the night held back rings once in the morning, not three times.
    if (at > last) count += 1;
    last = at;
  }
  for (;;) {
    last = afterQuiet(call, last + DECISION_EVERY_MINUTES * 60_000);
    if (last > now) return count;
    count += 1;
  }
}

/** When something began to wait, and how many calls were made for it. */
export interface Called {
  readonly first: number;
  readonly sent: number;
}

function waitedSince(call: AttentionCall, now: number): number | null {
  const since = Date.parse(call.since ?? "");
  return Number.isFinite(since) && since <= now ? since : null;
}

/**
 * How far the calls of something that already waited when the watch began
 * had come: counted from when it began to wait, where that is known, so a
 * restart or a reload does not say the same thing over again (CO-128).
 */
export function calledSoFar(call: AttentionCall, now: number): Called {
  const since = waitedSince(call, now);
  if (since === null) return { first: now, sent: 1 };
  return { first: since, sent: callsDue(call, since, now) };
}

/**
 * Whether to call now, for the server's watch and an open office alike:
 * `count` is which call it is, or 0 for none. `opening` is the first look,
 * which only notes what already waits. Calls that came due together (the PC
 * slept, the night ended) go out as one (ADR 0175).
 */
export function nextCall(
  call: AttentionCall,
  known: Called | undefined,
  now: number,
  opening: boolean,
): { readonly called: Called; readonly count: number } {
  if (!known && opening) return { called: calledSoFar(call, now), count: 0 };
  const at = known ?? {
    first: (call.kind === "decision" ? waitedSince(call, now) : null) ?? now,
    sent: 0,
  };
  const due = quietAt(call, now) ? 0 : callsDue(call, at.first, now);
  return due > at.sent
    ? { called: { first: at.first, sent: due }, count: due }
    : { called: at, count: 0 };
}

/**
 * The page a call opens by itself: a decision's, where it is answered
 * (ADR 0175). "" for a call the office opens.
 */
export function callPage(key: string): string {
  const id = /^decision:[^:]*:([\w-]+)$/u.exec(key)?.[1];
  return id ? `/report/${id}/` : "";
}

export interface AttentionNote {
  readonly key: string;
  readonly kind: CallKind;
  readonly title: string;
  /**
   * Who and which work, and what to do: no command, path, reply or the
   * owner's words (INV-017). It may leave this PC (a push to the phone).
   */
  readonly body: string;
  /**
   * The owner's words the work began with, for what stays on this PC (the
   * Windows notification). Never sent elsewhere. A decision has none: its
   * page is one touch away (ADR 0175).
   */
  readonly detail: string;
  /** The employee the call is from, so opening it opens their talk. */
  readonly employeeId: string;
  readonly urgent: boolean;
  /** 1 for the first call, 2 for the first reminder, and so on. */
  readonly count: number;
}

/** What a call says, in the owner's words. */
export function noteFor(call: AttentionCall, count: number): AttentionNote {
  const what: Record<CallKind, string> = {
    approval: `${call.name}が許可を待っています`,
    question: `${call.name}が質問しています`,
    reply: `【返信あり】${call.name}から返事があります`,
    fallen: `${call.name}が倒れています（ログインが切れました）`,
    credit: `${call.name}の派遣元の残高が切れています`,
    needed: `${call.name}が社長の操作を待っています`,
    missed: `${call.name}の予定が始まれませんでした`,
    decision: `${call.name}が決めてほしいことがあります`,
    digest: call.name,
    hold: "あなたの確認を待っているアカウントがあります",
  };
  const again = count > 1 ? `（${String(count)}回目）` : "";
  // Which work (CO-076): a project's work, or a conversation.
  const which =
    call.kind === "decision"
      ? "判断"
      : call.project
        ? `「${call.project}」の仕事`
        : "会話";
  // A report says its three numbers and nothing else: who and what stay on
  // this PC (INV-017).
  // A hold says what to do and nothing of which account: that stays on
  // this PC (INV-017).
  if (call.kind === "hold") {
    return {
      key: call.key,
      kind: call.kind,
      employeeId: "",
      title: `${what.hold}${again}`,
      body: "人間確認などが出たアカウントを、OpenCEO が止めています。確認を通したら、開いて止めを外してください。",
      detail: `止めてあるアカウント: ${call.name}（${call.about}）`,
      urgent: false,
      count,
    };
  }
  if (call.kind === "digest") {
    const [moved, stopped, needs] = call.counts ?? [0, 0, 0];
    return {
      key: call.key,
      kind: call.kind,
      employeeId: "",
      title: `${what.digest}${again}`,
      body: `進んだこと ${String(moved)}件・止まっていること ${String(stopped)}件・社長に要ること ${String(needs)}件。開くと、3行の報告が出ます。`,
      detail: "",
      urgent: false,
      count,
    };
  }
  return {
    key: call.key,
    kind: call.kind,
    employeeId: call.employeeId,
    title: `${call.urgent ? "【社長の返事待ち・PC作業】" : ""}${what[call.kind]}${again}`,
    body: `${call.name}・${which}。${
      call.urgent
        ? "PC やブラウザを使う作業の途中で、社長の返事を待っています。開くと、この件の話が出ます。"
        : call.kind === "fallen"
          ? "開いて、起こしてください。"
          : call.kind === "credit"
            ? "入金するか、社員管理でモデルを変えてください。それまで自動では起こしません。"
            : call.kind === "missed"
              ? "予定の時刻に起動できず、この回は何もしていません。開くと、この件の話が出ます。"
              : call.kind === "decision"
                ? "開くと、問いと答えのボタンが出ます。"
                : "開くと、この件の話が出ます。"
    }`,
    // Why it could not start stays on this PC with the owner's words.
    detail: [
      call.about && call.kind !== "decision" ? `依頼:「${call.about}」` : "",
      call.kind === "missed" && call.reason ? `理由: ${call.reason}` : "",
    ]
      .filter(Boolean)
      .join(" "),
    urgent: call.urgent,
    count,
  };
}
