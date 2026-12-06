import assert from "node:assert/strict";
import { test } from "node:test";

import {
  MACHINE_STATES_OPEN,
  NO_CHANGES,
  headOf,
  machineStatesToClose,
  runStateId,
  stateAfterTurn,
  takeStateBlock,
  talkStateId,
  withoutStateBlock,
} from "./turn-state.ts";
import type { WorkState } from "./work-state.ts";

const NOW = "2026-11-08T11:00:00.000Z";

test("a state block at the end comes off, and reads as the four fields", () => {
  const { text, block } = takeStateBlock(
    "結論です。\n\nくわしく。\n\n```state\nid: co-110-x\nいま: 作った\n次: 試す\n残り: A ／ B\n理由: 先に形を決める\n```\n",
  );
  assert.equal(text, "結論です。\n\nくわしく。");
  assert.deepEqual(block, {
    id: "co-110-x",
    now: "作った",
    next: "試す",
    left: ["A", "B"],
    why: "先に形を決める",
  });
});

test("the block may have the owner's choices before or after it, and they stay", () => {
  const choices = "```choices\nはい\nいいえ\n```";
  const after = takeStateBlock(
    `決めて。\n\n\`\`\`state\nいま: 待つ\n\`\`\`\n\n${choices}`,
  );
  assert.equal(after.text, `決めて。\n\n${choices}`);
  assert.equal(after.block?.now, "待つ");
  const before = takeStateBlock(
    `決めて。\n\n${choices}\n\n\`\`\`state\nいま: 待つ\n\`\`\``,
  );
  assert.equal(before.text, `決めて。\n\n${choices}`);
  assert.equal(before.block?.now, "待つ");
});

test("a block in the middle of a reply is something being shown, and stays", () => {
  const reply =
    "枠はこう書きます。\n\n```state\nいま: 例\n```\n\nこれで保存されます。";
  assert.deepEqual(takeStateBlock(reply), { text: reply, block: null });
  // With a real one after it, only the last is taken.
  const both = takeStateBlock(`${reply}\n\n\`\`\`state\nいま: 本物\n\`\`\``);
  assert.equal(both.block?.now, "本物");
  assert.match(both.text, /いま: 例/u);
});

test("left as a list, nothing, and other spellings", () => {
  const list = takeStateBlock(
    "はい。\n```state\nnow: a\nnext: なし\n残り:\n- 一つ目: 中身\n- 二つ目\nwhy: b\n続きの行\n```",
  ).block;
  assert.deepEqual(list, {
    now: "a",
    next: "",
    left: ["一つ目: 中身", "二つ目"],
    why: "b 続きの行",
  });
  assert.deepEqual(
    takeStateBlock("はい。\n```状態\n残り: なし\n次：なし\n```").block,
    { next: "", left: [] },
  );
  // A path is not split into two items.
  assert.deepEqual(
    takeStateBlock("はい。\n```state\n残り: src/a.ts を直す\n```").block?.left,
    ["src/a.ts を直す"],
  );
  assert.equal(takeStateBlock("はい。\n```state\nなんとなく\n```").block, null);
  assert.equal(
    takeStateBlock("はい。\n```state\nなんとなく\n```").text,
    "はい。",
  );
});

test("a reply with no block is left exactly as it was", () => {
  const reply = "  はい。\n\n```\nnpm test\n```\n";
  assert.deepEqual(takeStateBlock(reply), { text: reply, block: null });
});

test("while a reply arrives, a block never shows, even half of it", () => {
  assert.equal(withoutStateBlock("はい。\n\n```state\nいま: 書いて"), "はい。");
  assert.equal(withoutStateBlock("はい。\n\n```stat"), "はい。\n");
  assert.equal(withoutStateBlock("はい。\n`"), "はい。");
  assert.equal(withoutStateBlock("途中の `code"), "途中の `code");
  // Another block stays as it arrives.
  assert.equal(
    withoutStateBlock("はい。\n```choices\nは"),
    "はい。\n```choices\nは",
  );
});

test("ids stay within what a work state allows, and work keeps its id when carried on", () => {
  assert.equal(talkStateId("887F5ae7-75a3"), "talk-887f5ae7-75a3");
  assert.equal(runStateId({ id: "aaa-1" }), "run-aaa-1");
  assert.equal(runStateId({ id: "bbb-2", resumeOf: "aaa-1" }), "run-aaa-1");
});

test("the first line that says something, cut short", () => {
  assert.equal(headOf("\n\n  一行目\n二行目"), "一行目");
  assert.equal(headOf("あ".repeat(500)).length, 201);
  assert.equal(headOf(""), "");
});

const base = {
  id: "run-aaa",
  previous: null,
  block: null,
  written: false,
  talk: false,
  employeeId: "emp-1",
  title: "テストを直して",
  asker: "社長",
  system: false,
  said: "テストを直して",
  turnId: "turn-1",
  runId: "run-1",
  reply: "直しました。\nくわしく。",
  error: "",
  ok: true,
  changes: NO_CHANGES,
  now: NOW,
} as const;

test("with no block: words as said, the head of the reply, and not confirmed", () => {
  const state = stateAfterTurn(base);
  assert.equal(state.via, "machine");
  assert.equal(state.version, 1);
  assert.equal(state.goal, "社長（2026-11-08 11:00 UTC）: テストを直して");
  assert.equal(state.current, "（未確認）返事の頭: 直しました。");
  assert.equal(state.status, "waiting");
  assert.deepEqual(state.done, ["2026-11-08 11:00 直しました。"]);
  assert.deepEqual(state.evidence, ["turn turn-1（run run-1）"]);
  assert.equal(state.assignee, "emp-1");

  const stopped = stateAfterTurn({
    ...base,
    reply: "",
    error: "利用枠の上限",
    ok: false,
  });
  assert.equal(stopped.current, "（未確認）止まったときの言葉: 利用枠の上限");
  assert.equal(stopped.status, "running");
  assert.deepEqual(stopped.done, []);
});

test("the owner's words are kept whole beside a colleague's asking", () => {
  const state = stateAfterTurn({
    ...base,
    asker: "シン",
    said: "直して",
    granted: "ラグを全部直して",
  });
  assert.equal(
    state.goal,
    "シン（2026-11-08 11:00 UTC）: 直して\n社長の言葉: ラグを全部直して",
  );
});

test("with a block: the employee's four over what was there, the rest untouched", () => {
  const previous = stateAfterTurn(base);
  const state = stateAfterTurn({
    ...base,
    previous: { ...previous, doneWhen: ["gate"], title: "前の題" },
    said: "続きをやって",
    block: { now: "試した", next: "仕上げる", left: ["ADR"], why: "順番" },
    turnId: "turn-2",
    runId: "run-2",
  });
  assert.equal(state.via, "block");
  assert.equal(state.version, 2);
  assert.equal(state.title, "前の題");
  assert.equal(state.goal, previous.goal);
  assert.deepEqual(state.doneWhen, ["gate"]);
  assert.equal(state.current, "試した");
  assert.equal(state.next, "仕上げる");
  assert.deepEqual(state.remaining, ["ADR"]);
  assert.equal(state.reason, "順番");
  assert.equal(state.where.turnId, "turn-2");
  assert.equal(state.done.length, 2);
  assert.deepEqual(state.evidence, [
    "turn turn-1（run run-1）",
    "turn turn-2（run run-2）",
  ]);
});

test("a block that leaves things out keeps what they were, and the next word back opens work", () => {
  const previous = stateAfterTurn({
    ...base,
    block: { now: "a", next: "b", left: ["c"] },
  });
  assert.equal(previous.status, "running");
  const later = stateAfterTurn({ ...base, previous, block: { now: "d" } });
  assert.equal(later.next, "b");
  assert.deepEqual(later.remaining, ["c"]);
  const done = stateAfterTurn({
    ...base,
    previous: later,
    block: { next: "", left: [] },
  });
  assert.equal(done.status, "done");
  const again = stateAfterTurn({
    ...base,
    previous: done,
    block: { now: "やり直す", next: "直す" },
  });
  assert.equal(again.status, "running");
  // Only saying nothing is next ends it: a block of just `いま` does not.
  const open = stateAfterTurn({ ...base, block: { now: "a" } });
  assert.equal(open.status, "running");
});

test("a state written with the tool stands; only the evidence is added", () => {
  const previous: WorkState = {
    ...stateAfterTurn(base),
    current: "道具で書いた",
    next: "次の手",
  };
  const state = stateAfterTurn({
    ...base,
    previous,
    written: true,
    turnId: "turn-2",
  });
  assert.equal(state.via, undefined);
  assert.equal(state.current, "道具で書いた");
  assert.equal(state.next, "次の手");
  assert.ok(state.evidence.at(-1)?.startsWith("turn turn-2"));
});

test("a conversation's state follows what it was last asked, not what OpenCEO says", () => {
  const first = stateAfterTurn({ ...base, talk: true, title: "いまの会話" });
  assert.deepEqual(first.done, []);
  const asked = stateAfterTurn({
    ...base,
    talk: true,
    previous: first,
    said: "別のこと",
  });
  assert.match(asked.goal, /: 別のこと$/u);
  assert.equal(asked.evidence.length, 1);
  const notice = stateAfterTurn({
    ...base,
    talk: true,
    previous: asked,
    system: true,
    asker: "OpenCEO",
    said: "利用枠が戻りました",
  });
  assert.equal(notice.goal, asked.goal);
});

test("commits and the folder's changes come in as evidence, and say whose they may be", () => {
  const state = stateAfterTurn({
    ...base,
    changes: {
      commits: ["abc 直した"],
      files: ["M a.ts", "M b.ts", "M c.ts", "M d.ts", "M e.ts", "M f.ts"],
    },
  });
  assert.ok(state.evidence.includes("同じ時間のコミット abc 直した"));
  assert.ok(
    state.evidence.includes(
      "作業フォルダの差分 6 件: M a.ts、M b.ts、M c.ts、M d.ts、M e.ts",
    ),
  );
});

test("states nobody confirmed do not pile up: the oldest are closed, saying so", () => {
  const made = (minute: number, id: string): WorkState =>
    stateAfterTurn({
      ...base,
      id,
      now: `2026-11-08T11:${String(minute).padStart(2, "0")}:00.000Z`,
    });
  const states = [
    made(1, "run-a"),
    made(2, "run-b"),
    made(3, "run-c"),
    made(4, "run-d"),
    made(5, "run-e"),
    { ...made(6, "talk-emp-1") },
    { ...made(0, "run-other"), assignee: "emp-2" },
    stateAfterTurn({ ...base, id: "run-mine", block: { now: "x" } }),
  ];
  const closed = machineStatesToClose(states, "emp-1", NOW);
  assert.equal(MACHINE_STATES_OPEN, 3);
  assert.deepEqual(
    closed.map((one) => one.id),
    ["run-b", "run-a"],
  );
  assert.equal(closed[0]?.status, "done");
  assert.equal(closed[0]?.version, 2);
  assert.match(closed[0]?.current ?? "", /済んだとは限りません/u);
  assert.equal(closed[0]?.via, "machine");
});
