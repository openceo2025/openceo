/**
 * The shape of an employee's reply (ADR 0095), so a narrow window shows what
 * matters without scrolling.
 *
 * Employees are asked to write the conclusion, or what the owner is to
 * decide, on the first line; the details below it; the owner's choices in a
 * ```choices block; anything to copy in a ``` block. This reads that back:
 *
 * - `head`: the first line, shown as it is.
 * - `body`: what follows, folded until the owner opens it (when there is
 *   more than a line of it).
 * - `choices`: buttons; pressing one is the owner's answer.
 *
 * A reply written any other way still reads: its first line is the head and
 * the rest is folded. Nothing is dropped; a ```choices block that is not one
 * (more than four lines, or long lines) stays in the text.
 */

export interface ReplyShape {
  readonly head: string;
  readonly body: string;
  readonly choices: readonly string[];
  /** Whether the body is long enough to fold. */
  readonly fold: boolean;
}

/** A piece of text, or a block to copy. */
export type ReplyPart =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "code"; readonly text: string; readonly lang: string };

const CHOICES = /```(?:choices|選択)[ \t]*\r?\n([\s\S]*?)\r?\n?```[ \t]*/gu;
const MAX_CHOICES = 4;
const MAX_CHOICE = 40;
/** A body up to this, on one line, is shown, not folded. */
const SHORT_BODY = 80;

/** Only observed outcomes and counts; an absent URL stays absent. */
export function publicationResultText(value: unknown): string {
  const result =
    value && typeof value === "object"
      ? (value as Record<string, unknown>)
      : {};
  const labels: Record<string, string> = {
    succeeded: "公開済み",
    failed: "公開に失敗しました",
    outcome_unknown: "公開結果を確認できません",
    not_started: "投稿前に停止しました",
    partially_stopped: "一部の投稿が開始前に停止しました",
  };
  const status = labels[String(result["status"])] ?? "処理中";
  const count =
    Number.isInteger(result["published_count"]) &&
    Number(result["published_count"]) >= 0
      ? `${result["published_count"]}件`
      : "確認中";
  const reason =
    result["code"] === "r10.owner_receipt_unavailable"
      ? "R10で社長の署名を確認する対応がまだ済んでいません。投稿は開始していません。"
      : result["code"] === "r10.existing_draft_unavailable"
        ? "R10の既存下書き公開は、実機の確認がまだ済んでいません。"
        : result["code"] === "r10.platform_unavailable"
          ? "R10がこの投稿先にまだ対応していません。"
          : result["code"] === "r10.not_configured"
            ? "R10の接続が設定されていません。"
            : "";
  return [
    status,
    `確認できた公開件数: ${count}`,
    reason,
    typeof result["url"] === "string" && result["url"] ? result["url"] : "",
    Array.isArray(result["urls"])
      ? result["urls"].filter((url) => typeof url === "string").join("\n")
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function shapeOf(text: string): ReplyShape {
  const choices: string[] = [];
  const rest = text.replace(CHOICES, (whole: string, inner: string) => {
    const lines = inner
      .split(/\r?\n/u)
      .map((one) => one.replace(/^\s*(?:[-*・]|\d+[.)．])\s*/u, "").trim())
      .filter(Boolean);
    if (
      choices.length > 0 ||
      lines.length === 0 ||
      lines.length > MAX_CHOICES ||
      lines.some((one) => one.length > MAX_CHOICE)
    ) {
      return whole;
    }
    choices.push(...lines);
    return "";
  });
  const trimmed = rest.replace(/^\s+/u, "").replace(/\s+$/u, "");
  // A reply that starts with a block to copy has no line to put first.
  if (trimmed.startsWith("```")) {
    return { head: "", body: trimmed, choices, fold: false };
  }
  const end = trimmed.indexOf("\n");
  const head = (end < 0 ? trimmed : trimmed.slice(0, end)).trim();
  const body = end < 0 ? "" : trimmed.slice(end + 1).replace(/^\s+/u, "");
  const fold =
    body.length > 0 && (body.includes("\n") || body.length > SHORT_BODY);
  return { head: stripMarks(head), body, choices, fold };
}

/** The first line's own markdown marks, which the window does not draw. */
function stripMarks(line: string): string {
  return line
    .replace(/^#{1,6}\s+/u, "")
    .replace(/^\*\*(.+)\*\*$/u, "$1")
    .trim();
}

/** Text and ``` blocks, in order. An unclosed block runs to the end. */
export function partsOf(text: string): ReplyPart[] {
  const out: ReplyPart[] = [];
  const fence = /```([^\n`]*)\r?\n([\s\S]*?)(?:\r?\n)?(?:```|$(?![\s\S]))/gu;
  let at = 0;
  for (const match of text.matchAll(fence)) {
    const start = match.index ?? 0;
    if (start > at) out.push({ kind: "text", text: text.slice(at, start) });
    out.push({
      kind: "code",
      lang: (match[1] ?? "").trim(),
      text: match[2] ?? "",
    });
    at = start + match[0].length;
  }
  if (at < text.length) out.push({ kind: "text", text: text.slice(at) });
  return out.filter((one) => one.kind === "code" || one.text.trim() !== "");
}
