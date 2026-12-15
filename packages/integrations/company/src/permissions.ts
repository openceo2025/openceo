/**
 * What the owner lets each employee do, as fixed parameters (ADR 0109,
 * ADR 0130).
 *
 * The organization table is free words (ADR 0108); what OpenCEO decides on
 * is here instead, in shapes the server checks. Each permission is one entry
 * of `PERMISSIONS`, which is also what the owner's panel draws its columns
 * from: a new permission is a new entry and a new choice, not a new screen.
 *
 * Posting is one level per employee (ADR 0130), not a grant naming
 * destinations and daily counts: forbidden, the owner's words required, or
 * no question asked. `postingDecision` is the one place both the panel's
 * stored value and `publisher_publish` are read through.
 */

import {
  conversationModeBrief,
  type ConversationMode,
} from "./conversation-mode.ts";

/** The kinds of control a permission takes on the owner's panel. */
export type PermissionKind = "level";

export interface PermissionDefinition {
  readonly id: "access" | "posting" | "artifact";
  readonly label: string;
  /** What it lets the employee do, in one or two sentences. */
  readonly help: string;
  readonly kind: PermissionKind;
  /** For a level: the choices, mildest first. */
  readonly options?: readonly {
    readonly value: string;
    readonly label: string;
  }[];
}

/** The three posting levels, mildest first (ADR 0130). */
export const POSTING_LEVELS = ["forbidden", "ask", "free"] as const;

export type PostingLevel = (typeof POSTING_LEVELS)[number];

export const POSTING_LEVEL_LABELS: Readonly<Record<PostingLevel, string>> = {
  forbidden: "禁止",
  ask: "承認が必要",
  free: "確認なしで発信できる",
};

/** Without a record, nobody posts: the owner has to say so (ADR 0130). */
export const DEFAULT_POSTING_LEVEL: PostingLevel = "forbidden";

export const PERMISSIONS: readonly PermissionDefinition[] = [
  {
    id: "access",
    label: "作業中の確認",
    help: "登録プロジェクトの作業に適用します。控え室の会話では、Claude Code は読み取り以外に社長の承認を求め、Codex は読み取り専用です。外への発信は別の設定で決まります。",
    kind: "level",
    options: [
      { value: "careful", label: "慎重（いつも聞く）" },
      { value: "standard", label: "標準（道具の安全な自動）" },
      { value: "trusted", label: "任せる（聞かない）" },
    ],
  },
  {
    id: "posting",
    label: "外への発信",
    help: "社員が外へ投稿してよいか（ADR 0130）。「禁止」は社長の言葉があっても出せません。「承認が必要」は、社長が会話で頼んだ投稿だけ出せます。「確認なしで発信できる」は、投稿ごとに社長に聞かずに出せます（Publisher の1日の上限は別に効きます）。",
    kind: "level",
    options: POSTING_LEVELS.map((value) => ({
      value,
      label: POSTING_LEVEL_LABELS[value],
    })),
  },
  {
    id: "artifact",
    label: "Artifact",
    help: "控え室の会話で Claude Code の Artifact の道具（claude.ai のページを作る・読む）を出すか（ADR 0165）。使わない社員は「出さない」にすると、毎回読む量が減ります。プロジェクトの作業の回には効きません。",
    kind: "level",
    options: [
      { value: "on", label: "出す" },
      { value: "off", label: "出さない" },
    ],
  },
];

/** One employee's posting level, with when and from where the owner set it. */
export interface PostingLevelRecord {
  readonly level: PostingLevel;
  readonly setAt: string;
  /** The PC, or the paired phone it was set from. */
  readonly setFrom: string;
}

export function isPostingLevel(value: unknown): value is PostingLevel {
  return (
    typeof value === "string" &&
    (POSTING_LEVELS as readonly string[]).includes(value)
  );
}

export function isPostingLevelRecord(
  value: unknown,
): value is PostingLevelRecord {
  const one = (value ?? {}) as Record<string, unknown>;
  return (
    isPostingLevel(one["level"]) &&
    typeof one["setAt"] === "string" &&
    typeof one["setFrom"] === "string"
  );
}

/**
 * The level the owner sent, checked, or the reason it is not one. Nothing an
 * employee writes reaches this: only the owner's panel sends it.
 */
export function postingLevelFrom(
  value: unknown,
  setAt: string,
  setFrom: string,
): PostingLevelRecord | { readonly problem: string } {
  if (!isPostingLevel(value))
    return {
      problem:
        "外への発信は「禁止」「承認が必要」「確認なしで発信できる」から選んでください。",
    };
  return { level: value, setAt, setFrom };
}

/** What a post may do under a level and whether the owner's words exist. */
export type PostingDecision =
  | { readonly action: "refuse"; readonly problem: string }
  | { readonly action: "owner" }
  | { readonly action: "level" };

/**
 * The one rule `publisher_publish` and the panel agree on (ADR 0130):
 * forbidden never posts, even on the owner's words; otherwise the owner's
 * words are the strongest approval; without them, "ask" refuses and "free"
 * posts on the level's own record.
 */
export function postingDecision(
  level: PostingLevel,
  ownerWords: boolean,
): PostingDecision {
  if (level === "forbidden")
    return {
      action: "refuse",
      problem:
        "外への発信は「禁止」です。出せません。社長が権限の画面で変えるまで、投稿しないでください。社長に許可を頼んでください。",
    };
  if (ownerWords) return { action: "owner" };
  if (level === "ask")
    return {
      action: "refuse",
      problem:
        "外への発信は「承認が必要」です。社長の会話での依頼なしには出せません。出さずに、社長に聞いてください。",
    };
  return { action: "level" };
}

/**
 * The old per-destination grants (ADR 0109), read once when
 * `posting-levels.json` is still absent (ADR 0130). A well-formed grant
 * meant the employee could post there without asking, so it becomes
 * 「承認が必要」, never 「確認なし」. Anything else is left at the default.
 */
export function postingLevelsFromLegacy(
  grants: Record<string, unknown> | undefined,
): Record<string, PostingLevelRecord> {
  const out: Record<string, PostingLevelRecord> = {};
  const destination = /^(note|x)\/[a-z0-9][a-z0-9_-]{0,39}$/u;
  for (const [id, raw] of Object.entries(grants ?? {})) {
    const one = (raw ?? {}) as Record<string, unknown>;
    const list = one["destinations"];
    const sound =
      Array.isArray(list) &&
      list.length > 0 &&
      list.every((entry) => {
        const single = (entry ?? {}) as Record<string, unknown>;
        return (
          typeof single["destination"] === "string" &&
          destination.test(single["destination"]) &&
          Number.isInteger(Number(single["perDay"])) &&
          Number(single["perDay"]) >= 1
        );
      });
    if (!sound) continue;
    out[id] = {
      level: "ask",
      setAt: typeof one["setAt"] === "string" ? one["setAt"] : "",
      setFrom: typeof one["setFrom"] === "string" ? one["setFrom"] : "",
    };
  }
  return out;
}

/**
 * What an employee's brief says of their permissions and schedules
 * (ADR 0109, ADR 0130): fixed parameters the owner set, so the employee
 * neither asks again inside them nor goes past them.
 */
export function permissionsBrief(input: {
  readonly access: string;
  /** Their posting level, or null when the owner never set one. */
  readonly postingLevel: PostingLevelRecord | null;
  /** How their conversation goes on; nothing said by default (ADR 0129). */
  readonly conversation?: ConversationMode;
  readonly schedules: readonly {
    readonly when: string;
    readonly text: string;
    readonly by: string;
    readonly project?: string;
    readonly paused?: string;
  }[];
  /** What they said they wait for, if anything (ADR 0104, CO-108). */
  readonly wait?: {
    readonly what: string;
    readonly ownerAction: boolean;
    readonly at: string;
  };
  /**
   * The decisions they asked the owner for that are still open (ADR 0171),
   * so one the owner settled meanwhile is withdrawn, not left to be pressed.
   */
  readonly decisions?: readonly {
    readonly id: string;
    readonly question: string;
    readonly at: string;
  }[];
}): string[] {
  const level =
    PERMISSIONS[0]?.options?.find((one) => one.value === input.access)?.label ??
    input.access;
  const posting = input.postingLevel?.level ?? DEFAULT_POSTING_LEVEL;
  const set = input.postingLevel?.setAt
    ? `${input.postingLevel.setAt.slice(0, 16).replace("T", " ")} UTC に社長が設定`
    : "社長が設定";
  const postingLines =
    posting === "forbidden"
      ? [
          `- 外への発信: 禁止です（${set}）。投稿は出せません。publisher_publish を呼ばないでください。社長が権限の画面で変えるまで、社長に許可を頼んでください。`,
        ]
      : posting === "ask"
        ? [
            `- 外への発信: 社長の承認が必要です（${set}）。社長が会話で頼んだ投稿だけを出せます。publisher_review_request が返す owner_requests から社長の言葉を選んでもかまいません。社長の言葉がなければ、出さずに社長に聞いてください。`,
          ]
        : [
            `- 外への発信: 社長の確認なしで発信できます（${set}）。投稿のたびに社長に聞かずに出せます。本文・宛先・件数は publisher_review_request で固定し、reserve_foundation で r10 の順番を取って publisher_publish で出してください。Publisher の1日の上限は別に効きます。迷ったら、出さずに社長に聞いてください。`,
          ];
  const schedules =
    input.schedules.length > 0
      ? input.schedules.map(
          (one) =>
            `  - ${one.when}${one.project ? `（${one.project} で作業）` : ""}: ${one.text.slice(0, 120)}${one.by === "owner" ? "（社長が作った予定）" : ""}${one.paused ? "（止めています）" : ""}`,
        )
      : [`  - （まだありません）`];
  return [
    `# あなたの権限と予定`,
    ``,
    `社長が権限と予定の画面で、社員ごとに決めています。自分や同僚の権限を変えようとしないでください（画面や API を自分で動かしません）。変えてほしいときは、社長に提案してください。`,
    ``,
    `- 作業中の確認: ${level}`,
    ...postingLines,
    ...conversationModeBrief(input.conversation ?? "continue"),
    `- 時間で始まる予定: OpenCEO が、その時刻にあなたを起こします。社長に頼まれた仕事の中で、schedule_later で作れます。「毎日 21:00」「平日 9:00」「毎週月曜 9:00」「3時間ごと」のような繰り返し（repeat）も作れ、project を付けると、そのプロジェクトの作業として始まります。毎日する仕事は、1回ずつ予約し直さず、繰り返しの予定にしてください。止める・再開するのは pause_schedule、消すのは cancel_schedule です（社長が作った予定は、社長だけが変えます）。繰り返しの予定が OpenCEO の再起動などで遅れたときの扱いは、if_late（すぐ1回・飛ばす・割安の時間まで待つ）で予定ごとに決められ、決めなければ12時間以内なら1回です。いまの予定:`,
    ...schedules,
    // Their own wait, so it is carried on or cleared, not left (CO-108).
    ...(input.wait
      ? [
          `- あなたの待ちメモ（${input.wait.at.slice(0, 16).replace("T", " ")} UTC に書いたもの${input.wait.ownerAction ? "・社長の操作待ち" : ""}）: ${input.wait.what.slice(0, 200)}`,
          `  - この会話を終えるとき、まだ待っているなら note_my_wait で書き直し、もう終わっていれば clear_my_wait で消してください。どちらもしないで終えると、社長の画面では「古い待ちメモ」として出て、社長を呼びません。`,
        ]
      : []),
    // Their own open decisions, to withdraw what is settled (ADR 0171).
    ...(input.decisions?.length
      ? [
          `- あなたが社長に出したままの判断（${String(input.decisions.length)}件）:`,
          ...input.decisions.map(
            (one) =>
              `  - ${one.at.slice(0, 16).replace("T", " ")} UTC「${one.question.slice(0, 80)}」（id: ${one.id}）`,
          ),
          `  - 社長が会話でもう決めたもの、あとの言葉で要らなくなったものは、返事の前に withdraw_decision で取り下げてください。残したままだと、社長があとから押して、決めたことと食い違います。同じことを ask_owner で出し直さないでください。`,
        ]
      : []),
    ``,
  ];
}
