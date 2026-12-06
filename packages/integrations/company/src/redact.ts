/**
 * What may leave a run, cut down to what the office shows (INV-016).
 *
 * Two things cross from a run journal into a recording or an activity event
 * besides names and counts: a path, and a line of thinking. A path is kept
 * only relative to the run's own workspace, so a home directory or another
 * project never travels. A line of thinking is kept only as the short heading
 * Claude Code and Codex flash while they think, never the paragraph under it
 * (handoff 2026-10-05, ADR 0050, ADR 0051).
 *
 * Pure string work: no `node:path`, because a journal recorded on Windows is
 * read on Linux, and the rules must not change with the machine.
 */

import { WorkspacePath } from "@openceo/contracts";

/** The longest thinking line kept, in characters. */
export const THOUGHT_LIMIT = 40;

/**
 * The contract's own rule for a workspace path (ADR 0055), so a path kept here
 * is one the step's schema accepts: Japanese and spaces are names like any
 * other; control and formatting characters and `:*?"<>|` are not.
 */
const SHOWABLE = new RegExp(WorkspacePath.pattern ?? "^$");

/**
 * A path relative to the workspace, with forward slashes, or null.
 *
 * Null when it is outside the workspace, when no workspace is known and the
 * path is absolute, or when a segment is `..` or holds a character a file name
 * should not. A path that cannot be shown safely is not shown at all.
 */
export function relativeInside(
  path: string,
  workspace: string | null,
): string | null {
  const given = slashed(path.trim());
  if (given === "") return null;
  let relative: string;
  if (absolute(given)) {
    if (!workspace) return null;
    const root = slashed(workspace.trim()).replace(/\/+$/u, "");
    if (root === "") return null;
    const caseless = /^[A-Za-z]:/u.test(root);
    const a = caseless ? given.toLowerCase() : given;
    const b = caseless ? root.toLowerCase() : root;
    if (!a.startsWith(`${b}/`)) return null;
    relative = given.slice(root.length + 1);
  } else {
    relative = given;
  }
  const segments = relative
    .split("/")
    .filter((one) => one !== "" && one !== ".");
  if (segments.length === 0) return null;
  if (segments.includes("..")) return null;
  const joined = segments.join("/");
  return joined.length <= 1024 && SHOWABLE.test(joined) ? joined : null;
}

function slashed(path: string): string {
  return path.replace(/\\/gu, "/");
}

function absolute(path: string): boolean {
  return (
    path.startsWith("/") || /^[A-Za-z]:\//u.test(path) || path.startsWith("~")
  );
}

/**
 * The short lines of a reasoning summary, as a thinking bubble shows them.
 *
 * A summary is a bold heading followed by a paragraph, repeated. The headings
 * are what the tools flash while thinking, so they are what is kept. A summary
 * with no heading gives its first sentence instead. Each line is cut to
 * {@link THOUGHT_LIMIT} characters.
 */
export function shortThoughts(text: string): string[] {
  const lines = text.split(/\r?\n/u).map((one) => one.trim());
  const headings = lines
    .map((one) => /^\*\*(.+?)\*\*:?$/u.exec(one)?.[1] ?? null)
    .filter((one): one is string => one !== null)
    .map(cleanThought)
    .filter((one) => one !== "");
  if (headings.length > 0) return headings;
  const first = lines.map(cleanThought).find((one) => one !== "");
  if (!first) return [];
  const sentence = /^(.+?[.!?。！？])(?:\s|$)/u.exec(first)?.[1] ?? first;
  return [cut(sentence)];
}

function cleanThought(line: string): string {
  return cut(
    line
      .replace(/[*_`#>]/gu, "")
      .replace(/^\s*[-•]\s*/u, "")
      .replace(/\s+/gu, " ")
      .trim(),
  );
}

function cut(line: string): string {
  const chars = [...line];
  return chars.length <= THOUGHT_LIMIT
    ? line
    : `${chars.slice(0, THOUGHT_LIMIT - 1).join("")}…`;
}
