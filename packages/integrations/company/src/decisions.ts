/**
 * What an employee needs the owner to decide, as one question with buttons,
 * a deadline and a default (ADR 0153), asked with what the owner needs to
 * decide it and asked once (ADR 0171).
 *
 * A decision left in the middle of a long reply was not read, and the work
 * waited without anybody knowing. A decision is a card of its own: the
 * question, two to four answers, which one stands if the owner does not
 * answer, and by when. The owner's press reaches the employee as the owner's
 * words. The default reaches them as OpenCEO's, never as the owner's: it is
 * not an approval of anything.
 *
 * A question with no context cost the owner more than it saved: which
 * project, why now, what each answer sets off. So a decision carries those,
 * and the pictures it takes to decide, and is one page the owner answers on.
 * The same question is not asked twice, and one the owner settled elsewhere
 * is withdrawn rather than left to be pressed later.
 *
 * Only a small decision takes its default (ADR 0175). One that leads to
 * publishing, sending, money, what cannot be undone or a change of
 * permissions waits for the owner past its deadline, and so does one whose
 * record does not say.
 */

import { freeAnswerWords } from "./free-answer.ts";

export interface OwnerDecision {
  readonly id: string;
  readonly employeeId: string;
  /** The room it was asked in (ADR 0179). Absent: the default room. */
  readonly room?: string;
  /** The turn that asked. */
  readonly turnId: string;
  readonly question: string;
  readonly options: readonly string[];
  /** The option that stands without an answer, by index. */
  readonly defaultOption: number;
  /** UTC ISO. */
  readonly deadline: string;
  readonly at: string;
  readonly status: "open" | "answered" | "defaulted" | "withdrawn";
  readonly answer?: number;
  /**
   * The owner's answer in their own words, where they wrote instead of
   * pressing (ADR 0209). Then there is no `answer`: the words are not one
   * of the options.
   */
  readonly answerText?: string;
  readonly answeredAt?: string;
  /** For a default: told to the employee yet. */
  readonly delivered?: boolean;
  /** Which project it is about, as the owner knows it (ADR 0171). */
  readonly project?: string;
  /** What it is about and why it must be decided now. */
  readonly background?: string;
  /** What each answer sets off, in the order of the options. */
  readonly effects?: readonly string[];
  /** The answer the employee would choose, by index, and why. */
  readonly recommend?: number;
  readonly recommendWhy?: string;
  /** Pictures it takes to decide: files on this PC. */
  readonly images?: readonly string[];
  /** Why no picture is needed, when there is none. */
  readonly noImage?: string;
  /**
   * An answer leads to publishing, sending, paying, something that cannot be
   * undone or a change of permissions: nobody but the owner sorts it.
   */
  readonly outward?: boolean;
  /** Past its deadline and waiting: the employee was told so (ADR 0175). */
  readonly waitTold?: boolean;
  /** When the secretary passed it: the owner has it from here. */
  readonly passedAt?: string;
  /**
   * Whether it has reached the owner (ADR 0171): `pending` waits for the
   * secretary to look first. Absent on what was asked before, which the
   * owner already has.
   */
  readonly triage?: "pending" | "passed";
  /** Why it was passed, in one line. */
  readonly passedWhy?: string;
  /** Withdrawn: when, by whom (an employee's id, or OpenCEO), and why. */
  readonly withdrawnAt?: string;
  readonly withdrawnBy?: string;
  readonly withdrawnWhy?: string;
}

/** What ask_owner gives beyond who asked and when. */
export type DecisionAsked = Pick<
  OwnerDecision,
  | "question"
  | "options"
  | "defaultOption"
  | "deadline"
  | "project"
  | "background"
  | "effects"
  | "recommend"
  | "recommendWhy"
  | "images"
  | "noImage"
  | "outward"
>;

export const QUESTION_LIMIT = 140;
export const OPTION_LIMIT = 30;
export const OPEN_LIMIT = 3;
export const PROJECT_LIMIT = 40;
export const BACKGROUND_LIMIT = 600;
export const BACKGROUND_LEAST = 20;
export const EFFECT_LIMIT = 160;
export const IMAGE_LIMIT = 6;
/** How many that took their default the owner is shown (ADR 0175). */
export const DEFAULTED_SHOWN = 20;
/** How long an answered question is still the same question (a week). */
export const SAME_QUESTION_MS = 7 * 24 * 60 * 60_000;
const MINUTES = { least: 10, most: 7 * 24 * 60, usual: 24 * 60 };

/** One line, spaces folded. */
function line(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/gu, " ").trim() : "";
}

/** A decision from what ask_owner was given, or why it cannot be one. */
export function decisionFrom(
  args: Readonly<Record<string, unknown>>,
  now: Date,
): DecisionAsked | string {
  const question = line(args["question"]);
  if (!question)
    return "question に、社長に決めてほしいことを1問で書いてください。";
  if (question.length > QUESTION_LIMIT)
    return `question は ${String(QUESTION_LIMIT)} 字までです。くわしいことは background に書き、ここには問いだけを書いてください。`;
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
  // What the owner needs to decide it (ADR 0171). Refused without, so the
  // employee prepares before asking.
  const prepare =
    "社長は、文脈のない問いには答えられません。準備してから、もう一度 ask_owner を呼んでください。";
  const project = line(args["project"]);
  if (!project)
    return `project に、どのプロジェクト（または会社のどの仕事）の話かを、社長が呼ぶ名前で書いてください。${prepare}`;
  if (project.length > PROJECT_LIMIT)
    return `project は ${String(PROJECT_LIMIT)} 字までです。`;
  const background =
    typeof args["background"] === "string" ? args["background"].trim() : "";
  if (background.length < BACKGROUND_LEAST)
    return `background に、何の話で、いま何が起きていて、なぜいま決める必要があるかを、そのプロジェクトを開かなくても分かるように書いてください（${String(BACKGROUND_LEAST)}字以上）。${prepare}`;
  if (background.length > BACKGROUND_LIMIT)
    return `background は ${String(BACKGROUND_LIMIT)} 字までです。長い説明は要点に絞ってください。`;
  const effects = Array.isArray(args["effects"])
    ? args["effects"].map(line)
    : [];
  if (effects.length !== options.length || effects.some((one) => !one))
    return `effects に、options と同じ順で、それぞれの答えを選ぶと何が起きるか（何をする・何をしない・いくら・いつ）を1つずつ書いてください。${prepare}`;
  if (effects.some((one) => one.length > EFFECT_LIMIT))
    return `effects は1つ ${String(EFFECT_LIMIT)} 字までです。`;
  const recommend = options.indexOf(line(args["recommend"]));
  if (recommend < 0)
    return "recommend に、あなたのおすすめを、options のどれか1つと同じ言葉で書いてください。";
  const recommendWhy = line(args["recommend_reason"]);
  if (!recommendWhy)
    return "recommend_reason に、そのおすすめの理由を一言で書いてください。";
  if (recommendWhy.length > EFFECT_LIMIT)
    return `recommend_reason は ${String(EFFECT_LIMIT)} 字までです。`;
  const given: unknown[] = Array.isArray(args["images"]) ? args["images"] : [];
  const images = given.filter(
    (one): one is string => typeof one === "string" && one.trim() !== "",
  );
  if (images.length !== given.length || images.length > IMAGE_LIMIT)
    return `images は、画像ファイルの絶対パスを ${String(IMAGE_LIMIT)} 枚までです。`;
  const noImage = line(args["no_image_reason"]);
  if (images.length === 0 && !noImage)
    return `社長はそのプロジェクトを開いて確かめる時間がありません。images に、判断に要る画面の絵（スクリーンショット、前と後、候補の見た目）の絶対パスを付けてください。見た目に関係のない判断なら、no_image_reason にその理由を一言で書いてください。${prepare}`;
  if (typeof args["needs_owner_approval"] !== "boolean")
    return "needs_owner_approval に、どれかの答えが外への公開・送信・支払い・取り消せない操作・権限の変更につながるなら true、進め方だけの判断なら false を書いてください。";
  return {
    question,
    options,
    defaultOption,
    deadline: new Date(now.getTime() + minutes * 60_000).toISOString(),
    project,
    background,
    effects,
    recommend,
    recommendWhy,
    ...(images.length > 0
      ? { images: images.map((one) => one.trim()) }
      : { noImage }),
    outward: args["needs_owner_approval"],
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
      one["status"] === "defaulted" ||
      one["status"] === "withdrawn")
  );
}

/** Whether the owner has it: open, and not waiting for the secretary. */
export function withOwner(decision: OwnerDecision): boolean {
  return decision.status === "open" && decision.triage !== "pending";
}

/**
 * Whether it waits for the owner past its deadline (ADR 0175): all but one
 * recorded as only choosing how to go on.
 */
export function waitsForOwner(decision: OwnerDecision): boolean {
  return decision.outward !== false;
}

/** Decisions the owner has that wait on although their deadline has come. */
export function waitingPastDeadline(
  list: readonly OwnerDecision[],
  now: Date,
): OwnerDecision[] {
  const at = now.toISOString();
  return list.filter(
    (one) => withOwner(one) && waitsForOwner(one) && one.deadline <= at,
  );
}

/**
 * Decisions that take their default now: the owner has them, their deadline
 * has come and they do not wait (ADR 0175). One the owner was never shown
 * takes no default: its time begins when it reaches them (ADR 0171).
 */
export function dueDecisions(
  list: readonly OwnerDecision[],
  now: Date,
): OwnerDecision[] {
  const at = now.toISOString();
  return list.filter(
    (one) => withOwner(one) && !waitsForOwner(one) && one.deadline <= at,
  );
}

/** A question without what differs between two ways of writing it. */
function gist(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]/gu, "");
}

function pairs(text: string): Set<string> {
  const found = new Set<string>();
  for (let at = 0; at < text.length - 1; at += 1)
    found.add(text.slice(at, at + 2));
  return found;
}

/**
 * Whether two questions are the same one, written again (ADR 0171): the
 * same but for spaces and marks, or sharing most of their letters.
 */
export function sameQuestion(a: string, b: string): boolean {
  const x = gist(a);
  const y = gist(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const first = pairs(x);
  const second = pairs(y);
  if (first.size === 0 || second.size === 0) return false;
  let both = 0;
  for (const pair of first) if (second.has(pair)) both += 1;
  return (2 * both) / (first.size + second.size) >= 0.75;
}

/**
 * The decision of theirs that already asks this (ADR 0171): one still open,
 * or one settled within the week. The newest.
 */
export function askedBefore(
  list: readonly OwnerDecision[],
  employeeId: string,
  question: string,
  now: Date,
): OwnerDecision | null {
  const since = now.getTime() - SAME_QUESTION_MS;
  return (
    list
      .filter(
        (one) =>
          one.employeeId === employeeId &&
          one.status !== "withdrawn" &&
          (one.status === "open" ||
            Date.parse(one.answeredAt ?? one.at) >= since) &&
          sameQuestion(one.question, question),
      )
      .at(-1) ?? null
  );
}

/**
 * The owner's answer, as the owner's words to the employee. With when it
 * was asked, where that is given: an answer to an old question does not
 * undo what the owner said since (ADR 0171). The answer is an option by
 * index, or what the owner wrote instead (ADR 0209), said as written.
 */
export function ownerAnswerWords(
  decision: OwnerDecision,
  given: number | string,
  askedClock?: string,
): string {
  const answer =
    typeof given === "string"
      ? freeAnswerWords(decision.question, given)
      : `社長の答え（あなたの質問「${decision.question}」に）: ${decision.options[given] ?? ""}`;
  return [
    answer,
    // Written, not pressed: the words stand as they are. They approve what
    // they ask for and no more, whichever options were on the page.
    ...(typeof given === "string"
      ? [
          `（OpenCEO から: 社長は選択肢を選ばず、自分の言葉で答えました。言葉のとおりに進め、選択肢のどれかに当てはめ直さないでください。外への公開・送信・支払い・取り消せない操作・権限の変更は、この言葉がはっきり頼んでいる範囲だけです。範囲が読み取れないところだけ、社長に聞いてください。）`,
        ]
      : []),
    ...(askedClock
      ? [
          `（OpenCEO から: この問いは ${askedClock} に出したものです。そのあと社長が会話で別のことを決めていたら、新しいほうの社長の言葉に従ってください。食い違いを社長に聞き直さないでください。受け取っただけの返事は、社長を呼びません。）`,
        ]
      : []),
  ].join("\n");
}

/**
 * What a settled decision was settled with, in words: what the owner wrote,
 * or the option that was pressed or stood as the default.
 */
export function settledAnswer(decision: OwnerDecision): string {
  return (
    decision.answerText ??
    decision.options[decision.answer ?? decision.defaultOption] ??
    ""
  );
}

/** The default, as OpenCEO's words: not the owner's, and no approval. */
export function defaultWords(decision: OwnerDecision, clock: string): string {
  return [
    `（OpenCEO から）社長は期限（${clock}）までに答えませんでした。あなたの質問「${decision.question}」は、既定の「${decision.options[decision.defaultOption] ?? ""}」で進めてください。`,
    `これは社長の答えでも承認でもありません。公開・送信・支払い・削除・権限の変更は、社長の言葉なしにしないでください。`,
  ].join("\n");
}

/**
 * That the deadline came and the decision still waits (ADR 0175), as
 * OpenCEO's words. Said once.
 */
export function waitWords(decision: OwnerDecision, clock: string): string {
  return [
    `（OpenCEO から）期限（${clock}）になりましたが、社長はまだ答えていません。あなたの質問「${decision.question}」は${
      decision.outward === true
        ? "、公開・送信・支払い・取り消せない操作・権限の変更に関わるため"
        : "、公開やお金などに関わるかどうかの記録がないため"
    }、既定では進めず、社長の答えがあるまで待ちます。`,
    `止めるのは、この答えが要る仕事だけです。ほかの仕事は続けてください。社長には OpenCEO が知らせ続けるので、聞き直しや出し直しは要りません。答えは社長の言葉として届きます。要らなくなったら withdraw_decision で取り下げてください。この知らせは1回だけです。`,
  ].join("\n");
}

/**
 * What the secretary says when a decision goes back to whoever asked
 * (ADR 0171). Never an approval, whatever the secretary wrote.
 */
export function returnedWords(
  decision: OwnerDecision,
  secretary: string,
  message: string,
): string {
  return [
    `（秘書の${secretary}から）あなたが社長に出した判断「${decision.question}」は、社長に出す前に返します: ${message}`,
    `これは社長の答えでも承認でもありません。公開・送信・支払い・取り消せない操作・権限の変更は、社長の言葉なしにしないでください。それでも社長の判断が要るなら、足りないところを準備して ask_owner をやり直してください。`,
  ].join("\n");
}
