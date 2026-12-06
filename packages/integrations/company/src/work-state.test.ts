import assert from "node:assert/strict";
import test from "node:test";

import {
  goneWorkStatesToClose,
  workStatesBrief,
  writeWorkState,
  type WorkState,
} from "./work-state.ts";

const NOW = "2026-11-07T12:00:00.000Z";

test("nothing is closed when nobody is known to be in the company (CO-121)", () => {
  const one = {
    id: "abc-1",
    version: 1,
    title: "t",
    goal: "g",
    assignee: "x",
    status: "running",
    done: [],
    current: "",
    remaining: [],
    next: "",
    doneWhen: [],
    evidence: [],
    where: {},
    openedAt: "2026-11-01T00:00:00.000Z",
    openedBy: "x",
    updatedAt: "2026-11-01T00:00:00.000Z",
    updatedBy: "x",
  } satisfies WorkState;
  // An empty list means the employees could not be read.
  assert.deepEqual(goneWorkStatesToClose([one], new Set(), "now"), []);
  assert.equal(
    goneWorkStatesToClose([one], new Set(["y"]), "now")[0]?.closed,
    "assignee_gone",
  );
  assert.deepEqual(goneWorkStatesToClose([one], new Set(["x"]), "now"), []);
});

function opened(): WorkState {
  const result = writeWorkState({
    args: {
      id: "co-104-lag",
      based_on: 0,
      title: "ラグを直す",
      goal: "OpenCEO 全体のラグを解消して",
      done_when: ["gate が通る"],
    },
    previous: null,
    caller: "employee-nao",
    assignee: null,
    now: NOW,
  });
  assert.ok(result.ok);
  return result.state;
}

test("a work state opens at version 1 with the caller as assignee, and is no approval (ADR 0124)", () => {
  const state = opened();
  assert.equal(state.version, 1);
  assert.equal(state.assignee, "employee-nao");
  assert.equal(state.status, "running");
  assert.deepEqual(state.doneWhen, ["gate が通る"]);
  assert.equal(state.openedBy, "employee-nao");
  // Nothing in it reads as the owner's grant.
  assert.equal("granted" in state, false);
  assert.equal("approvals" in state, false);
});

test("a write names the version it read: the next version keeps what it left out; an older one is refused with the newer", () => {
  const first = opened();
  const second = writeWorkState({
    args: {
      id: "co-104-lag",
      based_on: 1,
      current: "計測している",
      where: { worktree: "claude/lag-1107" },
    },
    previous: first,
    caller: "employee-mitsuki",
    assignee: null,
    now: "2026-11-07T12:05:00.000Z",
  });
  assert.ok(second.ok);
  assert.equal(second.state.version, 2);
  assert.equal(second.state.goal, first.goal);
  assert.deepEqual(second.state.doneWhen, first.doneWhen);
  assert.equal(second.state.current, "計測している");
  assert.deepEqual(second.state.where, { worktree: "claude/lag-1107" });
  assert.equal(second.state.updatedBy, "employee-mitsuki");
  assert.equal(second.state.openedBy, "employee-nao");
  // Somebody who read version 1 writes after: refused, told what is there.
  const late = writeWorkState({
    args: { id: "co-104-lag", based_on: 1, current: "別のこと" },
    previous: second.state,
    caller: "employee-nao",
    assignee: null,
    now: "2026-11-07T12:06:00.000Z",
  });
  assert.equal(late.ok, false);
  assert.ok(!late.ok && "conflict" in late);
  assert.equal(late.conflict.version, 2);
});

test("a state is refused without an id, a version, or (when opened) a title and goal, or with an unknown status", () => {
  const ask = (args: Record<string, unknown>, previous: WorkState | null) =>
    writeWorkState({
      args,
      previous,
      caller: "employee-nao",
      assignee: null,
      now: NOW,
    });
  for (const [args, previous] of [
    [{ based_on: 0, title: "t", goal: "g" }, null],
    [{ id: "Bad Id", based_on: 0, title: "t", goal: "g" }, null],
    [{ id: "abc", title: "t", goal: "g" }, null],
    [{ id: "abc", based_on: -1, title: "t", goal: "g" }, null],
    [{ id: "abc", based_on: 3, title: "t", goal: "g" }, null],
    [{ id: "abc", based_on: 0, title: "t" }, null],
    [{ id: "abc", based_on: 0, title: "t", goal: "g", status: "maybe" }, null],
  ] as const) {
    const result = ask(args, previous);
    assert.equal(result.ok, false, JSON.stringify(args));
    assert.ok(!result.ok && "reason" in result);
  }
  // Opening over one that is there is a stale write, not a new one.
  const again = ask(
    { id: "co-104-lag", based_on: 0, title: "t", goal: "g" },
    opened(),
  );
  assert.ok(!again.ok && "conflict" in again);
});

test("a work run is shown only open work, newest first and a few, with where it stands", () => {
  const at = (id: string, minute: number, status = "running") =>
    ({
      ...opened(),
      id,
      title: `仕事 ${id}`,
      status,
      next: `次は ${id}`,
      updatedAt: `2026-11-07T12:${String(minute).padStart(2, "0")}:00.000Z`,
    }) as WorkState;
  assert.deepEqual(workStatesBrief([at("done-one", 1, "done")]), []);
  const brief = workStatesBrief([
    at("old-one", 1),
    at("aaa-1", 2),
    at("aaa-2", 3),
    at("aaa-3", 4),
    at("aaa-4", 5),
    at("new-one", 9),
    at("done-two", 10, "done"),
  ]).join("\n");
  assert.match(brief, /仕事 new-one（id: new-one、version 1、running）/u);
  assert.match(brief, /次: 次は new-one/u);
  assert.match(brief, /承認ではありません/u);
  assert.doesNotMatch(brief, /old-one/u);
  assert.doesNotMatch(brief, /done-two/u);
  assert.match(brief, /ほかに 1 件/u);
  assert.ok(brief.indexOf("new-one") < brief.indexOf("aaa-4"));
});
