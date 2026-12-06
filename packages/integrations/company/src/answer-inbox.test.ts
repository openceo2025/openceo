import assert from "node:assert/strict";
import test from "node:test";
import {
  answerInbox,
  scheduleResultFrom,
  sourceOf,
  type ScheduleResult,
} from "./answer-inbox.ts";
import type { TurnView } from "./types.ts";
import type { PageView } from "./pages.ts";
import { ownersOwnTurn } from "./service.ts";

const at = (n: number) => new Date(Date.UTC(2026, 10, 6, 4, n)).toISOString();
const turn = (id: string, over: Partial<TurnView> = {}): TurnView => ({
  id,
  employeeId: "e1",
  status: "completed",
  said: "修復方法は？",
  reply: "回答",
  error: "",
  startedAt: at(0),
  finishedAt: at(1),
  runId: null,
  ...over,
});
const page = (id: string): PageView => ({
  id: "p1",
  turnId: id,
  employeeId: "e1",
  kind: "report",
  title: "修復報告",
  createdAt: at(1),
});
const result: ScheduleResult = {
  reason: "recovery_evidence_missing",
  state: "waiting",
  ownerAction: false,
  outcome: "none",
  current: { note: 0, x: 0 },
  daily: { note: 1, x: 0 },
  date: "2026-11-06",
  timeZone: "Asia/Tokyo",
  observedAt: at(20),
  evidence: "Publisher snapshot at observation time",
};
const scheduled = (n: number, over: Partial<TurnView> = {}): TurnView =>
  turn(`s${n}`, {
    said: "（予約していたこと）投稿",
    reply: "今回0本",
    startedAt: at(n * 10),
    finishedAt: at(n * 10 + 2),
    source: {
      origin: "schedule",
      scheduleId: "hourly",
      occurrenceId: `o${n}`,
      scheduledAt: at(n * 10),
    },
    scheduleResult: result,
    ...over,
  });

test("Q/A/P survive >40 later schedules and colleague talks; only an opened ID is read", () => {
  const q = turn("q", { source: { origin: "owner" } });
  const a = turn("a", {
    granted: { said: q.said, at: at(0), turnId: q.id },
    startedAt: at(1),
    finishedAt: at(5),
  });
  const later = Array.from({ length: 50 }, (_, i) => scheduled(i + 1));
  const inbox = answerInbox(
    [q, a, ...later, turn("colleague", { from: "e2", startedAt: at(600) })],
    ["s1"],
    [page(a.id)],
  );
  assert.equal(inbox.questions.length, 1);
  assert.deepEqual(
    inbox.questions[0]?.answers.map((a) => a.turn.id),
    ["q", "a"],
  );
  assert.equal(inbox.questions[0]?.answers[1]?.seen, false);
  assert.equal(inbox.questions[0]?.answers[1]?.pages[0]?.id, "p1");
  const read = answerInbox([q, a, ...later], [a.id], [page(a.id)]);
  assert.equal(read.questions[0]?.answers[0]?.seen, false);
  assert.equal(read.questions[0]?.answers[1]?.seen, true);
  assert.equal(read.questions[0]?.answers[1]?.pages.length, 1);
});

test("out of order completions and supplemental answers return to their own question", () => {
  const q1 = turn("q1"),
    q2 = turn("q2", { startedAt: at(2) });
  const a1 = turn("a1", {
    granted: { said: q1.said, at: at(0), turnId: q1.id },
    startedAt: at(1),
    finishedAt: at(20),
  });
  const a2 = turn("a2", {
    granted: { said: q2.said, at: at(2), turnId: q2.id },
    startedAt: at(3),
    finishedAt: at(10),
  });
  const supplement = turn("a1b", {
    source: { origin: "owner", parentTurnId: a1.id },
    finishedAt: at(25),
  });
  const inbox = answerInbox([q1, q2, a1, a2, supplement], [a1.id], []);
  assert.deepEqual(
    inbox.questions
      .find((q) => q.id === q1.id)
      ?.answers.map((a) => [a.turn.id, a.seen]),
    [
      ["q1", false],
      ["a1", true],
      ["a1b", false],
    ],
  );
  assert.deepEqual(
    inbox.questions.find((q) => q.id === q2.id)?.answers.map((a) => a.turn.id),
    ["q2", "a2"],
  );
});

test("three unchanged zero observations coalesce by occurrence, retaining acknowledgements and all history", () => {
  // The acknowledgement of an occurrence records no result of its own.
  const acknowledged = (n: number): TurnView => {
    const { scheduleResult: _none, ...ack } = scheduled(n, {
      id: `ack${n}`,
      finishedAt: at(n * 10 + 1),
    });
    void _none;
    return ack;
  };
  const runs = [1, 2, 3].flatMap((n) => [acknowledged(n), scheduled(n)]);
  // A duplicated saved turn/log representation is not an extra occurrence.
  const inbox = answerInbox([...runs, runs[1]!], [], []);
  assert.equal(inbox.schedules.length, 1);
  assert.equal(inbox.schedules[0]?.count, 3);
  assert.equal(inbox.schedules[0]?.entries.length, 6);
  assert.equal(inbox.schedules[0]?.notification.turn.id, "s1");
  assert.equal(inbox.schedules[0]?.lastAt, at(32));
  assert.deepEqual(inbox.schedules[0]?.result?.current, { note: 0, x: 0 });
  assert.deepEqual(inbox.schedules[0]?.result?.daily, { note: 1, x: 0 });
});

for (const [name, change] of Object.entries({
  reason: { reason: "content_not_verified" },
  state: { state: "recovered" },
  action: { ownerAction: true },
  outcome: { outcome: "repair_report" },
  current: { current: { note: 1, x: 0 } },
  daily: { daily: { note: 2, x: 0 } },
  day: { date: "2026-11-07" },
})) {
  test(`zero aggregation preserves meaningful change: ${name}`, () => {
    const inbox = answerInbox(
      [
        scheduled(1),
        scheduled(2, { scheduleResult: { ...result, ...change } }),
      ],
      [],
      [],
    );
    assert.equal(inbox.schedules.length, 2);
    assert.equal(inbox.schedules[0]?.notification.turn.id, "s2");
  });
}
test("new report page, separate schedule, unstructured and legacy zeros are never silently combined", () => {
  assert.equal(
    answerInbox([scheduled(1), scheduled(2)], [], [page("s2")]).schedules
      .length,
    2,
  );
  assert.equal(
    answerInbox(
      [
        scheduled(1),
        scheduled(2, {
          source: {
            origin: "schedule",
            scheduleId: "other",
            occurrenceId: "o2",
          },
        }),
      ],
      [],
      [],
    ).schedules.length,
    2,
  );
  const legacy = [1, 2].map((n) =>
    turn(`old${n}`, { said: "（予約していたこと）投稿", reply: "0本" }),
  );
  const inbox = answerInbox(
    [...legacy, turn("answer-zero", { reply: "投稿0本の原因への回答" })],
    [],
    [],
  );
  assert.equal(inbox.schedules.length, 2);
  assert.equal(inbox.questions.length, 1);
  assert.equal(inbox.questions[0]?.source.origin, "unknown");
});
test("legacy grant links recover schedule ancestry; cycles terminate; metadata grants no authority", () => {
  const s = turn("s", { said: "（予約していたこと）投稿" });
  const a = turn("a", { granted: { said: s.said, at: at(0), turnId: s.id } });
  assert.equal(
    sourceOf(
      a,
      new Map([
        [s.id, s],
        [a.id, a],
      ]),
    ).origin,
    "schedule",
  );
  assert.equal(ownersOwnTurn(s), false);
  assert.equal(ownersOwnTurn({ ...s, source: { origin: "owner" } }), false);
  const cycle = turn("cycle", { resumeOf: "cycle" });
  assert.equal(sourceOf(cycle, new Map([[cycle.id, cycle]])).origin, "unknown");
});
test("structured result rejects missing or invented numeric/time values", () => {
  assert.deepEqual(scheduleResultFrom(result), result);
  for (const bad of [
    { ...result, current: { note: -1, x: 0 } },
    { ...result, current: { note: 0.1, x: 0 } },
    { ...result, current: { note: 0 } },
    { ...result, observedAt: "not-time" },
    { ...result, timeZone: "unknown" },
    { ...result, evidence: "" },
    {},
  ])
    assert.equal(scheduleResultFrom(bad), null);
});

test("CO-118 unknown counts remain null and never coalesce with confirmed zero runs", () => {
  const unknown = {
    ...result,
    current: { note: 0, x: null },
    daily: { note: 1, x: null },
    outcome: "outcome_unknown",
  };
  assert.deepEqual(scheduleResultFrom(unknown)?.current, { note: 0, x: null });
  const inbox = answerInbox(
    [
      scheduled(1),
      scheduled(2, { scheduleResult: unknown }),
      scheduled(3, { scheduleResult: unknown }),
    ],
    [],
    [],
  );
  assert.equal(inbox.schedules.length, 3);
  assert.equal(inbox.schedules[1]?.result?.current["x"], null);
});
