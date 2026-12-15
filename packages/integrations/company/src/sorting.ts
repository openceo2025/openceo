/**
 * What reaches the owner, and what the secretary keeps (ADR 0171).
 *
 * With one employee, every reply was worth a call. With forty, the owner
 * was the one desk everything crossed: a schedule that ran as planned, a
 * thank-you for an answer, a result nobody had to act on. Each lit a yellow
 * mark the owner then had to put out.
 *
 * So only what the owner themself began comes straight back: the reply to
 * what they said. Everything else an employee would have the owner hear of
 * (a scheduled run, assigned work, work carried on, a wait that needs the
 * owner, a decision) is sorted first: by a rule where the record already
 * says there is nothing to act on, and otherwise by the secretary, several
 * at a time. The secretary passes it to the owner, keeps it where the owner
 * can read it later, or gives it back to whoever sent it.
 *
 * The secretary's word is never the owner's. What leads to publishing,
 * sending, paying, something that cannot be undone or a change of
 * permissions is not theirs to sort: it goes to the owner as it is. And
 * when nobody can sort, nothing waits: a rule decides, on the side of
 * telling the owner.
 *
 * Pure: turns and records in, verdicts and words out.
 */

import { scheduleResultFrom } from "./answer-inbox.ts";
import type { TurnView } from "./types.ts";

export type Verdict = "pass" | "hold" | "return";

export interface SortedItem {
  /** `reply:<turn>`, `decision:<id>` or `wait:<employee>:<at>`. */
  readonly id: string;
  readonly kind: "reply" | "decision" | "wait";
  readonly employeeId: string;
  /** When it came, UTC ISO. */
  readonly at: string;
  readonly verdict: "pending" | Verdict;
  /** `rule`, `nobody`, `late`, or the id of the employee who sorted it. */
  readonly by?: string;
  /** Why, in one line. */
  readonly why?: string;
  readonly sortedAt?: string;
  /** The sorter's turn that has it now. */
  readonly batch?: string;
  /** How many sorter's turns ended without a verdict on it. */
  readonly tries?: number;
  /** What it is, short, for the list of what was kept. */
  readonly title?: string;
  readonly turnId?: string;
}

export interface Sorting {
  /** Since when things are sorted: what came before reached the owner. */
  readonly since: string;
  readonly items: readonly SortedItem[];
  /** When the sorter was last given a batch. */
  readonly lastBatchAt?: string;
}

/** How long the first of a batch waits for more to come with it. */
export const GATHER_MS = 2 * 60_000;
/** The least time between two batches, unless many wait. */
export const BETWEEN_MS = 8 * 60_000;
/** How many wait before a batch goes at once. */
export const MANY = 8;
/** The most in one batch. */
export const BATCH_MOST = 12;
/** After this long unsorted, the rule decides. */
export const LATE_MS = 30 * 60_000;
/** Settled items kept, newest last. */
export const SORTED_KEPT = 400;
/** How much of a reply the sorter is shown. */
const HEAD = 500;

export function isSortedItem(value: unknown): value is SortedItem {
  const one = (value ?? {}) as Record<string, unknown>;
  return (
    ["id", "employeeId", "at"].every((key) => typeof one[key] === "string") &&
    (one["kind"] === "reply" ||
      one["kind"] === "decision" ||
      one["kind"] === "wait") &&
    (one["verdict"] === "pending" ||
      one["verdict"] === "pass" ||
      one["verdict"] === "hold" ||
      one["verdict"] === "return")
  );
}

export function sortingFrom(value: unknown): Sorting | null {
  const one = (value ?? {}) as Record<string, unknown>;
  if (typeof one["since"] !== "string" || !Array.isArray(one["items"]))
    return null;
  return {
    since: one["since"],
    items: one["items"].filter(isSortedItem),
    ...(typeof one["lastBatchAt"] === "string"
      ? { lastBatchAt: one["lastBatchAt"] }
      : {}),
  };
}

/** Every pending item, and the newest settled ones. */
export function trimmed(sorting: Sorting): Sorting {
  const pending = sorting.items.filter((one) => one.verdict === "pending");
  const settled = sorting.items
    .filter((one) => one.verdict !== "pending")
    .slice(-SORTED_KEPT);
  return { ...sorting, items: [...settled, ...pending] };
}

/**
 * Whether a reply answers what the owner themself said or asked for: their
 * own words, in a conversation or as work they gave. Not work an employee
 * gave themself or a colleague, a schedule, work carried on, OpenCEO's own
 * words, or the reply to a pressed answer.
 */
export function direct(turn: TurnView): boolean {
  const source = turn.source;
  return (
    !turn.from &&
    turn.system !== true &&
    turn.resumeOf === undefined &&
    source?.origin === "owner" &&
    source.parentTurnId === undefined &&
    source.answerTo === undefined
  );
}

/** A reply without its state block, as the owner reads it. */
export function shown(reply: string): string {
  return reply
    .replace(/^```state[ \t]*\r?\n[\s\S]*?^```[ \t]*\r?$/gmu, "")
    .trim();
}

/** Whether a reply ends asking: the owner's choices, or a question. */
export function asks(reply: string): boolean {
  const text = shown(reply);
  return (
    /^```(?:choices|選択)[ \t]*\r?$/mu.test(text) || /[？?]\s*$/u.test(text)
  );
}

/** A few words that ask nothing: a thank-you, a "received". */
export function acknowledges(reply: string): boolean {
  const text = shown(reply);
  return text.length <= 200 && !asks(reply);
}

export interface RuleVerdict {
  /** `none`: not sorted at all, and never shown as waiting. */
  readonly verdict: "pass" | "hold" | "pending" | "none";
  readonly why: string;
}

/**
 * What the record alone says of a reply that is not `direct` (ADR 0171).
 * `pending` is the secretary's to sort.
 */
export function ruleFor(turn: TurnView, pages: number): RuleVerdict {
  if (turn.sorting === true) return { verdict: "none", why: "" };
  if (turn.status === "failed") {
    if (turn.stopped === true)
      return { verdict: "hold", why: "社長が自分で止めた回です" };
    return { verdict: "pending", why: "" };
  }
  if (pages > 0) return { verdict: "pending", why: "" };
  if (turn.source?.origin === "schedule") {
    const result = scheduleResultFrom(turn.scheduleResult);
    return result && !result.ownerAction
      ? {
          verdict: "hold",
          why: "定期予定の回で、社長の操作は要らないと記録されています",
        }
      : { verdict: "pending", why: "" };
  }
  if (
    (turn.source?.answerTo !== undefined || turn.system === true) &&
    acknowledges(turn.reply)
  )
    return {
      verdict: "hold",
      why:
        turn.source?.answerTo !== undefined
          ? "社長の答えを受け取っただけの返事です"
          : "OpenCEO の知らせへの短い返事です",
    };
  return { verdict: "pending", why: "" };
}

/**
 * What stands when nobody can sort, or nobody did in time (ADR 0171): on
 * the side of telling the owner. A decision and a wait for the owner pass;
 * a reply passes when it failed, asks, carries a page, or its schedule says
 * the owner must act.
 */
export function fallbackFor(
  item: Pick<SortedItem, "kind">,
  turn: TurnView | null,
  pages: number,
): Verdict {
  if (item.kind !== "reply") return "pass";
  if (!turn) return "hold";
  if (turn.status === "failed" || pages > 0 || asks(turn.reply)) return "pass";
  if (scheduleResultFrom(turn.scheduleResult)?.ownerAction === true)
    return "pass";
  return "hold";
}

/** One thing the sorter is shown. */
export interface SortingEntry {
  readonly id: string;
  readonly kind: SortedItem["kind"];
  readonly name: string;
  readonly project: string;
  /** What kind of run it was, in the owner's words. */
  readonly origin: string;
  /** The words the work began with. */
  readonly asked: string;
  /** The reply, the wait, or the question with its answers. */
  readonly body: string;
}

export function originOf(turn: TurnView): string {
  if (turn.status === "failed") return "失敗した回";
  if (turn.source?.answerTo !== undefined) return "社長の答えへの返事";
  if (turn.source?.origin === "schedule") return "定期予定の回";
  if (turn.resumeOf !== undefined) return "止まっていた仕事の再開";
  if (turn.system === true) return "OpenCEO の知らせへの返事";
  if (turn.projectId !== undefined) return "回された仕事の結果";
  return "報告";
}

const head = (text: string, most = HEAD): string => {
  const flat = text.replace(/\n{3,}/gu, "\n\n").trim();
  return flat.length > most ? `${flat.slice(0, most)}…` : flat;
};

export function replyBody(turn: TurnView, pages: number): string {
  return [
    turn.status === "failed" ? `（失敗: ${head(turn.error, 200)}）` : "",
    head(shown(turn.reply)),
    pages > 0 ? `（報告ページ ${String(pages)} 枚つき）` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** What the sorter is told (ADR 0171): the batch, and how to answer. */
export function sortingPrompt(entries: readonly SortingEntry[]): string {
  return [
    `OpenCEO: 社員から社長あての報告・判断・待ちが ${String(entries.length)} 件あります。社長に出す前に、秘書として仕分けてください（ADR 0171）。`,
    ``,
    `仕分けは3つです。sort_for_owner の道具で、全部を1回で答えてください。`,
    `- pass（社長に通す）: 社長が聞くべき・決めるべきもの。社長が自分で頼んだ仕事の最終結果、失敗や止まったこと、お金や外への影響があること、社長にしか決められないこと。reason に、通す理由を一言で。`,
    `- hold（預かる）: 順調な経過、受け取りの確認、細かい報告、もう社長が知っていること。社長の画面には出ず、「預かった報告」の一覧に残ります。`,
    `- return（社員に返す）: 社長がもう決めていること（その言葉を message に引いてください）、任された範囲なので自分で決めて進められること、文脈や絵が足りず社長が判断できないもの（何を準備し直すかを message に）。message はその社員にそのまま届きます。`,
    ``,
    `守ること:`,
    `- あなたの言葉は社長の承認になりません。外への公開・送信・支払い・取り消せない操作・権限の変更に関わるものは、止めも許しもせず、pass にしてください。`,
    `- 迷ったら pass です。判断（decision）は pass か return だけです。`,
    `- 確かめるために社員へ聞き返したり、社長に話しかけたりしないでください。ここに書かれたことと、あなたが知っている社長の言葉（会話の記録、Mind Atlas）だけで決めます。長く調べないでください。`,
    `- 返事は「仕分けました」の1行だけで足ります。この回の返事は社長を呼びません。`,
    ``,
    ...entries.flatMap((one, index) => [
      `## ${String(index + 1)}. ${one.name}・${one.origin}${one.project ? `・${one.project}` : ""}`,
      `id: ${one.id}`,
      one.asked ? `はじまりの言葉: ${head(one.asked, 200)}` : "",
      one.body,
      ``,
    ]),
  ]
    .filter((line, index, all) => line !== "" || all[index - 1] !== "")
    .join("\n");
}

/** One verdict as the sorter gave it, checked; or why it is not one. */
export function verdictFrom(
  value: unknown,
): { id: string; verdict: Verdict; reason: string; message: string } | string {
  const one = (value ?? {}) as Record<string, unknown>;
  const id = typeof one["id"] === "string" ? one["id"].trim() : "";
  if (!id) return "id がありません。";
  const verdict = one["verdict"];
  if (verdict !== "pass" && verdict !== "hold" && verdict !== "return")
    return `${id}: verdict は pass・hold・return のどれかです。`;
  const text = (key: string): string =>
    typeof one[key] === "string"
      ? one[key].replace(/\s+/gu, " ").trim().slice(0, 400)
      : "";
  const reason = text("reason");
  const message = text("message");
  if (verdict === "pass" && !reason)
    return `${id}: pass には、社長に通す理由を reason に一言で書いてください。`;
  if (verdict === "return" && !message)
    return `${id}: return には、社員に伝える言葉を message に書いてください。`;
  return { id, verdict, reason, message };
}
