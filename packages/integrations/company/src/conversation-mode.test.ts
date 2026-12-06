import assert from "node:assert/strict";
import { test } from "node:test";

import {
  conversationModeBrief,
  grownPast,
  isConversationMode,
  perCallOf,
  turnComparison,
  type TurnMeasure,
} from "./conversation-mode.ts";
import type { WorkState } from "./work-state.ts";

test("the default says nothing in the brief, so it does not change it", () => {
  assert.deepEqual(conversationModeBrief("continue"), []);
  assert.match(conversationModeBrief("fresh").join("\n"), /毎回新しく/u);
  assert.match(conversationModeBrief("grown").join("\n"), /2\.4 万/u);
  assert.equal(isConversationMode("continue"), true);
  assert.equal(isConversationMode("full"), false);
});

test("growth is counted from where the conversation began, and only when reported", () => {
  assert.equal(grownPast(60_000, 84_000), false);
  assert.equal(grownPast(60_000, 84_001), true);
  assert.equal(grownPast(null, 200_000), false);
  assert.equal(grownPast(undefined, 200_000), false);
  assert.equal(grownPast(60_000, null), false);
  assert.equal(perCallOf({ inputTokens: 300, calls: 3 }), 100);
  assert.equal(perCallOf({ inputTokens: 300, calls: null }), 300);
  assert.equal(perCallOf({ inputTokens: null, calls: 3 }), null);
});

const run = (over: Partial<TurnMeasure>): TurnMeasure => ({
  at: "2026-11-08T11:00:00.000Z",
  employeeId: "emp-1",
  turnId: "t",
  runId: "r",
  mode: "continue",
  purpose: "conversation",
  outcome: "completed",
  session: "resume",
  startedAt: "2026-11-08T10:59:00.000Z",
  finishedAt: "2026-11-08T11:00:00.000Z",
  durationMs: 60_000,
  inputTokens: 1000,
  outputTokens: 10,
  totalTokens: 1010,
  perCall: 500,
  stateWay: "block",
  stateId: null,
  refused: 0,
  carriedOn: false,
  ...over,
});

const version = (over: Partial<WorkState>): WorkState => ({
  id: "co-1",
  version: 1,
  title: "t",
  goal: "g",
  assignee: "emp-1",
  status: "running",
  done: [],
  current: "",
  remaining: [],
  next: "",
  doneWhen: [],
  evidence: [],
  where: {},
  openedAt: "2026-11-08T10:00:00.000Z",
  openedBy: "emp-1",
  updatedAt: "2026-11-08T10:00:00.000Z",
  updatedBy: "emp-1",
  ...over,
});

test("work and each conversation mode are set side by side from what happened", () => {
  const { figures, since } = turnComparison({
    runs: [
      run({ turnId: "a", at: "2026-11-08T09:00:00.000Z" }),
      run({
        turnId: "b",
        totalTokens: null,
        perCall: null,
        stateWay: "machine",
      }),
      run({ turnId: "c", mode: "fresh", outcome: "failed", session: "new" }),
      run({
        turnId: "d",
        purpose: "work",
        session: "new",
        stateWay: "tool",
        refused: 2,
        carriedOn: true,
        outcome: "resuming",
      }),
      run({ turnId: "e", purpose: "post", session: "new", outcome: "stopped" }),
    ],
    versions: [],
    modes: { "emp-2": "fresh" },
    employees: ["emp-1", "emp-2"],
  });
  assert.equal(since, "2026-11-08T09:00:00.000Z");
  const of = (group: string) => figures.find((one) => one.group === group)!;
  assert.equal(of("continue").employees, 1);
  assert.equal(of("continue").turns, 2);
  assert.equal(of("continue").measured, 1);
  assert.equal(of("continue").medianTokens, 1010);
  assert.equal(of("continue").medianSeconds, 60);
  assert.equal(of("continue").stateBlock, 1);
  assert.equal(of("continue").stateMachine, 1);
  assert.equal(of("fresh").employees, 1);
  assert.equal(of("fresh").failed, 1);
  assert.equal(of("grown").turns, 0);
  assert.equal(of("grown").medianTokens, null);
  assert.equal(of("work").employees, 2);
  assert.equal(of("work").turns, 2);
  assert.equal(
    of("work").failed,
    1,
    "stopped counts; carried on later does not",
  );
  assert.equal(of("work").refused, 2);
  assert.equal(of("work").carriedOn, 1);
  assert.equal(of("work").stateTool, 1);
});

test("work done again is counted; a conversation's rolling state and unconfirmed ones are not", () => {
  const { figures } = turnComparison({
    runs: [run({ turnId: "w", purpose: "work", session: "new" })],
    versions: [
      version({ id: "co-1", version: 1, via: "block" }),
      version({ id: "co-1", version: 2, status: "done", via: "block" }),
      version({
        id: "co-1",
        version: 3,
        status: "done",
        where: { turnId: "w" },
      }),
      version({ id: "co-2", version: 1, status: "done" }),
      version({ id: "co-2", version: 2, status: "running" }),
      version({ id: "talk-emp-1", version: 1, status: "done", via: "block" }),
      version({ id: "talk-emp-1", version: 2, status: "running" }),
      version({ id: "run-x", version: 1, via: "machine", status: "done" }),
    ],
    modes: {},
    employees: ["emp-1"],
  });
  const work = figures.find((one) => one.group === "work")!;
  assert.equal(work.states, 2);
  assert.equal(work.statesDone, 1);
  assert.equal(work.reopened, 1);
  assert.equal(work.medianWrites, 3);
});
