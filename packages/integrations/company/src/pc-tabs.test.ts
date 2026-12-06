import assert from "node:assert/strict";
import test from "node:test";

import type { AttentionNote } from "./attention.ts";
import {
  CallsLeftToTabs,
  PC_TAB_MS,
  PcTabs,
  TAB_NOTICE_MS,
  TAB_REMINDER_NOTICE_MS,
  pcChannel,
  tabNoticeFrom,
} from "./pc-tabs.ts";

/** Which office tabs on the PC call the owner themselves (CO-106). */

const note = (key: string, count = 1): AttentionNote => ({
  key,
  kind: "reply",
  title: "t",
  body: "b",
  detail: "",
  employeeId: "e1",
  urgent: false,
  count,
});

/** A tab open and looking, a call left to it, and a clock. */
function leftToTab() {
  let now = 1_000_000;
  const clock = () => now;
  const tabs = new PcTabs(clock);
  tabs.look("a");
  const calls = new CallsLeftToTabs(tabs, clock);
  const toasts: string[] = [];
  const channel = pcChannel(
    {
      name: "pc",
      send: async (one) => {
        toasts.push(one.key);
      },
    },
    tabs,
    calls,
  );
  return {
    tabs,
    calls,
    toasts,
    channel,
    pass: (ms: number) => {
      now += ms;
    },
    overdue: (...live: string[]) =>
      calls.overdue(new Set(live)).map((one) => `${one.note.key}:${one.why}`),
  };
}

test("with a tab open a call is held, not toasted; with none it is toasted at once", async () => {
  const { tabs, toasts, channel, overdue } = leftToTab();
  await channel.send(note("k"));
  assert.deepEqual(toasts, [], "the tab goes first, so touching it comes back");
  assert.deepEqual(overdue("k"), []);
  tabs.leave("a");
  await channel.send(note("other"));
  assert.deepEqual(toasts, ["other"]);
});

test("a call no tab answers for goes out once when its time is up, the bug the owner saw", async () => {
  const { calls, pass, overdue } = leftToTab();
  calls.hold(note("k"));
  pass(TAB_NOTICE_MS - 1);
  assert.deepEqual(overdue("k"), []);
  pass(1);
  assert.deepEqual(overdue("k"), ["k:silent"]);
  pass(TAB_NOTICE_MS);
  assert.deepEqual(overdue("k"), [], "only once");
});

test("a tab that showed it, or is in front, keeps the Windows notification from going out", () => {
  for (const outcome of ["shown", "in-front"] as const) {
    const { calls, pass, overdue } = leftToTab();
    calls.hold(note("k"));
    pass(5000);
    calls.notice("k", outcome);
    assert.deepEqual(overdue("k"), []);
    pass(TAB_NOTICE_MS);
    assert.deepEqual(overdue("k"), [], outcome);
  }
});

test("a tab's answer that came before the server handed the call over still counts", () => {
  const { calls, pass, overdue } = leftToTab();
  calls.notice("k", "shown");
  pass(10_000);
  // The server's look may find the key gone from an older reading.
  assert.deepEqual(overdue(), []);
  calls.hold(note("k"));
  pass(TAB_NOTICE_MS);
  assert.deepEqual(overdue("k"), []);
});

test("a tab that could not show it does not wait for the time to be up", () => {
  const { calls, pass, overdue } = leftToTab();
  calls.hold(note("k"));
  pass(1000);
  calls.notice("k", "failed");
  assert.deepEqual(overdue("k"), ["k:failed"]);
  // Said before the hand-over: the same.
  calls.notice("j", "failed");
  calls.hold(note("j"));
  assert.deepEqual(overdue("j"), ["j:failed"]);
});

test("with two tabs, the one that could not does not undo the one that told the owner", () => {
  const { calls, overdue } = leftToTab();
  calls.hold(note("k"));
  calls.notice("k", "shown");
  calls.notice("k", "failed");
  assert.deepEqual(overdue("k"), []);
});

test("the last tab closing hands what was left to it to Windows at once (CO-106)", () => {
  const { tabs, calls, overdue } = leftToTab();
  tabs.look("b");
  calls.hold(note("k"));
  tabs.leave("a");
  assert.deepEqual(overdue("k"), [], "another tab is still open");
  tabs.leave("b");
  assert.deepEqual(overdue("k"), ["k:closed"]);
});

test("what the owner answered meanwhile is not called", () => {
  const { calls, pass, overdue } = leftToTab();
  calls.hold(note("k"));
  pass(TAB_NOTICE_MS);
  assert.deepEqual(overdue(), []);
  assert.deepEqual(overdue("k"), [], "forgotten");
});

test("a reminder is given longer, as a tab keeps its own plan, and an old answer does not cover it", () => {
  const { tabs, calls, pass, overdue } = leftToTab();
  calls.notice("k", "shown");
  pass(120_000);
  calls.hold(note("k", 2));
  pass(TAB_NOTICE_MS);
  tabs.look("a");
  assert.deepEqual(overdue("k"), [], "a tab a minute behind still has time");
  pass(TAB_REMINDER_NOTICE_MS - TAB_NOTICE_MS);
  assert.deepEqual(
    overdue("k"),
    ["k:silent"],
    "the first answer was for call 1",
  );
});

test("a reminder a tab told of, by its own count, is covered", () => {
  const { calls, pass, overdue } = leftToTab();
  calls.hold(note("k", 3));
  pass(100_000);
  calls.notice("k", "shown");
  assert.deepEqual(overdue("k"), []);
});

test("only what a tab may say is taken from it", () => {
  assert.deepEqual(tabNoticeFrom({ call: "k", outcome: "shown" }), {
    call: "k",
    outcome: "shown",
    reason: "",
  });
  assert.equal(
    tabNoticeFrom({
      call: "k",
      outcome: "failed",
      reason: `a\n${"x".repeat(500)}`,
    })?.reason.length,
    120,
  );
  for (const body of [
    null,
    "k",
    {},
    { call: "", outcome: "shown" },
    { call: "k", outcome: "sent" },
    { call: "x".repeat(201), outcome: "shown" },
    { call: 1, outcome: "shown" },
  ])
    assert.equal(tabNoticeFrom(body), null);
});

test("a tab that notifies counts as open past a minute of quiet, as Chrome wakes a background tab", () => {
  let now = 1_000_000;
  const tabs = new PcTabs(() => now);
  assert.equal(tabs.open(), false, "no tab yet: Windows calls the owner");
  tabs.look("a");
  now += 70_000;
  assert.equal(tabs.open(), true, "a background tab woken once a minute");
  now += PC_TAB_MS;
  assert.equal(tabs.open(), false, "a tab not heard from since is gone");
});

test("a closed tab stops counting at once; another still open keeps counting", () => {
  let now = 0;
  const tabs = new PcTabs(() => now);
  tabs.look("a");
  tabs.look("b");
  tabs.leave("a");
  assert.equal(tabs.open(), true);
  tabs.leave("b");
  assert.equal(tabs.open(), false);
  now += 1;
  tabs.look("");
  assert.equal(tabs.open(), true, "an older tab that gives no id still counts");
});
