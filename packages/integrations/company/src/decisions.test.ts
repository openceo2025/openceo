import assert from "node:assert/strict";
import test from "node:test";

import {
  decisionFrom,
  defaultWords,
  dueDecisions,
  ownerAnswerWords,
  type OwnerDecision,
} from "./decisions.ts";

const now = new Date("2026-11-07T00:00:00.000Z");

test("a decision is one short question, two to four answers, a default among them and a deadline", () => {
  const made = decisionFrom(
    {
      question: "X の投稿を再開しますか？",
      options: ["再開する", "note だけ", "待つ"],
      default: "待つ",
      deadline_minutes: 120,
    },
    now,
  );
  assert.deepEqual(made, {
    question: "X の投稿を再開しますか？",
    options: ["再開する", "note だけ", "待つ"],
    defaultOption: 2,
    deadline: "2026-11-07T02:00:00.000Z",
  });
  // A day when no deadline is given.
  const usual = decisionFrom(
    { question: "q", options: ["a", "b"], default: "a" },
    now,
  );
  assert.equal(
    typeof usual === "object" ? usual.deadline : "",
    "2026-11-08T00:00:00.000Z",
  );
});

test("what cannot be a decision is refused with why", () => {
  const refused = (args: Record<string, unknown>) =>
    typeof decisionFrom(args, now) === "string";
  assert.ok(refused({ options: ["a", "b"], default: "a" }), "no question");
  assert.ok(
    refused({ question: "x".repeat(141), options: ["a", "b"], default: "a" }),
  );
  assert.ok(
    refused({ question: "q", options: ["a"], default: "a" }),
    "one answer",
  );
  assert.ok(
    refused({
      question: "q",
      options: ["a", "b", "c", "d", "e"],
      default: "a",
    }),
  );
  assert.ok(
    refused({ question: "q", options: ["a", "a"], default: "a" }),
    "the same twice",
  );
  assert.ok(
    refused({ question: "q", options: ["a", "b"], default: "c" }),
    "default not an answer",
  );
  assert.ok(
    refused({
      question: "q",
      options: ["a", "b"],
      default: "a",
      deadline_minutes: 5,
    }),
  );
  assert.ok(
    refused({
      question: "q",
      options: ["a", "b"],
      default: "a",
      deadline_minutes: 20_000,
    }),
  );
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
};

test("only open decisions past their deadline are due", () => {
  assert.deepEqual(dueDecisions([decision], now), []);
  assert.deepEqual(
    dueDecisions([decision], new Date("2026-11-07T02:00:00.000Z")).map(
      (one) => one.id,
    ),
    ["d1"],
  );
  assert.deepEqual(
    dueDecisions(
      [{ ...decision, status: "answered" }],
      new Date("2026-11-08T00:00:00.000Z"),
    ),
    [],
  );
});

test("the owner's press is the owner's words; the default says it is no approval", () => {
  assert.equal(
    ownerAnswerWords(decision, 0),
    "社長の答え（あなたの質問「X の投稿を再開しますか？」に）: 再開する",
  );
  const fallback = defaultWords(decision, "11:00");
  assert.match(
    fallback,
    /^（OpenCEO から）社長は期限（11:00）までに答えませんでした/u,
  );
  assert.match(fallback, /既定の「待つ」で進めてください/u);
  assert.match(fallback, /社長の答えでも承認でもありません/u);
});
