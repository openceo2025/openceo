/**
 * What an employee needs the owner to decide, as one question with buttons,
 * a deadline and a default (ADR 0153).
 *
 * A decision left in the middle of a long reply was not read, and the work
 * waited without anybody knowing. A decision is a card of its own: the
 * question, two to four answers, which one stands if the owner does not
 * answer, and by when. The owner's press reaches the employee as the owner's
 * words. The default reaches them as OpenCEO's, never as the owner's: it is
 * not an approval of anything.
 */

export interface OwnerDecision {
  readonly id: string;
  readonly employeeId: string;
  /** The turn that asked. */
  readonly turnId: string;
  readonly question: string;
  readonly options: readonly string[];
  /** The option that stands without an answer, by index. */
  readonly defaultOption: number;
  /** UTC ISO. */
  readonly deadline: string;
  readonly at: string;
  readonly status: "open" | "answered" | "defaulted";
  readonly answer?: number;
  readonly answeredAt?: string;
  /** For a default: told to the employee yet. */
  readonly delivered?: boolean;
}

export const QUESTION_LIMIT = 140;
export const OPTION_LIMIT = 30;
export const OPEN_LIMIT = 3;
const MINUTES = { least: 10, most: 7 * 24 * 60, usual: 24 * 60 };

/** One line, spaces folded. */
function line(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/gu, " ").trim() : "";
}

/** A decision from what ask_owner was given, or why it cannot be one. */
export function decisionFrom(
  args: Readonly<Record<string, unknown>>,
  now: Date,
):
  | Pick<OwnerDecision, "question" | "options" | "defaultOption" | "deadline">
  | string {
  const question = line(args["question"]);
  if (!question)
    return "question に、社長に決めてほしいことを1問で書いてください。";
  if (question.length > QUESTION_LIMIT)
    return `question は ${String(QUESTION_LIMIT)} 字までです。くわしいことは返事か報告ページに書き、ここには問いだけを書いてください。`;
  const options = Array.isArray(args["options"])
    ? args["options"].map(line).filter(Boolean)
    : [];
  if (options.length < 2 || options.length > 4)
    return "options は2〜4個にしてください。";
  if (options.some((one) => one.length > OPTION_LIMIT))
    return `options は1つ ${String(OPTION_LIMIT)} 字までです。`;
  if (new Set(options).size !== options.length)
    return "options に同じ答えが2つあります。";
  const wanted = line(args["default"]);
  const defaultOption = options.indexOf(wanted);
  if (defaultOption < 0)
    return "default には、options のどれか1つを、同じ言葉で書いてください。";
  const minutes =
    args["deadline_minutes"] === undefined
      ? MINUTES.usual
      : Number(args["deadline_minutes"]);
  if (
    !Number.isInteger(minutes) ||
    minutes < MINUTES.least ||
    minutes > MINUTES.most
  )
    return `deadline_minutes は ${String(MINUTES.least)}〜${String(MINUTES.most)} 分です。`;
  return {
    question,
    options,
    defaultOption,
    deadline: new Date(now.getTime() + minutes * 60_000).toISOString(),
  };
}

export function isOwnerDecision(value: unknown): value is OwnerDecision {
  const one = (value ?? {}) as Record<string, unknown>;
  return (
    ["id", "employeeId", "turnId", "question", "deadline", "at"].every(
      (key) => typeof one[key] === "string",
    ) &&
    Array.isArray(one["options"]) &&
    one["options"].every((option) => typeof option === "string") &&
    typeof one["defaultOption"] === "number" &&
    (one["status"] === "open" ||
      one["status"] === "answered" ||
      one["status"] === "defaulted")
  );
}

/** Open decisions whose deadline has come. */
export function dueDecisions(
  list: readonly OwnerDecision[],
  now: Date,
): OwnerDecision[] {
  const at = now.toISOString();
  return list.filter((one) => one.status === "open" && one.deadline <= at);
}

/** The owner's answer, as the owner's words to the employee. */
export function ownerAnswerWords(
  decision: OwnerDecision,
  option: number,
): string {
  return `社長の答え（あなたの質問「${decision.question}」に）: ${decision.options[option] ?? ""}`;
}

/** The default, as OpenCEO's words: not the owner's, and no approval. */
export function defaultWords(decision: OwnerDecision, clock: string): string {
  return [
    `（OpenCEO から）社長は期限（${clock}）までに答えませんでした。あなたの質問「${decision.question}」は、既定の「${decision.options[decision.defaultOption] ?? ""}」で進めてください。`,
    `これは社長の答えでも承認でもありません。公開・送信・支払い・削除・権限の変更は、社長の言葉なしにしないでください。`,
  ].join("\n");
}
