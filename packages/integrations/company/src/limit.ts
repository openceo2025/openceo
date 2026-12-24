/**
 * When a plan's limit ends, read from the words that announce it, and how
 * long somebody it stopped rests (ADR 0211). Pure: no clock of its own, and
 * nothing here depends on the time zone of the PC it runs on.
 */

const DAY = 86_400_000;
/** Further than this is an old notice's date, not next year's. */
const FURTHEST = 8 * DAY;
const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
/** 「resets 5am (Asia/Tokyo)」, 「resets Dec 22, 11:50am (Asia/Tokyo)」. */
const RESETS =
  /\bresets\s+(?:([a-z]{3})\s+(\d{1,2}),\s*)?(\d{1,2})(?::([0-5]\d))?(am|pm)\s+\(([a-z][a-z0-9_+./-]*)\)/iu;

/** A wall-clock reading as if it were UTC, whatever the PC's time zone. */
function wall(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
): number {
  const value = new Date(0);
  value.setUTCFullYear(year, month - 1, day);
  value.setUTCHours(hour, minute, second, 0);
  return value.getTime();
}

/** What the clock on the wall reads in a zone; throws for no such zone. */
function wallClock(timeZone: string): (at: number) => number {
  const format = new Intl.DateTimeFormat("en-GB-u-ca-iso8601-nu-latn", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  return (at) => {
    const read = new Map(
      format.formatToParts(at).map((part) => [part.type, Number(part.value)]),
    );
    const of = (type: Intl.DateTimeFormatPartTypes) => read.get(type) ?? NaN;
    return wall(
      of("year"),
      of("month"),
      of("day"),
      of("hour"),
      of("minute"),
      of("second"),
    );
  };
}

/**
 * The time a limit notice says it resets, as UTC ISO: the first such time
 * after `now`. Null when it says none that can be read, or one more than
 * eight days off.
 */
export function parseLimitReset(text: string, now: Date): string | null {
  const found = RESETS.exec(text);
  const from = now.getTime();
  if (!found || !Number.isFinite(from)) return null;
  const [, monthName, dayText, hourText, minuteText, half, zone] = found;
  if (!hourText || !half || !zone) return null;
  const hour12 = Number(hourText);
  if (hour12 < 1 || hour12 > 12) return null;
  const hour = (hour12 % 12) + (half.toLowerCase() === "pm" ? 12 : 0);
  const minute = Number(minuteText ?? 0);
  const month = monthName ? MONTHS.indexOf(monthName.toLowerCase()) + 1 : null;
  const day = Number(dayText ?? 0);
  if (month !== null && (month === 0 || day < 1 || day > 31)) return null;
  try {
    const local = wallClock(zone);
    const today = new Date(local(from));
    const year = today.getUTCFullYear();
    const targets: number[] = [];
    if (month !== null) {
      for (const one of [year, year + 1]) {
        const target = wall(one, month, day, hour, minute);
        // Feb 30 rolls over into March: there is no such date.
        if (new Date(target).getUTCDate() === day) targets.push(target);
      }
    } else {
      const target = wall(
        year,
        today.getUTCMonth() + 1,
        today.getUTCDate(),
        hour,
        minute,
      );
      targets.push(target, target + DAY);
    }
    let best = Infinity;
    for (const target of targets) {
      if (Math.abs(target - from) > FURTHEST + 2 * DAY) continue;
      const exact: number[] = [];
      const later: number[] = [];
      // The zone's offsets on both sides of any clock change nearby.
      for (const shift of [-2, -1, 0, 1, 2]) {
        const probe = target + shift * DAY;
        const at = target - (local(probe) - probe);
        const off = local(at) - target;
        if (off === 0) exact.push(at);
        else if (off > 0) later.push(at);
      }
      // A time read twice has two instants; one skipped moves by the gap.
      for (const at of exact.length > 0 ? exact : [Math.min(...later)]) {
        if (at > from && at <= from + FURTHEST) best = Math.min(best, at);
      }
    }
    return Number.isFinite(best) ? new Date(best).toISOString() : null;
  } catch (error) {
    // No such time zone.
    if (error instanceof RangeError) return null;
    throw error;
  }
}

/**
 * How long somebody a limit stopped rests: until the time the notice gave,
 * which is not one more failed try, or else a while, which is.
 */
export function restAfterLimit(input: {
  readonly resetAt: string | null;
  readonly now: Date;
  readonly fallbackMs: number;
  readonly marginMs: number;
}): { readonly until: string; readonly countsAsTry: boolean } {
  const now = input.now.getTime();
  const reset = input.resetAt === null ? NaN : Date.parse(input.resetAt);
  const known = Number.isFinite(reset) && reset > now;
  return {
    until: new Date(
      known ? reset + input.marginMs : now + input.fallbackMs,
    ).toISOString(),
    countsAsTry: !known,
  };
}
