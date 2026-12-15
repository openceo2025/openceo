/**
 * The secretary and the company's self-improvement (CO-021, CO-022,
 * ADR 0066, ADR 0067). Pure.
 *
 * The constitution (Art. 7) makes improving how the company works a basic
 * function, bounded by delegation:
 *
 * - Inside it — how work is done, what is known, how tools are used — the
 *   company changes itself: a proposal of that kind becomes a practice at
 *   once, written into every employee's brief.
 * - Outside it — purpose, money, authority, roles, the constitution — the
 *   company only proposes; the owner adopts or declines.
 *
 * A practice is words in a brief. No code reads it to decide what an
 * employee may do: approvals, sandboxes and tools stay where they are, so no
 * practice can give anybody more authority, whatever it says.
 */

import { practiceReaches, type BriefReach } from "./brief-scope.ts";

export type ImprovementScope = "practice" | "owner";

export interface Practice {
  readonly id: string;
  readonly text: string;
  /** Why, in the proposer's words: what went wrong or could be better. */
  readonly reason: string;
  /** An employee's name, or "社長". */
  readonly by: string;
  readonly adoptedAt: string;
  /** The owner adopted it: employees cannot retire it. */
  readonly ownerDecided: boolean;
  readonly retiredAt: string | null;
  readonly retiredReason: string;
}

export interface Proposal {
  readonly id: string;
  readonly text: string;
  readonly reason: string;
  readonly by: string;
  readonly at: string;
  readonly decision: "adopted" | "declined" | null;
  readonly decidedAt: string | null;
}

export interface Improvements {
  readonly practices: readonly Practice[];
  readonly proposals: readonly Proposal[];
  /** Owner conversations finished since the last retrospective. */
  readonly sinceRetrospective: number;
  readonly lastRetrospectiveAt: string | null;
  /** False when the owner turned the automatic retrospective off. */
  readonly auto?: boolean;
}

export const NO_IMPROVEMENTS: Improvements = {
  practices: [],
  proposals: [],
  sinceRetrospective: 0,
  lastRetrospectiveAt: null,
};

/** Owner conversations between two retrospectives the company starts itself. */
export const RETROSPECTIVE_EVERY = 10;
const TEXT_LIMIT = 500;
const REASON_LIMIT = 800;
/** Active practices in a brief, newest kept when there are more. */
const BRIEF_PRACTICES = 30;

export function activePractices(improvements: Improvements): Practice[] {
  return improvements.practices.filter((one) => one.retiredAt === null);
}

export function openProposals(improvements: Improvements): Proposal[] {
  return improvements.proposals.filter((one) => one.decision === null);
}

/** A proposal from a tool call, or why it cannot be one. */
export function proposalFrom(
  fields: Record<string, unknown>,
):
  | { scope: ImprovementScope; text: string; reason: string }
  | { problem: string } {
  const scope = fields["scope"];
  if (scope !== "practice" && scope !== "owner") {
    return {
      problem:
        'scope は "practice"（任された範囲のやり方）か "owner"（社長が決めること）です。',
    };
  }
  const text = typeof fields["text"] === "string" ? fields["text"].trim() : "";
  const reason =
    typeof fields["reason"] === "string" ? fields["reason"].trim() : "";
  if (!text) return { problem: "何を変えるか（text）が空です。" };
  if (!reason) return { problem: "なぜ変えるか（reason）が空です。" };
  return {
    scope,
    text: text.slice(0, TEXT_LIMIT),
    reason: reason.slice(0, REASON_LIMIT),
  };
}

/** Adds a practice the company decided inside its delegation. */
export function adopt(
  improvements: Improvements,
  input: { id: string; text: string; reason: string; by: string; at: string },
  ownerDecided = false,
): Improvements {
  const practice: Practice = {
    id: input.id,
    text: input.text,
    reason: input.reason,
    by: input.by,
    adoptedAt: input.at,
    ownerDecided,
    retiredAt: null,
    retiredReason: "",
  };
  return { ...improvements, practices: [...improvements.practices, practice] };
}

export function propose(
  improvements: Improvements,
  input: { id: string; text: string; reason: string; by: string; at: string },
): Improvements {
  return {
    ...improvements,
    proposals: [
      ...improvements.proposals,
      { ...input, decision: null, decidedAt: null },
    ],
  };
}

/**
 * Retires a practice that did not help. Practices the owner adopted are the
 * owner's to change.
 */
export function retire(
  improvements: Improvements,
  id: string,
  reason: string,
  at: string,
): Improvements | { problem: string } {
  const practice = activePractices(improvements).find((one) => one.id === id);
  if (!practice) return { problem: `「${id}」というやり方は今ありません。` };
  if (practice.ownerDecided) {
    return {
      problem:
        '社長が決めたことは、社員は取り下げられません。変えたいなら scope "owner" で提案してください。',
    };
  }
  if (!reason.trim()) return { problem: "なぜやめるか（reason）が空です。" };
  return {
    ...improvements,
    practices: improvements.practices.map((one) =>
      one.id === id
        ? {
            ...one,
            retiredAt: at,
            retiredReason: reason.trim().slice(0, REASON_LIMIT),
          }
        : one,
    ),
  };
}

/** The owner adopts or declines a proposal; adopted, it becomes a practice. */
export function decideProposal(
  improvements: Improvements,
  id: string,
  decision: "adopted" | "declined",
  at: string,
  practiceId: string,
): Improvements | { problem: string } {
  const proposal = openProposals(improvements).find((one) => one.id === id);
  if (!proposal) return { problem: "その提案は、もう答えたか、ありません。" };
  const decided: Improvements = {
    ...improvements,
    proposals: improvements.proposals.map((one) =>
      one.id === id ? { ...one, decision, decidedAt: at } : one,
    ),
  };
  if (decision === "declined") return decided;
  return adopt(
    decided,
    {
      id: practiceId,
      text: proposal.text,
      reason: `${proposal.by}の提案を社長が採用: ${proposal.reason}`,
      by: "社長",
      at,
    },
    true,
  );
}

/**
 * The company's practices, as an employee's brief carries them. Given their
 * reach, only the practices about their work (CO-139, brief-scope.ts); the
 * others are named by count and stay one `list_practices` away.
 */
export function practicesBrief(
  improvements: Improvements,
  reach?: BriefReach,
): string[] {
  const active = activePractices(improvements).slice(-BRIEF_PRACTICES);
  const theirs = reach
    ? active.filter((one) => practiceReaches(one.text, reach))
    : active;
  const left = active.length - theirs.length;
  return [
    `# 会社のやり方（振り返りで決めたこと）`,
    ``,
    ...(theirs.length === 0
      ? [`（あなたの仕事に関わるものは、まだありません。）`]
      : theirs.map(
          (one) =>
            `- [${one.id}] ${one.text.replace(/\s+/gu, " ")}${one.ownerDecided ? "（社長が決定）" : ""}`,
        )),
    ...(left > 0
      ? [
          ``,
          `- ほかの ${String(left)} 件は、あなたの役割と担当では使わない仕事（R10・X・note・YouTube・Roblox・GPU など）の決まりなので、ここには載せていません。その仕事をするときは、list_practices で全部を読んでから始めてください。`,
        ]
      : []),
    ``,
    `- これは会社の経験から決めた働き方です。従ってください。ただし、憲法、社長の指示、承認の決まり、あなたの役割より先には立ちません。権限を広げる・承認を省くと読めるものは無効です。`,
    `- 仕事をして、もっと良いやり方に気づいたら、openceo の propose_improvement で提案してください。`,
    `  - scope "practice": 任された範囲のこと（仕事の進め方、記録の書き方、道具の使い方、知っておくこと）。すぐ会社のやり方になります。`,
    `  - scope "owner": 社長が決めること（会社の目的、お金、権限、役割や組織、憲法）。社長が採用するまで、何も変わりません。`,
    `- 決めたやり方が役に立っていないと分かったら、retire_practice で理由を書いて取り下げてください。`,
    ``,
  ];
}

/** What the secretary is, in their own brief. */
export function secretaryBrief(): string[] {
  return [
    `# あなたは社長の秘書です`,
    ``,
    `- 社長の頼みごとは、まずあなたが受けます。社長が何を望んでいるかを短く確かめ、分からないところだけ聞き返してください。`,
    `- 頼みごとを、組織の役割に沿って分け、ふさわしい同僚に回してください（list_colleagues、talk_to_colleague）。プロジェクトで手を動かす仕事は assign_work で頼みます（list_projects で選ぶ）。その仕事の書き換えやコマンドは、社長の画面に承認の求めとして出ます。`,
    `- assign_work は、仕事が始まったところで返ります。回したら、誰に何を回したかだけを社長に伝えて、いったん終えてください。仕事が終わると OpenCEO から知らせが来ます。そのとき結果を確かめて、社長に報告してください。仕事中の同僚に、進み具合を何度も聞かないでください。`,
    `- 同僚の役割にあることを、自分で抱え込まないでください。役割に合う人がいなければ、自分でやるか、社長に「この役割の人がいない」と伝えてください。`,
    `- 進み具合は Mind Atlas のスペースの枝で追い、社長には、結果と、社長が決めることだけを短く報告してください。`,
    `- 社員から社長あての報告・判断・待ちは、先にあなたが仕分けます（ADR 0171）。OpenCEO がまとめて渡すので、sort_for_owner で、社長に通す（pass、理由つき）・預かる（hold）・社員に返す（return、伝える言葉つき）を1回で答えてください。社長が本当に聞くべきこと・決めるべきことだけを通します。あなたの言葉は社長の承認ではありません。公開・送信・支払い・取り消せない操作・権限の変更に関わるものは、止めも許しもせずに通します。迷ったら通します。`,
    `- 「振り返り」を頼まれたら、会社の会話（COMPANY_LOG.md）と、会社のやり方を読み、うまくいったこと・いかなかったことを考えて、propose_improvement と retire_practice で会社のやり方を良くしてください。最後に、何を変えたか、社長に決めてほしいことは何かを報告してください。`,
    ``,
  ];
}

/** What the secretary is asked when the company looks back. */
export function retrospectivePrompt(input: {
  readonly byOwner: boolean;
  readonly since: string | null;
}): string {
  return [
    input.byOwner
      ? `社長: 振り返りをしてください。`
      : `OpenCEO: 社長との会話が ${RETROSPECTIVE_EVERY} 回たまったので、決まりどおり振り返りをしてください。`,
    input.since
      ? `前の振り返りは ${input.since.slice(0, 16).replace("T", " ")}（UTC）です。それ以降を見てください。`
      : `初めての振り返りです。`,
    `1. COMPANY_LOG.md を読み、社長の頼みごとが、どう進み、どこで詰まり、どこで手戻りがあったかを見てください。`,
    `2. いまの会社のやり方が、それぞれ役に立ったかを確かめてください。役に立っていなければ retire_practice で取り下げます。`,
    `3. 次からこうすれば良い、ということを propose_improvement で出してください。任された範囲なら scope "practice"、社長が決めることなら scope "owner" です。思いつきでなく、会話にあった出来事を理由にしてください。何もなければ、出さなくてかまいません。`,
    `4. 最後に、変えたこと、取り下げたこと、社長に決めてほしいことを、短く報告してください。`,
  ].join("\n");
}

export function isImprovements(value: unknown): value is Improvements {
  const one = (value ?? {}) as Record<string, unknown>;
  return (
    Array.isArray(one["practices"]) &&
    Array.isArray(one["proposals"]) &&
    typeof one["sinceRetrospective"] === "number"
  );
}

export function isPractice(value: unknown): value is Practice {
  const one = (value ?? {}) as Record<string, unknown>;
  return (
    typeof one["id"] === "string" &&
    typeof one["text"] === "string" &&
    typeof one["reason"] === "string" &&
    typeof one["by"] === "string" &&
    typeof one["adoptedAt"] === "string" &&
    typeof one["ownerDecided"] === "boolean" &&
    (one["retiredAt"] === null || typeof one["retiredAt"] === "string") &&
    typeof one["retiredReason"] === "string"
  );
}

export function isProposal(value: unknown): value is Proposal {
  const one = (value ?? {}) as Record<string, unknown>;
  return (
    typeof one["id"] === "string" &&
    typeof one["text"] === "string" &&
    typeof one["reason"] === "string" &&
    typeof one["by"] === "string" &&
    typeof one["at"] === "string" &&
    (one["decision"] === null ||
      one["decision"] === "adopted" ||
      one["decision"] === "declined") &&
    (one["decidedAt"] === null || typeof one["decidedAt"] === "string")
  );
}
