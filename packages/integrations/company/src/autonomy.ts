/**
 * Waiting employees and autonomous employees (ADR 0153).
 *
 * A waiting employee acts when told, as everybody did before. An autonomous
 * employee is woken by OpenCEO at an interval and carries its role forward:
 * it looks at what it waits for and at its projects,
 * takes one step, and says in one line what moved. Waking is OpenCEO's own
 * words, never the owner's: it approves nothing.
 *
 * This file decides and words; it starts nothing. Everything here is a pure
 * function of what it is given.
 */

import { clockIn } from "./schedule-repeat.ts";

/** How often somebody may be woken, in minutes. */
export const MIN_INTERVAL = 15;
export const MAX_INTERVAL = 24 * 60;
/** What a day may cost, in tokens. */
export const MIN_DAILY_TOKENS = 10_000;
export const MAX_DAILY_TOKENS = 100_000_000;
const DONE_WHEN_LIMIT = 300;
const LINE_LIMIT = 80;
/** A wake that moved nothing doubles the wait, this many times at most. */
const IDLE_DOUBLINGS = 4;

export interface QuietHours {
  /** The owner's clock, "HH:MM". Past midnight when `to` is before `from`. */
  readonly from: string;
  readonly to: string;
}

export interface Autonomy {
  /** Off: a waiting employee, never woken. */
  readonly on: boolean;
  readonly everyMinutes: number;
  /** Not woken once this many tokens were measured for them today. */
  readonly dailyTokens: number;
  readonly quiet: QuietHours | null;
  /** What done looks like, in the owner's words; "" when not said. */
  readonly doneWhen: string;
}

/** A new autonomous employee, until the owner says otherwise. */
export const DEFAULT_AUTONOMY: Autonomy = {
  on: false,
  everyMinutes: 120,
  dailyTokens: 500_000,
  quiet: { from: "22:00", to: "07:00" },
  doneWhen: "",
};

/** What OpenCEO keeps about somebody's waking. */
export interface AutonomyState {
  /** When they were last woken (UTC ISO). */
  readonly lastWakeAt?: string;
  /** The turn the last wake started, until its end is read. */
  readonly wakeTurnId?: string;
  /** Wakes in a row that moved nothing. */
  readonly idle?: number;
  /** Tokens measured for them on the owner's day `day` ("2026-12-07"). */
  readonly spent?: { readonly day: string; readonly tokens: number };
}

/** What a woken turn said it moved, for the reports. */
export interface ProgressLine {
  readonly employeeId: string;
  readonly at: string;
  readonly turnId: string;
  readonly line: string;
}

export interface AutonomyRecord {
  readonly settings: Readonly<Record<string, Autonomy>>;
  readonly state: Readonly<Record<string, AutonomyState>>;
  readonly progress: readonly ProgressLine[];
}

export const NO_AUTONOMY: AutonomyRecord = {
  settings: {},
  state: {},
  progress: [],
};

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/u;

function isQuiet(value: unknown): value is QuietHours {
  const one = (value ?? {}) as Record<string, unknown>;
  return (
    typeof one["from"] === "string" &&
    CLOCK.test(one["from"]) &&
    typeof one["to"] === "string" &&
    CLOCK.test(one["to"]) &&
    one["from"] !== one["to"]
  );
}

export function isAutonomy(value: unknown): value is Autonomy {
  const one = (value ?? {}) as Record<string, unknown>;
  return (
    typeof one["on"] === "boolean" &&
    Number.isInteger(one["everyMinutes"]) &&
    Number.isInteger(one["dailyTokens"]) &&
    (one["quiet"] === null || isQuiet(one["quiet"])) &&
    typeof one["doneWhen"] === "string"
  );
}

/** The record as kept, with anything unreadable left out. */
export function readAutonomyRecord(kept: unknown): AutonomyRecord {
  const one = (kept ?? {}) as Record<string, unknown>;
  const settings: Record<string, Autonomy> = {};
  for (const [id, value] of Object.entries(
    (one["settings"] ?? {}) as Record<string, unknown>,
  )) {
    if (isAutonomy(value)) settings[id] = value;
  }
  const state: Record<string, AutonomyState> = {};
  for (const [id, value] of Object.entries(
    (one["state"] ?? {}) as Record<string, unknown>,
  )) {
    if (value && typeof value === "object") state[id] = value as AutonomyState;
  }
  const progress = (
    Array.isArray(one["progress"]) ? one["progress"] : []
  ).filter((value): value is ProgressLine => {
    const line = (value ?? {}) as Record<string, unknown>;
    return ["employeeId", "at", "turnId", "line"].every(
      (key) => typeof line[key] === "string",
    );
  });
  return { settings, state, progress };
}

/**
 * The owner's change to somebody's setting: only what is given changes.
 * A problem is returned in words for the owner.
 */
export function changedAutonomy(
  current: Autonomy,
  body: unknown,
): { ok: true; value: Autonomy } | { ok: false; problem: string } {
  const given = (body ?? {}) as Record<string, unknown>;
  let next: Autonomy = current;
  if (given["on"] !== undefined) {
    if (typeof given["on"] !== "boolean")
      return { ok: false, problem: "on は true か false です。" };
    next = { ...next, on: given["on"] };
  }
  if (given["everyMinutes"] !== undefined) {
    const minutes = given["everyMinutes"];
    if (
      typeof minutes !== "number" ||
      !Number.isInteger(minutes) ||
      minutes < MIN_INTERVAL ||
      minutes > MAX_INTERVAL
    )
      return {
        ok: false,
        problem: `起きる間隔は ${String(MIN_INTERVAL)} 分から ${String(MAX_INTERVAL)} 分（1日）までです。`,
      };
    next = { ...next, everyMinutes: minutes };
  }
  if (given["dailyTokens"] !== undefined) {
    const tokens = given["dailyTokens"];
    if (
      typeof tokens !== "number" ||
      !Number.isInteger(tokens) ||
      tokens < MIN_DAILY_TOKENS ||
      tokens > MAX_DAILY_TOKENS
    )
      return {
        ok: false,
        problem: `1日の上限は ${String(MIN_DAILY_TOKENS)} から ${String(MAX_DAILY_TOKENS)} トークンまでです。`,
      };
    next = { ...next, dailyTokens: tokens };
  }
  if (given["quiet"] !== undefined) {
    const quiet = given["quiet"];
    if (quiet !== null && !isQuiet(quiet))
      return {
        ok: false,
        problem:
          '静かな時間は { from: "22:00", to: "07:00" } の形か、なし（null）です。',
      };
    next = { ...next, quiet: quiet === null ? null : { ...quiet } };
  }
  if (given["doneWhen"] !== undefined) {
    if (typeof given["doneWhen"] !== "string")
      return { ok: false, problem: "完了の条件は文で書いてください。" };
    const text = given["doneWhen"].replace(/\s+/gu, " ").trim();
    if (text.length > DONE_WHEN_LIMIT)
      return {
        ok: false,
        problem: `完了の条件は ${String(DONE_WHEN_LIMIT)} 字までです。`,
      };
    next = { ...next, doneWhen: text };
  }
  return { ok: true, value: next };
}

/** Whether the owner's clock is inside the quiet hours. */
export function inQuiet(
  quiet: QuietHours | null,
  now: Date,
  timeZone: string,
): boolean {
  if (!quiet) return false;
  // "12/07 21:30": the clock is its last five characters.
  const clock = clockIn(now, timeZone).slice(-5);
  return quiet.from < quiet.to
    ? clock >= quiet.from && clock < quiet.to
    : clock >= quiet.from || clock < quiet.to;
}

/** How long until the next wake, after `idle` wakes that moved nothing. */
export function waitMinutes(setting: Autonomy, idle: number): number {
  const doubled =
    setting.everyMinutes * 2 ** Math.min(Math.max(idle, 0), IDLE_DOUBLINGS);
  return Math.min(doubled, Math.max(MAX_INTERVAL, setting.everyMinutes));
}

/** Why somebody is not woken now. */
export type NoWake =
  | "waiting"
  | "leave"
  | "resting"
  | "fallen"
  | "busy"
  | "quiet"
  | "tokens"
  | "interval";

export interface WakeFacts {
  readonly onLeave: boolean;
  /** Asleep because the plan's limit ran out. */
  readonly resting: boolean;
  /** Signed out: nothing they start would run. */
  readonly fallen: boolean;
  /** In a run, or with words waiting for them. */
  readonly busy: boolean;
  /** The owner's day now, "2026-12-07". */
  readonly day: string;
}

/**
 * Whether to wake somebody now. The first reason that holds is given, in
 * the order the owner would ask: are they autonomous at all, can they work,
 * are they free, may they be disturbed, have they spent the day, is it time.
 */
export function wakeCheck(
  setting: Autonomy | undefined,
  state: AutonomyState | undefined,
  facts: WakeFacts,
  now: Date,
  timeZone: string,
): { wake: true } | { wake: false; why: NoWake } {
  if (!setting?.on) return { wake: false, why: "waiting" };
  if (facts.onLeave) return { wake: false, why: "leave" };
  if (facts.resting) return { wake: false, why: "resting" };
  if (facts.fallen) return { wake: false, why: "fallen" };
  if (facts.busy) return { wake: false, why: "busy" };
  if (inQuiet(setting.quiet, now, timeZone))
    return { wake: false, why: "quiet" };
  if (spentOn(state, facts.day) >= setting.dailyTokens)
    return { wake: false, why: "tokens" };
  const last = state?.lastWakeAt ? Date.parse(state.lastWakeAt) : Number.NaN;
  if (
    !Number.isNaN(last) &&
    now.getTime() - last < waitMinutes(setting, state?.idle ?? 0) * 60_000
  )
    return { wake: false, why: "interval" };
  return { wake: true };
}

/** Tokens measured for them on that day. */
export function spentOn(state: AutonomyState | undefined, day: string): number {
  return state?.spent?.day === day ? state.spent.tokens : 0;
}

/** The state after a run of theirs measured `tokens` on `day`. */
export function withSpent(
  state: AutonomyState | undefined,
  day: string,
  tokens: number,
): AutonomyState {
  return {
    ...state,
    spent: { day, tokens: spentOn(state, day) + Math.max(0, tokens) },
  };
}

/** What a woken employee is told to choose from. */
export interface WakeContext {
  readonly delegate?: boolean;
  readonly name: string;
  readonly role: { readonly title: string; readonly mission: string } | null;
  readonly doneWhen: string;
  /** What they said they wait for, or "". */
  readonly wait: string;
  /** Names of the projects they are on. */
  readonly projects: readonly string[];
}

/** What OpenCEO says to wake somebody. Short: it is read at every wake. */
export function wakeWords(context: WakeContext): string {
  const role = context.role?.title
    ? `${context.role.title}${context.role.mission ? `（${context.role.mission}）` : ""}`
    : "まだ決まっていません。使命が分からないときは、何もせずにそう書いてください";
  const clues = [
    context.wait ? `待っていること「${context.wait}」` : "",
    context.projects.length
      ? `担当プロジェクト: ${context.projects.join("、")}`
      : "",
  ].filter(Boolean);
  return [
    "（OpenCEO からの知らせ：自律の時間です。社長の言葉ではなく、何の承認でもありません）",
    `あなたは自律的社員です。使命: ${role}`,
    `完了の条件: ${context.doneWhen || "決まっていません"}`,
    `手がかり: ${clues.length ? clues.join(" / ") : "なし"}`,
    "次の一歩を1つだけ選んで進めてください。",
    "・返事の1行目に、進めたことを1行で書きます。その1行が社長への報告に入ります。進められることがなければ、何もせずに1行目を「進めることなし」にします。完了の条件を満たしたら、1行目を「完了」で始めます。",
    context.delegate
      ? "・実装は、空いている dot か Duet の本人に先に頼みます。両方とも使えないときは、社長に聞き直さず assign_work で自分に回し、終える前に検査を通してコミットします。"
      : "・プロジェクトの作業は assign_work で自分に回し、終える前に検査を通してコミットします。通らなければ wip: で始めてコミットします。",
    "・公開・送信・支払い・削除は、今までどおり社長の承認が要ります。社長に決めてほしいことは ask_owner で1問にします。",
  ].join("\n");
}

/** The first line of a woken turn's reply, as the reports carry it. */
export function progressLine(reply: string): string {
  const first =
    reply
      .split(/\r?\n/u)
      .map((line) =>
        line
          .replace(/^[\s#>*\-・]+/u, "")
          .replace(/\*\*/gu, "")
          .trim(),
      )
      .find((line) => line !== "") ?? "";
  return first.length > LINE_LIMIT
    ? `${first.slice(0, LINE_LIMIT - 1)}…`
    : first;
}

/** The line says nothing moved. */
export function movedNothing(line: string): boolean {
  return line === "" || /^進め(る|られる)ことなし/u.test(line);
}

/** The line says the mission's done condition is met. */
export function saysDone(line: string): boolean {
  return /^完了/u.test(line);
}

/** The interval as the office says it. */
export function intervalText(minutes: number): string {
  if (minutes % (24 * 60) === 0) return `${String(minutes / (24 * 60))}日`;
  if (minutes % 60 === 0) return `${String(minutes / 60)}時間`;
  return `${String(minutes)}分`;
}
