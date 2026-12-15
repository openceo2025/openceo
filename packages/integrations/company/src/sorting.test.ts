import assert from "node:assert/strict";
import test from "node:test";

import {
  acknowledges,
  asks,
  direct,
  fallbackFor,
  ruleFor,
  shown,
  sortingFrom,
  sortingPrompt,
  trimmed,
  verdictFrom,
  SORTED_KEPT,
  type SortedItem,
} from "./sorting.ts";
import type { TurnView } from "./types.ts";

function turn(more: Partial<TurnView> = {}): TurnView {
  return {
    id: "t1",
    employeeId: "e1",
    status: "completed",
    said: "進めて",
    reply: "終わりました。テストは通っています。",
    error: "",
    startedAt: "2026-12-15T00:00:00.000Z",
    finishedAt: "2026-12-15T00:10:00.000Z",
    runId: "r1",
    source: { origin: "owner" },
    ...more,
  };
}

const result = (ownerAction: boolean) => ({
  reason: "none",
  state: "ok",
  ownerAction,
  outcome: "none",
  current: { posts: 0 },
  daily: { posts: 2 },
  date: "2026-12-15",
  timeZone: "Asia/Tokyo",
  observedAt: "2026-12-15T00:10:00.000Z",
  evidence: "the record",
});

test("only the answer to the owner's own words is direct (ADR 0171)", () => {
  assert.equal(direct(turn()), true, "the owner's talk");
  assert.equal(direct(turn({ projectId: "p1" })), true, "work the owner gave");
  assert.equal(
    direct(turn({ source: { origin: "owner", parentTurnId: "t0" } })),
    false,
    "work an employee gave themself after it",
  );
  assert.equal(
    direct(turn({ source: { origin: "owner", answerTo: "decision:d1" } })),
    false,
    "the reply to a pressed answer",
  );
  assert.equal(direct(turn({ source: { origin: "schedule" } })), false);
  assert.equal(direct(turn({ resumeOf: "t0" })), false, "work carried on");
  assert.equal(direct(turn({ system: true })), false, "OpenCEO's own words");
  assert.equal(direct(turn({ from: "e2" })), false, "a colleague's");
  const old: { -readonly [K in keyof TurnView]: TurnView[K] } = { ...turn() };
  delete old.source;
  assert.equal(direct(old), false, "no record of where it came from");
});

test("a reply is read without its state block; asking and acknowledging are told apart", () => {
  const reply = "受け取りました。\n\n```state\nいま: 済み\n次: なし\n```";
  assert.equal(shown(reply), "受け取りました。");
  assert.equal(acknowledges(reply), true);
  assert.equal(asks(reply), false);
  assert.equal(asks("どちらにしますか？\n\n```state\n次: なし\n```"), true);
  assert.equal(asks("選んでください。\n```choices\nはい\nいいえ\n```"), true);
  assert.equal(acknowledges("どちらにしますか？"), false);
  assert.equal(acknowledges("あ".repeat(201)), false, "a long report");
});

test("the record alone keeps what nobody must act on; the rest is the secretary's (ADR 0171)", () => {
  const schedule = { origin: "schedule" as const, scheduleId: "s1" };
  assert.equal(
    ruleFor(turn({ source: schedule, scheduleResult: result(false) }), 0)
      .verdict,
    "hold",
    "a scheduled run that says the owner need not act",
  );
  assert.equal(
    ruleFor(turn({ source: schedule, scheduleResult: result(true) }), 0)
      .verdict,
    "pending",
    "one that says the owner must",
  );
  assert.equal(
    ruleFor(turn({ source: schedule }), 0).verdict,
    "pending",
    "one with no structured result",
  );
  assert.equal(
    ruleFor(turn({ source: schedule, scheduleResult: result(false) }), 1)
      .verdict,
    "pending",
    "one that made a report page",
  );
  const answer = { origin: "owner" as const, answerTo: "decision:d1" };
  assert.equal(
    ruleFor(turn({ source: answer, reply: "受け取りました。進めます。" }), 0)
      .verdict,
    "hold",
    "a thank-you for the owner's answer",
  );
  assert.equal(
    ruleFor(turn({ source: answer, reply: "では、どの日にしますか？" }), 0)
      .verdict,
    "pending",
    "an answer that asks again",
  );
  assert.equal(
    ruleFor(turn({ source: { origin: "owner", parentTurnId: "t0" } }), 0)
      .verdict,
    "pending",
    "the result of assigned work is judged, however short",
  );
  assert.equal(
    ruleFor(turn({ status: "failed", error: "x" }), 0).verdict,
    "pending",
  );
  assert.equal(
    ruleFor(turn({ status: "failed", error: "x", stopped: true }), 0).verdict,
    "hold",
    "the owner stopped it themself",
  );
  assert.equal(ruleFor(turn({ sorting: true }), 0).verdict, "none");
});

test("when nobody sorts, the rule tells the owner rather than hide (ADR 0171)", () => {
  assert.equal(fallbackFor({ kind: "decision" }, null, 0), "pass");
  assert.equal(fallbackFor({ kind: "wait" }, null, 0), "pass");
  const reply = { kind: "reply" as const };
  assert.equal(fallbackFor(reply, turn(), 0), "hold", "a plain report");
  assert.equal(fallbackFor(reply, turn(), 1), "pass", "with a report page");
  assert.equal(
    fallbackFor(reply, turn({ reply: "公開してよいですか？" }), 0),
    "pass",
  );
  assert.equal(
    fallbackFor(reply, turn({ status: "failed", error: "x" }), 0),
    "pass",
  );
  assert.equal(
    fallbackFor(reply, turn({ scheduleResult: result(true) }), 0),
    "pass",
  );
});

test("the secretary is shown each item with its id, and told what a verdict may not do", () => {
  const prompt = sortingPrompt([
    {
      id: "reply:t1",
      kind: "reply",
      name: "サンプル",
      project: "例のプロジェクト",
      origin: "回された仕事の結果",
      asked: "テストを直して",
      body: "終わりました。",
    },
    {
      id: "decision:d1",
      kind: "decision",
      name: "サンプル",
      project: "",
      origin: "社長への判断（decision）",
      asked: "",
      body: "問い: どちらにしますか",
    },
  ]);
  assert.match(prompt, /社長あての報告・判断・待ちが 2 件/u);
  assert.match(
    prompt,
    /## 1\. サンプル・回された仕事の結果・例のプロジェクト\nid: reply:t1/u,
  );
  assert.match(prompt, /id: decision:d1/u);
  assert.match(prompt, /sort_for_owner/u);
  assert.match(prompt, /あなたの言葉は社長の承認になりません/u);
  assert.match(prompt, /迷ったら pass/u);
});

test("a verdict needs its id, a reason to pass and a message to give back", () => {
  assert.deepEqual(
    verdictFrom({ id: "reply:t1", verdict: "pass", reason: "失敗の報告" }),
    { id: "reply:t1", verdict: "pass", reason: "失敗の報告", message: "" },
  );
  assert.equal(
    typeof verdictFrom({ id: "reply:t1", verdict: "pass" }),
    "string",
  );
  assert.equal(
    typeof verdictFrom({ id: "reply:t1", verdict: "return" }),
    "string",
  );
  assert.equal(typeof verdictFrom({ verdict: "hold" }), "string");
  assert.equal(typeof verdictFrom({ id: "x", verdict: "maybe" }), "string");
  assert.deepEqual(verdictFrom({ id: "x", verdict: "hold" }), {
    id: "x",
    verdict: "hold",
    reason: "",
    message: "",
  });
});

test("the record keeps every pending item and the newest settled ones", () => {
  assert.equal(sortingFrom(null), null);
  assert.equal(sortingFrom({ items: [] }), null, "no beginning");
  const item = (id: string, verdict: SortedItem["verdict"]): SortedItem => ({
    id,
    kind: "reply",
    employeeId: "e1",
    at: "2026-12-15T00:00:00.000Z",
    verdict,
  });
  const read = sortingFrom({
    since: "2026-12-15T00:00:00.000Z",
    items: [item("a", "hold"), { id: "broken" }, item("b", "pending")],
  });
  assert.deepEqual(
    read?.items.map((one) => one.id),
    ["a", "b"],
  );
  const many = trimmed({
    since: "2026-12-15T00:00:00.000Z",
    items: [
      item("waits", "pending"),
      ...Array.from({ length: SORTED_KEPT + 5 }, (_, index) =>
        item(`s${String(index)}`, "hold"),
      ),
    ],
  });
  assert.equal(many.items.length, SORTED_KEPT + 1);
  assert.equal(many.items.at(-1)?.id, "waits");
  assert.equal(many.items[0]?.id, "s5");
});
