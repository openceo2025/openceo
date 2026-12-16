/**
 * The morning and evening report: three lines from the company's own
 * records, no model (ADR 0153).
 *
 * About one in ten of the owner's words was "how do things stand?". Twice a
 * day OpenCEO says it first: what moved, what stopped (who, why, back when),
 * and what needs the owner. Each line is short enough for a phone's
 * notification; the names behind a number come after it.
 */

import { clockIn, nextAt } from "./schedule-repeat.ts";

export const DIGEST_TIMES = ["08:00", "21:00"] as const;
const LINE_LIMIT = 160;

export interface Digest {
  readonly id: string;
  readonly at: string;
  readonly title: string;
  /** What moved, what stopped, what needs the owner. */
  readonly lines: readonly [string, string, string];
  /** How many in each line, for a call that names no work. */
  readonly counts: readonly [number, number, number];
  /** When the owner read it, or it had nothing to say. */
  readonly readAt?: string;
}

export function isDigest(value: unknown): value is Digest {
  const one = (value ?? {}) as Record<string, unknown>;
  return (
    ["id", "at", "title"].every((key) => typeof one[key] === "string") &&
    Array.isArray(one["lines"]) &&
    one["lines"].length === 3 &&
    Array.isArray(one["counts"]) &&
    one["counts"].length === 3
  );
}

export interface DigestInput {
  /** Owner's requests finished since the last report: who, what. */
  readonly requests: readonly {
    readonly name: string;
    readonly said: string;
  }[];
  /** Work finished since. */
  readonly work: readonly { readonly name: string; readonly said: string }[];
  /** What autonomous employees said they moved (ADR 0153). */
  readonly progress: readonly {
    readonly name: string;
    readonly line: string;
  }[];
  /** Decisions that went on with their default, unanswered (ADR 0175). */
  readonly defaulted: readonly {
    readonly name: string;
    readonly question: string;
    readonly answer: string;
  }[];
  /** Who is stopped, why, and when back ("" when unknown). */
  readonly stopped: readonly {
    readonly name: string;
    readonly why: string;
    readonly back: string;
  }[];
  readonly decisions: readonly {
    readonly name: string;
    readonly question: string;
  }[];
  readonly approvals: readonly string[];
  /** Who said the owner must act (ADR 0104). */
  readonly ownerWaits: readonly {
    readonly name: string;
    readonly what: string;
  }[];
}

function short(text: string, size = 16): string {
  const line = text.replace(/\s+/gu, " ").trim();
  return line.length > size ? `${line.slice(0, size)}…` : line;
}

function fit(text: string): string {
  return text.length > LINE_LIMIT ? `${text.slice(0, LINE_LIMIT - 1)}…` : text;
}

/** The three lines, and how many in each. */
export function digestLines(input: DigestInput): {
  lines: [string, string, string];
  counts: [number, number, number];
} {
  const moved = [
    // First: the owner has not said a word about these.
    ...input.defaulted.map(
      (one) =>
        `${one.name}「${short(one.question)}」は既定の「${short(one.answer)}」`,
    ),
    ...input.requests.map((one) => `${one.name}「${short(one.said)}」`),
    ...input.work.map((one) => `${one.name}「${short(one.said)}」`),
    ...input.progress.map((one) => `${one.name}「${short(one.line, 24)}」`),
  ];
  const movedCount =
    input.defaulted.length +
    input.requests.length +
    input.work.length +
    input.progress.length;
  const parts = [
    input.defaulted.length
      ? `既定で進めた判断${String(input.defaulted.length)}件`
      : "",
    input.requests.length ? `依頼${String(input.requests.length)}件` : "",
    input.work.length ? `作業${String(input.work.length)}件` : "",
    input.progress.length ? `自律${String(input.progress.length)}件` : "",
  ].filter(Boolean);
  const first = movedCount
    ? `進んだこと: ${parts.join("・")}（${moved.slice(0, 3).join("、")}${moved.length > 3 ? " ほか" : ""}）`
    : "進んだこと: なし";
  const second = input.stopped.length
    ? `止まっていること: ${input.stopped
        .map(
          (one) =>
            `${one.name}（${one.why}${one.back ? `・${one.back}に戻る` : ""}）`,
        )
        .join("、")}`
    : "止まっていること: なし";
  const needs = [
    input.decisions.length
      ? `判断${String(input.decisions.length)}件（${input.decisions
          .slice(0, 2)
          .map((one) => `${one.name}「${short(one.question, 20)}」`)
          .join("、")}）`
      : "",
    input.approvals.length
      ? `許可${String(input.approvals.length)}件（${input.approvals.slice(0, 3).join("、")}）`
      : "",
    input.ownerWaits.length
      ? `社長の操作${String(input.ownerWaits.length)}件（${input.ownerWaits
          .slice(0, 2)
          .map((one) => `${one.name}「${short(one.what, 20)}」`)
          .join("、")}）`
      : "",
  ].filter(Boolean);
  const third = needs.length
    ? `社長に要ること: ${needs.join("・")}`
    : "社長に要ること: なし";
  return {
    lines: [fit(first), fit(second), fit(third)],
    counts: [
      movedCount,
      input.stopped.length,
      input.decisions.length + input.approvals.length + input.ownerWaits.length,
    ],
  };
}

/** The newest of one report time that has come, in the owner's zone. */
function lastAt(time: string, now: Date, timeZone: string): Date {
  const day = 24 * 3600_000;
  const daily = { every: "day", time } as const;
  let at = nextAt(daily, new Date(now.getTime() - 2 * day), timeZone);
  for (let step = 0; step < 4; step += 1) {
    const next = nextAt(daily, at, timeZone);
    if (next.getTime() > now.getTime()) break;
    at = next;
  }
  return at;
}

/** The newest report time that has come: 8:00 or 21:00 on the owner's clock. */
export function latestSlot(
  now: Date,
  timeZone: string,
): { at: Date; time: (typeof DIGEST_TIMES)[number] } {
  const [morning, evening] = DIGEST_TIMES.map((time) => ({
    time,
    at: lastAt(time, now, timeZone),
  })) as [
    { at: Date; time: (typeof DIGEST_TIMES)[number] },
    { at: Date; time: (typeof DIGEST_TIMES)[number] },
  ];
  return morning.at.getTime() > evening.at.getTime() ? morning : evening;
}

/** "朝の報告（12/07 08:00）". */
export function digestTitle(
  time: (typeof DIGEST_TIMES)[number],
  at: Date,
  timeZone: string,
): string {
  return `${time === "08:00" ? "朝" : "夜"}の報告（${clockIn(at, timeZone)}）`;
}
