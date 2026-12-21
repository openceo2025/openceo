import { CANDIDATE_NAMES, isAgencyKind, toolAllowed } from "@openceo/domain";

import type { AccessLevel } from "./records.ts";

/**
 * Hiring on the owner's words (ADR 0173).
 *
 * An employee may hire only when the owner asked them to, in so many words:
 * how many, on which model, how hard they think. The server cannot read the
 * owner's mind, so it holds the employee to what it can read: the words must
 * ask for somebody to be added and say a number of people, and no more than
 * that number are hired on them. What is here is pure: the reading of the
 * words and the record of who was hired on which.
 */

/**
 * How much somebody hired this way may do without asking: the least there
 * is. Only the owner's screen widens it. Posting needs no word here: nobody
 * posts without a record of the owner's (ADR 0130).
 */
export const NARROWEST_ACCESS: AccessLevel = "careful";

/** Only the owner may choose a mailbox, even on a delegated hire (ADR 0180). */
export function requiresOwnerHire(agency: unknown, tool: unknown): boolean {
  return (
    tool === "outside" ||
    (isAgencyKind(agency) && toolAllowed(agency, "outside"))
  );
}

/** One hire an employee made, kept against the owner's words that asked. */
export interface HireRecord {
  /** The owner's own turn whose words asked for it. */
  readonly turnId: string;
  /** Who was hired. */
  readonly employeeId: string;
  readonly name: string;
  /** The employee who hired them. */
  readonly by: string;
  readonly at: string;
}

function isHireRecord(value: unknown): value is HireRecord {
  if (!value || typeof value !== "object") return false;
  const one = value as Record<string, unknown>;
  return ["turnId", "employeeId", "name", "by", "at"].every(
    (key) => typeof one[key] === "string" && one[key] !== "",
  );
}

/** The hires on file, with anything that is not one left out. */
export function hireRecordsFrom(raw: unknown): HireRecord[] {
  const list = (raw as { hires?: unknown } | null)?.hires;
  return Array.isArray(list) ? list.filter(isHireRecord) : [];
}

/** More than this in one request is a misreading, not a request. */
export const MAX_PEOPLE_ASKED = 50;

const KANJI_DIGITS: Readonly<Record<string, number>> = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

/** 一〜九十九 as a number; 0 for anything else. */
function kanjiNumber(text: string): number {
  const match = /^([一二三四五六七八九])?(十)?([一二三四五六七八九])?$/u.exec(
    text,
  );
  if (!match || text === "") return 0;
  const [, first, ten, last] = match;
  if (!ten) return first && !last ? (KANJI_DIGITS[first] ?? 0) : 0;
  return (
    (first ? (KANJI_DIGITS[first] ?? 0) : 1) * 10 +
    (last ? (KANJI_DIGITS[last] ?? 0) : 0)
  );
}

/**
 * How many people the words name, added up: 「2人追加して…さらに4人」 is 6.
 * Digits of either width, 一〜九十九, ひとり and ふたり, before 人 or 名.
 * 「3人目」 and 「名前」 are not counts. Words that say no number give 0, and
 * then nobody is hired on them. It is a ceiling, not a reading of intent:
 * the employee still hires only what was asked.
 */
export function peopleAsked(words: string): number {
  const text = words.normalize("NFKC");
  let total = 0;
  for (const match of text.matchAll(
    /(\d{1,3}|[一二三四五六七八九十]{1,3})\s*(?:人(?!目)|名(?![前義札字]))/gu,
  )) {
    const said = match[1] ?? "";
    total += /^\d+$/u.test(said) ? Number(said) : kanjiNumber(said);
  }
  for (const match of text.matchAll(/ひとり|ふたり/gu)) {
    total += match[0] === "ひとり" ? 1 : 2;
  }
  return Math.min(total, MAX_PEOPLE_ASKED);
}

/** Whether the words ask for somebody to join, in the ways an owner says it. */
export function asksToHire(words: string): boolean {
  return /迎|採用|雇|追加|増や|増員|加え|加わ|入れ|入社|募集|ほしい|欲しい|hire|recruit/iu.test(
    words.normalize("NFKC"),
  );
}

/**
 * A name for somebody hired without one: the first of the names candidates
 * are drawn from that nobody here has. Null when all are taken; then the
 * employee who hires gives one.
 */
export function freeName(taken: readonly string[]): string | null {
  const used = new Set(taken);
  return CANDIDATE_NAMES.find((name) => !used.has(name)) ?? null;
}
