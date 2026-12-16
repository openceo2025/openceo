import assert from "node:assert/strict";
import test from "node:test";

import type { AttentionCall, AttentionNote } from "./attention.ts";
import { AttentionWatch } from "./attention-watch.ts";

/** The calls go out once, again while urgent, and stop when answered. */

function watchOf(calls: { now: AttentionCall[] }) {
  let minute = 0;
  const sent: string[] = [];
  const watch = new AttentionWatch({
    calls: async () => calls.now,
    channels: async () => [
      {
        name: "broken",
        send: async () => {
          throw new Error("no network");
        },
      },
      {
        name: "phone",
        send: async (note: AttentionNote) => {
          sent.push(`${note.key}#${String(note.count)}`);
        },
      },
    ],
    now: () => minute * 60_000,
  });
  return {
    watch,
    sent,
    at: (value: number) => {
      minute = value;
    },
  };
}

const call = (key: string, urgent: boolean): AttentionCall => ({
  key,
  kind: "approval",
  employeeId: "e1",
  name: "ナオ",
  urgent,
  project: "",
  about: "",
});

test("every look settles what a channel held back, with the calls still waiting, even when a channel fails (CO-113)", async () => {
  const seen: string[][] = [];
  let calls = [call("a", false)];
  const watch = new AttentionWatch({
    calls: async () => calls,
    channels: async () => [],
    settle: async (live) => {
      seen.push([...live]);
      throw new Error("no toast");
    },
    now: () => 0,
  });
  await watch.tick();
  calls = [];
  await watch.tick();
  assert.deepEqual(seen, [["a"], []]);
});

test("what waited before the watch started is not called at once, but is reminded", async () => {
  const calls = { now: [call("old", true)] };
  const { watch, sent, at } = watchOf(calls);
  await watch.tick();
  assert.deepEqual(sent, []);
  at(2);
  await watch.tick();
  assert.deepEqual(sent, ["old#2"]);
});

test("a restart goes on with an old wait's reminders instead of starting them again (CO-128)", async () => {
  const needed = (since: number): AttentionCall => ({
    ...call(`needed-${String(since)}`, false),
    kind: "needed",
    since: new Date(since * 60_000).toISOString(),
  });
  // One has waited for two days, one for five minutes.
  const calls = { now: [needed(0), needed(2875)] };
  const { watch, sent, at } = watchOf(calls);
  at(2880);
  await watch.tick();
  for (const minute of [2885, 2890, 2905, 2910, 3000]) {
    at(minute);
    await watch.tick();
  }
  assert.deepEqual(sent, ["needed-2875#2", "needed-2875#3"]);
});

test("a new call goes out once on every channel, even when one fails", async () => {
  const calls = { now: [] as AttentionCall[] };
  const { watch, sent, at } = watchOf(calls);
  await watch.tick();
  calls.now = [call("plain", false)];
  await watch.tick();
  await watch.tick();
  assert.deepEqual(sent, ["plain#1"]);
  at(10);
  await watch.tick();
  at(30);
  await watch.tick();
  at(300);
  await watch.tick();
  assert.deepEqual(sent, ["plain#1", "plain#2", "plain#3"]);
});

test("a decision is called until it is settled, and a restart does not call it at once (ADR 0175)", async () => {
  // Minute 0 is 9:00 in Tokyo.
  const decision: AttentionCall = {
    ...call("decision:e1:d1", false),
    kind: "decision",
    since: new Date(0).toISOString(),
    timeZone: "Asia/Tokyo",
  };
  const calls = { now: [] as AttentionCall[] };
  const { watch, sent, at } = watchOf(calls);
  await watch.tick();
  calls.now = [decision];
  for (const minute of [0, 10, 30, 149, 150, 270]) {
    at(minute);
    await watch.tick();
  }
  assert.deepEqual(
    sent.map((one) => one.split("#")[1]),
    ["1", "2", "3", "4", "5"],
  );
  calls.now = [];
  at(390);
  await watch.tick();
  assert.equal(sent.length, 5, "answered, it is not called again");

  const again = watchOf({ now: [decision] });
  for (const minute of [300, 301, 302, 390, 391]) {
    again.at(minute);
    await again.watch.tick();
  }
  assert.deepEqual(again.sent, ["decision:e1:d1#6"]);
});

test("an urgent call is repeated on its plan, and forgotten once answered", async () => {
  const calls = { now: [] as AttentionCall[] };
  const { watch, sent, at } = watchOf(calls);
  await watch.tick();
  calls.now = [call("pc", true)];
  await watch.tick();
  for (const minute of [1, 2, 3, 5, 10, 20, 40, 80]) {
    at(minute);
    await watch.tick();
  }
  assert.deepEqual(sent, ["pc#1", "pc#2", "pc#3", "pc#4", "pc#5", "pc#6"]);
  // Answered: gone. The same key again is a new call.
  calls.now = [];
  await watch.tick();
  calls.now = [call("pc", true)];
  await watch.tick();
  assert.equal(sent.at(-1), "pc#1");
});
