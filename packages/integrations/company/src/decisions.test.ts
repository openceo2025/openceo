import assert from "node:assert/strict";
import test from "node:test";

import {
  askedBefore,
  decisionFrom,
  defaultWords,
  dueDecisions,
  waitWords,
  waitingPastDeadline,
  ownerAnswerWords,
  returnedWords,
  sameQuestion,
  settledAnswer,
  withOwner,
  type OwnerDecision,
} from "./decisions.ts";

const now = new Date("2026-11-07T00:00:00.000Z");

/** Everything a decision needs, so each test changes one thing. */
const asked = {
  question: "X の投稿を再開しますか？",
  options: ["再開する", "note だけ", "待つ"],
  default: "待つ",
  deadline_minutes: 120,
  project: "発信の例",
  background:
    "X の人間確認が出て投稿を止めています。確認は通りました。再開の本数を決める必要があります。",
  effects: [
    "今日から1日2本で再開します",
    "X は止めたまま、note だけ続けます",
    "何も出さず、来週また聞きます",
  ],
  recommend: "再開する",
  recommend_reason: "確認が通り、止める理由がなくなったため",
  no_image_reason: "画面の見た目で決まる話ではないため",
  needs_owner_approval: true,
};

test("a decision carries what the owner needs to decide it (ADR 0171)", () => {
  assert.deepEqual(decisionFrom(asked, now), {
    question: "X の投稿を再開しますか？",
    options: ["再開する", "note だけ", "待つ"],
    defaultOption: 2,
    deadline: "2026-11-07T02:00:00.000Z",
    project: "発信の例",
    background: asked.background,
    effects: asked.effects,
    recommend: 0,
    recommendWhy: "確認が通り、止める理由がなくなったため",
    noImage: "画面の見た目で決まる話ではないため",
    outward: true,
  });
  // Pictures instead of a reason for none; a day when no deadline is given.
  const pictured = decisionFrom(
    {
      ...asked,
      deadline_minutes: undefined,
      no_image_reason: undefined,
      images: ["C:\\work\\before.png", "C:\\work\\after.png"],
    },
    now,
  );
  assert.ok(typeof pictured === "object");
  assert.deepEqual(pictured.images, [
    "C:\\work\\before.png",
    "C:\\work\\after.png",
  ]);
  assert.equal(pictured.noImage, undefined);
  assert.equal(pictured.deadline, "2026-11-08T00:00:00.000Z");
});

test("what cannot be a decision is refused with why", () => {
  const refused = (change: Record<string, unknown>): boolean =>
    typeof decisionFrom({ ...asked, ...change }, now) === "string";
  assert.ok(refused({ question: "" }), "no question");
  assert.ok(refused({ question: "x".repeat(141) }));
  assert.ok(refused({ options: ["再開する"] }), "one answer");
  assert.ok(refused({ options: ["a", "b", "c", "d", "e"], default: "a" }));
  assert.ok(refused({ options: ["待つ", "待つ"] }), "the same twice");
  assert.ok(refused({ default: "やめる" }), "default not an answer");
  assert.ok(refused({ deadline_minutes: 5 }));
  assert.ok(refused({ deadline_minutes: 20_000 }));
});

test("a question without its context is refused, so the employee prepares first (ADR 0171)", () => {
  const why = (change: Record<string, unknown>): string => {
    const made = decisionFrom({ ...asked, ...change }, now);
    return typeof made === "string" ? made : "";
  };
  assert.match(why({ project: "" }), /project に、どのプロジェクト/u);
  assert.match(why({ background: "短い" }), /background に、何の話で/u);
  assert.match(
    why({ effects: ["再開します"] }),
    /effects に、options と同じ順/u,
  );
  assert.match(why({ effects: ["a", "", "c"] }), /effects に/u);
  assert.match(
    why({ recommend: "どれでも" }),
    /recommend に、あなたのおすすめ/u,
  );
  assert.match(why({ recommend_reason: "" }), /recommend_reason/u);
  // Neither a picture nor why none is needed.
  assert.match(why({ no_image_reason: "" }), /images に、判断に要る画面の絵/u);
  assert.match(
    why({
      images: ["a.png", "b.png", "c.png", "d.png", "e.png", "f.png", "g.png"],
    }),
    /6 枚まで/u,
  );
  assert.match(
    why({ needs_owner_approval: undefined }),
    /needs_owner_approval/u,
  );
  assert.equal(why({}), "");
});

const decision: OwnerDecision = {
  id: "d1",
  employeeId: "e1",
  turnId: "t1",
  question: "X の投稿を再開しますか？",
  options: ["再開する", "待つ"],
  defaultOption: 1,
  deadline: "2026-11-07T02:00:00.000Z",
  at: "2026-11-07T00:00:00.000Z",
  status: "open",
  outward: false,
};

test("only decisions the owner has, past their deadline, are due", () => {
  const late = new Date("2026-11-07T02:00:00.000Z");
  assert.deepEqual(dueDecisions([decision], now), []);
  assert.deepEqual(
    dueDecisions([decision], late).map((one) => one.id),
    ["d1"],
  );
  assert.deepEqual(
    dueDecisions(
      [{ ...decision, status: "answered" }],
      new Date("2026-11-08T00:00:00.000Z"),
    ),
    [],
  );
  // One the secretary still has was never shown: it takes no default.
  const waiting: OwnerDecision = { ...decision, triage: "pending" };
  assert.equal(withOwner(waiting), false);
  assert.deepEqual(dueDecisions([waiting], late), []);
  assert.equal(withOwner({ ...decision, triage: "passed" }), true);
  assert.equal(withOwner({ ...decision, status: "withdrawn" }), false);
});

test("only a small decision takes its default; one that leads outside, or does not say, waits on (ADR 0175)", () => {
  const late = new Date("2026-11-08T00:00:00.000Z");
  const unsaid: OwnerDecision = { ...decision, id: "d3" };
  delete (unsaid as { outward?: boolean }).outward;
  const list: OwnerDecision[] = [
    decision,
    { ...decision, id: "d2", outward: true },
    unsaid,
    { ...decision, id: "d4", outward: true, triage: "pending" },
    { ...decision, id: "d5", outward: true, status: "answered" },
  ];
  assert.deepEqual(
    dueDecisions(list, late).map((one) => one.id),
    ["d1"],
  );
  assert.deepEqual(
    waitingPastDeadline(list, late).map((one) => one.id),
    ["d2", "d3"],
  );
  assert.deepEqual(waitingPastDeadline(list, now), []);
  const words = waitWords(list[1]!, "11/07 11:00");
  assert.match(words, /^（OpenCEO から）期限（11\/07 11:00）/u);
  assert.match(words, /既定では進めず、社長の答えがあるまで待ちます/u);
  assert.match(words, /ほかの仕事は続けてください/u);
  assert.match(waitWords(unsaid, ""), /記録がないため/u);
});

test("the same question written again is the same question (ADR 0171)", () => {
  assert.ok(sameQuestion("X の投稿を再開しますか？", "Xの投稿を再開しますか"));
  assert.ok(
    sameQuestion(
      "にっちのX告知は1日2本です。枠を足して本数を増やしますか？",
      "にっちのX告知は1日2本です。枠を足して、本数を増やしますか。",
    ),
  );
  assert.equal(
    sameQuestion(
      "問い3: 記憶の木をつなぐ範囲はどうしますか",
      "問い5: 保留中の記憶をどうしますか",
    ),
    false,
  );
  assert.equal(sameQuestion("", ""), false);
});

test("a question asked before is found while open, and for a week after it is settled", () => {
  const find = (list: OwnerDecision[], who = "e1"): string | undefined =>
    askedBefore(list, who, "Xの投稿を再開しますか", now)?.id;
  assert.equal(find([decision]), "d1");
  assert.equal(find([decision], "e2"), undefined, "another employee's");
  const answered: OwnerDecision = {
    ...decision,
    status: "answered",
    answer: 0,
    answeredAt: "2026-11-05T00:00:00.000Z",
  };
  assert.equal(find([answered]), "d1");
  assert.equal(
    find([{ ...answered, answeredAt: "2026-10-20T00:00:00.000Z" }]),
    undefined,
    "long settled",
  );
  assert.equal(
    find([{ ...decision, status: "withdrawn" }]),
    undefined,
    "withdrawn",
  );
});

test("the owner's press is the owner's words; the default says it is no approval", () => {
  assert.equal(
    ownerAnswerWords(decision, 0),
    "社長の答え（あなたの質問「X の投稿を再開しますか？」に）: 再開する",
  );
  // With when it was asked: later words of the owner stand over it.
  const dated = ownerAnswerWords(decision, 0, "11/07 09:00");
  assert.match(
    dated,
    /^社長の答え（あなたの質問「X の投稿を再開しますか？」に）: 再開する\n/u,
  );
  assert.match(dated, /この問いは 11\/07 09:00 に出したものです/u);
  assert.match(dated, /新しいほうの社長の言葉に従ってください/u);
  assert.match(dated, /聞き直さないでください/u);
  const fallback = defaultWords(decision, "11:00");
  assert.match(
    fallback,
    /^（OpenCEO から）社長は期限（11:00）までに答えませんでした/u,
  );
  assert.match(fallback, /既定の「待つ」で進めてください/u);
  assert.match(fallback, /社長の答えでも承認でもありません/u);
});

test("CO-223 what the owner wrote is said as written, and approves no more than it asks (ADR 0209)", () => {
  const written = "来週の月曜に再開して。\nそれまでは note だけ";
  const bare = ownerAnswerWords(decision, written);
  assert.match(
    bare,
    /^社長の答え（あなたの質問「X の投稿を再開しますか？」に、選択肢ではなく自分の言葉で）: 来週の月曜に再開して。\nそれまでは note だけ\n/u,
  );
  assert.match(bare, /選択肢のどれかに当てはめ直さないでください/u);
  assert.match(bare, /この言葉がはっきり頼んでいる範囲だけです/u);
  assert.doesNotMatch(bare, /に出したものです/u);
  const dated = ownerAnswerWords(decision, written, "11/07 09:00");
  assert.match(dated, /この問いは 11\/07 09:00 に出したものです/u);
  // A pressed answer says none of that.
  assert.doesNotMatch(
    ownerAnswerWords(decision, 0, "11/07 09:00"),
    /自分の言葉/u,
  );

  // What a settled decision was settled with: the words, where there are any.
  const settled: OwnerDecision = { ...decision, status: "answered" };
  assert.equal(settledAnswer({ ...settled, answerText: written }), written);
  assert.equal(settledAnswer({ ...settled, answer: 0 }), "再開する");
  assert.equal(settledAnswer({ ...decision, status: "defaulted" }), "待つ");
});

test("what the secretary gives back says it is not the owner's approval", () => {
  const words = returnedWords(
    decision,
    "アオイ",
    "社長は11/6に「1日2本で再開」と決めています。",
  );
  assert.match(words, /^（秘書のアオイから）/u);
  assert.match(words, /社長は11\/6に「1日2本で再開」と決めています。/u);
  assert.match(words, /社長の答えでも承認でもありません/u);
  assert.match(words, /公開・送信・支払い/u);
});
