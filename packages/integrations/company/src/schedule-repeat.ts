/**
 * When a schedule says it again (ADR 0109): every day at a time, on some
 * days of the week at a time, or every few hours.
 *
 * Times of day are the owner's clock, in a named time zone, so "毎日 21:00"
 * stays 21:00 in Japan whatever the server's clock is set to. What is kept is
 * this small shape, never the words it was read from: the words are read
 * once (`readRepeat`) and shown back (`repeatText`) so the owner sees what
 * was understood.
 */

export type Repeat =
  | { readonly every: "day"; readonly time: string }
  | {
      readonly every: "week";
      /** 0 is Sunday, as `Date.getUTCDay` counts. */
      readonly days: readonly number[];
      readonly time: string;
    }
  | { readonly every: "hours"; readonly hours: number };

/** The zone the owner's clock is in, when nothing else says. */
export const DEFAULT_TIME_ZONE = "Asia/Tokyo";

const DAY_NAMES = ["日", "月", "火", "水", "木", "金", "土"];
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/u;
const MAX_HOURS = 24 * 7;

export function isRepeat(value: unknown): value is Repeat {
  const one = (value ?? {}) as Record<string, unknown>;
  if (one["every"] === "day")
    return typeof one["time"] === "string" && TIME.test(one["time"]);
  if (one["every"] === "week") {
    const days = one["days"];
    return (
      typeof one["time"] === "string" &&
      TIME.test(one["time"]) &&
      Array.isArray(days) &&
      days.length > 0 &&
      days.length <= 7 &&
      new Set(days).size === days.length &&
      days.every((day) => Number.isInteger(day) && day >= 0 && day <= 6)
    );
  }
  if (one["every"] === "hours")
    return (
      Number.isInteger(one["hours"]) &&
      Number(one["hours"]) >= 1 &&
      Number(one["hours"]) <= MAX_HOURS
    );
  return false;
}

/** Whether a name is a time zone this runtime knows. */
export function isTimeZone(name: unknown): name is string {
  if (typeof name !== "string" || !name || name.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

/**
 * Reads how often from words as people write them in a table or a request:
 * 「毎日 21:00」「毎日21時」「毎晩9時」「平日 9:00」「毎週月・水・金 9時半」
 * 「土日 10時」「3時間ごと」「毎時」「every day 21:00」. Null when it cannot
 * tell, and when it reads more than one time of day: it never drops one of
 * them without saying.
 */
export function readRepeat(words: string): Repeat | null {
  const text = halfWidth(words).trim();
  if (!text || text.length > 200) return null;
  const hours =
    /(\d{1,3})\s*時間(?:ごと|毎|おき|に1回|に一回)/u.exec(text) ??
    /every\s+(\d{1,3})\s*hours?/iu.exec(text);
  if (hours) {
    const n = Number(hours[1]);
    return n >= 1 && n <= MAX_HOURS ? { every: "hours", hours: n } : null;
  }
  if (/毎時|1時間ごと|hourly|every\s+hour\b/iu.test(text))
    return { every: "hours", hours: 1 };
  const times = timesIn(text);
  if (times.length !== 1) return null;
  const time = times[0] ?? "";
  const days = daysIn(text);
  if (days) {
    return days.length === 7
      ? { every: "day", time }
      : { every: "week", days, time };
  }
  if (/毎日|毎晩|毎朝|毎夕|毎夜|日次|every\s*day|daily/iu.test(text))
    return { every: "day", time };
  return null;
}

/** The days a text names, in order, or null when it names none. */
function daysIn(text: string): number[] | null {
  if (/平日|weekdays?/iu.test(text)) return [1, 2, 3, 4, 5];
  if (/土日|週末|weekends?/iu.test(text)) return [0, 6];
  const found = new Set<number>();
  const add = (run: string) => {
    for (const one of run.replace(/曜日?/gu, "")) {
      const day = DAY_NAMES.indexOf(one);
      if (day >= 0) found.add(day);
    }
  };
  // 「毎週月・水・金」「毎週月曜日」
  for (const match of text.matchAll(
    /毎週\s*((?:[日月火水木金土]|曜日?|[・、,／/と\s])+)/gu,
  ))
    add(match[1] ?? "");
  // 「月曜」「木曜日」
  for (const match of text.matchAll(/([日月火水木金土])曜/gu))
    add(match[1] ?? "");
  // 「月水金」「月・木」: two day names or more in a row. One alone is not a
  // day of the week: the 日 of 「毎日」 or 「5日」, the 月 of 「11月」.
  for (const match of text.matchAll(
    /(?<![毎\d])([日月火水木金土](?:[・、,／/と]?[日月火水木金土])+)(?![曜\d])/gu,
  ))
    add(match[1] ?? "");
  return found.size > 0 ? [...found].sort((a, b) => a - b) : null;
}

/** Every time of day a text names, as HH:MM, without repeats. */
function timesIn(text: string): string[] {
  const found = new Set<string>();
  const add = (hour: number, minute: number, afternoon: boolean | null) => {
    let h = hour;
    if (afternoon === true && h < 12) h += 12;
    if (afternoon === false && h === 12) h = 0;
    if (h > 23 || minute > 59) return;
    found.add(
      `${String(h).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
    );
  };
  // 「午後9時」「毎晩9時」「朝7時」: the few characters before say which half.
  const half = (at: number) => {
    const before = text.slice(Math.max(0, at - 4), at);
    if (/午後|夜|晩|夕方|pm/iu.test(before)) return true;
    if (/午前|朝|am/iu.test(before)) return false;
    return null;
  };
  for (const match of text.matchAll(/(\d{1,2})\s*:\s*(\d{2})\s*(am|pm)?/giu)) {
    const suffix = match[3]?.toLowerCase();
    add(
      Number(match[1]),
      Number(match[2]),
      suffix === "pm" ? true : suffix === "am" ? false : half(match.index ?? 0),
    );
  }
  for (const match of text.matchAll(
    /(\d{1,2})\s*時(?!間)\s*(半|(\d{1,2})\s*分)?/gu,
  )) {
    add(
      Number(match[1]),
      match[2] === "半" ? 30 : Number(match[3] ?? 0),
      half(match.index ?? 0),
    );
  }
  return [...found];
}

function halfWidth(text: string): string {
  return text
    .replace(/[０-９：]/gu, (c) =>
      String.fromCharCode(c.charCodeAt(0) - 0xfee0),
    )
    .replace(/\u3000/gu, " ");
}

/** What a repeat says, in the owner's words: 「毎日 21:00」「毎週 月・水 9:00」. */
export function repeatText(repeat: Repeat): string {
  if (repeat.every === "hours")
    return repeat.hours === 1 ? "1時間ごと" : `${String(repeat.hours)}時間ごと`;
  if (repeat.every === "day") return `毎日 ${repeat.time}`;
  const days = [...repeat.days].sort((a, b) => a - b);
  const name =
    days.join() === "1,2,3,4,5"
      ? "平日"
      : days.join() === "0,6"
        ? "土日"
        : `毎週 ${days.map((one) => DAY_NAMES[one] ?? "").join("・")}`;
  return `${name} ${repeat.time}`;
}

/**
 * The first time after `after` the repeat comes round. Every few hours counts
 * from `from` (when it last came round, or was set), so it keeps its beat.
 */
export function nextAt(
  repeat: Repeat,
  after: Date,
  timeZone: string,
  from?: Date,
): Date {
  if (repeat.every === "hours") {
    const step = repeat.hours * 3600_000;
    const start = (from ?? after).getTime();
    const passed = Math.max(
      0,
      Math.floor((after.getTime() - start) / step) + 1,
    );
    return new Date(start + passed * step);
  }
  const [hour, minute] = repeat.time.split(":").map(Number);
  const today = partsIn(after, timeZone);
  for (let ahead = 0; ahead <= 8; ahead += 1) {
    const day = new Date(
      Date.UTC(today.year, today.month - 1, today.day + ahead),
    );
    if (repeat.every === "week" && !repeat.days.includes(day.getUTCDay()))
      continue;
    const at = zonedTime(
      day.getUTCFullYear(),
      day.getUTCMonth() + 1,
      day.getUTCDate(),
      hour ?? 0,
      minute ?? 0,
      timeZone,
    );
    if (at.getTime() > after.getTime()) return at;
  }
  // A week always has the day; this is only for a repeat that names none.
  return new Date(after.getTime() + 24 * 3600_000);
}

/**
 * How long after its time a repeat that was missed (the PC was off, the
 * employee asleep) is still worth doing once: twelve hours, or half the
 * beat for one that comes round more often than a day. Older than that, it
 * waits for its next time instead of running late.
 */
export function catchUpMs(repeat: Repeat): number {
  const half =
    repeat.every === "hours" ? (repeat.hours * 3600_000) / 2 : 12 * 3600_000;
  return Math.min(12 * 3600_000, half);
}

/** The calendar date in a zone, as the owner reads it: "2026-11-05". */
export function dayIn(date: Date, timeZone: string): string {
  const parts = partsIn(date, timeZone);
  return `${String(parts.year)}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

/** A time as the owner reads it in a zone: "11/05 21:00". */
export function clockIn(date: Date, timeZone: string): string {
  const parts = partsIn(date, timeZone);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${two(parts.month)}/${two(parts.day)} ${two(parts.hour)}:${two(parts.minute)}`;
}

interface Parts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
}

const formats = new Map<string, Intl.DateTimeFormat>();

function partsIn(date: Date, timeZone: string): Parts {
  let format = formats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
    formats.set(timeZone, format);
  }
  const value = (type: string) =>
    Number(format.formatToParts(date).find((one) => one.type === type)?.value);
  return {
    year: value("year"),
    month: value("month"),
    day: value("day"),
    hour: value("hour") % 24,
    minute: value("minute"),
  };
}

/** How far a zone's clock is ahead of UTC at a moment, in ms. */
function offsetAt(time: number, timeZone: string): number {
  const parts = partsIn(new Date(time), timeZone);
  const asUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
  );
  return asUtc - Math.floor(time / 60_000) * 60_000;
}

/** The moment a zone's clock reads this date and time. */
function zonedTime(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const first = guess - offsetAt(guess, timeZone);
  return new Date(guess - offsetAt(first, timeZone));
}

/**
 * What a repeat does when its time passed while it could not run, such as
 * while OpenCEO restarted (ADR 0164). Absent is the way before: done once
 * if no older than `catchUpMs`, otherwise passed over.
 *
 * - `now`: done once at once, however late.
 * - `skip`: passed over; it waits for its next time.
 * - `cheap`: done once inside a window of the day on the owner's clock
 *   (an agency's cheaper hours, which whoever sets it names: OpenCEO does
 *   not guess prices), unless its next time comes first.
 */
export type IfLate =
  | { readonly do: "now" }
  | { readonly do: "skip" }
  | { readonly do: "cheap"; readonly from: string; readonly to: string };

/**
 * How late a repeat must be to count as missed (ADR 0164): later than the
 * schedules are looked at, every minute, with room to spare.
 */
export const LATE_AFTER_MS = 10 * 60_000;

export function isIfLate(value: unknown): value is IfLate {
  const one = (value ?? {}) as Record<string, unknown>;
  if (one["do"] === "now" || one["do"] === "skip") return true;
  return (
    one["do"] === "cheap" &&
    typeof one["from"] === "string" &&
    TIME.test(one["from"]) &&
    typeof one["to"] === "string" &&
    TIME.test(one["to"]) &&
    one["from"] !== one["to"]
  );
}

/** "1:30" or "01:30" as "01:30"; null when it is not a time of day. */
function timeOfDay(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const found = /^(\d{1,2}):(\d{2})$/u.exec(value.trim());
  if (!found) return null;
  const time = `${found[1]!.padStart(2, "0")}:${found[2]!}`;
  return TIME.test(time) ? time : null;
}

/**
 * The rule from what was sent: undefined for none (the way before), null
 * when it cannot be read. `default` takes a rule back to the way before.
 */
export function readIfLate(
  mode: unknown,
  from: unknown,
  to: unknown,
): IfLate | "default" | undefined | null {
  if (mode === undefined || mode === null || mode === "") return undefined;
  if (mode === "default") return "default";
  if (mode === "now" || mode === "skip") return { do: mode };
  if (mode !== "cheap") return null;
  const start = timeOfDay(from);
  const end = timeOfDay(to);
  if (!start || !end || start === end) return null;
  return { do: "cheap", from: start, to: end };
}

/** 「遅れたらすぐ」, as the owner reads it. */
export function ifLateText(rule: IfLate | undefined): string {
  if (!rule) return "遅れたら12時間以内なら1回（いつもどおり）";
  if (rule.do === "now") return "遅れたらすぐ1回";
  if (rule.do === "skip") return "遅れたら飛ばして次の回";
  return `遅れたら ${rule.from}〜${rule.to} まで待って1回`;
}

/** Whether a moment is inside a window of the day on a clock, which may run past midnight. */
export function inDailyWindow(
  at: Date,
  from: string,
  to: string,
  timeZone: string,
): boolean {
  const parts = partsIn(at, timeZone);
  const minute = parts.hour * 60 + parts.minute;
  const [fh, fm] = from.split(":").map(Number);
  const [th, tm] = to.split(":").map(Number);
  const start = (fh ?? 0) * 60 + (fm ?? 0);
  const end = (th ?? 0) * 60 + (tm ?? 0);
  return start < end
    ? minute >= start && minute < end
    : minute >= start || minute < end;
}
