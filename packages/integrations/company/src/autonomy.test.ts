import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_AUTONOMY,
  MAX_INTERVAL,
  changedAutonomy,
  inQuiet,
  intervalText,
  movedNothing,
  progressLine,
  readAutonomyRecord,
  saysDone,
  spentOn,
  waitMinutes,
  wakeCheck,
  wakeWords,
  withSpent,
  type Autonomy,
  type WakeFacts,
} from "./autonomy.ts";

/**
 * Waiting employees and autonomous employees (ADR 0153): who is woken, when,
 * with which words, and what their answer means.
 */

const TOKYO = "Asia/Tokyo";
/** 12:00 on the owner's clock. */
const noon = new Date("2026-12-07T03:00:00.000Z");
const on: Autonomy = { ...DEFAULT_AUTONOMY, on: true, everyMinutes: 60 };
const free: WakeFacts = {
  onLeave: false,
  resting: false,
  fallen: false,
  busy: false,
  day: "2026-12-07",
};

test("a new employee is a waiting employee: nobody is woken until the owner says so", () => {
  assert.equal(DEFAULT_AUTONOMY.on, false);
  assert.deepEqual(wakeCheck(undefined, undefined, free, noon, TOKYO), {
    wake: false,
    why: "waiting",
  });
  assert.deepEqual(wakeCheck(DEFAULT_AUTONOMY, undefined, free, noon, TOKYO), {
    wake: false,
    why: "waiting",
  });
});

test("the owner's change touches only what is given, and says why in words when it cannot be", () => {
  const changed = changedAutonomy(DEFAULT_AUTONOMY, {
    on: true,
    everyMinutes: 30,
  });
  assert.deepEqual(changed, {
    ok: true,
    value: { ...DEFAULT_AUTONOMY, on: true, everyMinutes: 30 },
  });
  const refused = (body: unknown) => {
    const result = changedAutonomy(DEFAULT_AUTONOMY, body);
    return result.ok ? "" : result.problem;
  };
  assert.match(refused({ everyMinutes: 5 }), /15 分から/u);
  assert.match(refused({ everyMinutes: 60.5 }), /15 分から/u);
  assert.match(refused({ everyMinutes: MAX_INTERVAL + 1 }), /1日/u);
  assert.match(refused({ dailyTokens: 100 }), /トークンまで/u);
  assert.match(refused({ dailyTokens: "たくさん" }), /トークンまで/u);
  assert.match(refused({ quiet: { from: "22:00", to: "25:00" } }), /静かな/u);
  assert.match(refused({ quiet: { from: "22:00", to: "22:00" } }), /静かな/u);
  assert.match(refused({ on: "yes" }), /true か false/u);
  assert.match(refused({ doneWhen: "あ".repeat(301) }), /300 字/u);
  // No quiet hours is a choice; a done condition is kept on one line.
  const open = changedAutonomy(on, {
    quiet: null,
    doneWhen: "  一覧のページが\n公開できる  ",
  });
  assert.deepEqual(open.ok && open.value, {
    ...on,
    quiet: null,
    doneWhen: "一覧のページが 公開できる",
  });
});

test("the quiet hours are read on the owner's clock, past midnight too", () => {
  const night = { from: "22:00", to: "07:00" };
  const at = (clock: string) => new Date(`2026-12-07T${clock}:00+09:00`);
  assert.equal(inQuiet(night, at("21:59"), TOKYO), false);
  assert.equal(inQuiet(night, at("22:00"), TOKYO), true);
  assert.equal(inQuiet(night, at("03:30"), TOKYO), true);
  assert.equal(inQuiet(night, at("07:00"), TOKYO), false);
  const lunch = { from: "12:00", to: "13:00" };
  assert.equal(inQuiet(lunch, at("12:30"), TOKYO), true);
  assert.equal(inQuiet(lunch, at("13:00"), TOKYO), false);
  assert.equal(inQuiet(null, at("03:30"), TOKYO), false);
});

test("a wake that moved nothing doubles the wait, four times at most and never past a day", () => {
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 9].map((idle) => waitMinutes(on, idle)),
    [60, 120, 240, 480, 960, 960, 960],
  );
  const slow = { ...on, everyMinutes: 480 };
  assert.deepEqual(
    [0, 1, 2, 3].map((idle) => waitMinutes(slow, idle)),
    [480, 960, 1440, 1440],
  );
  assert.equal(waitMinutes({ ...on, everyMinutes: 1440 }, 3), 1440);
});

test("who is not woken, and why, in the order the owner would ask", () => {
  const why = (
    facts: Partial<WakeFacts>,
    setting: Autonomy = on,
    state = {},
    now = noon,
  ) => {
    const check = wakeCheck(setting, state, { ...free, ...facts }, now, TOKYO);
    return check.wake ? "wake" : check.why;
  };
  assert.equal(why({}), "wake");
  assert.equal(why({ onLeave: true, resting: true, busy: true }), "leave");
  assert.equal(why({ resting: true, fallen: true, busy: true }), "resting");
  assert.equal(why({ fallen: true, busy: true }), "fallen");
  assert.equal(why({ busy: true }), "busy");
  const midnight = new Date("2026-12-07T15:30:00.000Z");
  assert.equal(why({}, on, {}, midnight), "quiet");
  assert.equal(why({}, { ...on, quiet: null }, {}, midnight), "wake");
  // The day's tokens: today's count, yesterday's does not.
  const spent = (day: string) => ({
    spent: { day, tokens: on.dailyTokens },
  });
  assert.equal(why({}, on, spent("2026-12-07")), "tokens");
  assert.equal(why({}, on, spent("2026-12-06")), "wake");
  // The interval, from the last wake; longer after wakes that moved nothing.
  const woken = (minutesAgo: number, idle = 0) => ({
    lastWakeAt: new Date(noon.getTime() - minutesAgo * 60_000).toISOString(),
    idle,
  });
  assert.equal(why({}, on, woken(59)), "interval");
  assert.equal(why({}, on, woken(60)), "wake");
  assert.equal(why({}, on, woken(119, 1)), "interval");
  assert.equal(why({}, on, woken(120, 1)), "wake");
});

test("a day's tokens add up on that day and start over on the next", () => {
  const first = withSpent(undefined, "2026-12-07", 1200);
  const second = withSpent({ ...first, idle: 2 }, "2026-12-07", 300);
  assert.equal(spentOn(second, "2026-12-07"), 1500);
  assert.equal(second.idle, 2);
  assert.equal(spentOn(second, "2026-12-08"), 0);
  assert.equal(spentOn(withSpent(second, "2026-12-08", 50), "2026-12-08"), 50);
  assert.equal(spentOn(withSpent(first, "2026-12-07", -5), "2026-12-07"), 1200);
});

test("the words that wake somebody are OpenCEO's, approve nothing, and say the role, the done condition and one step", () => {
  const words = wakeWords({
    name: "ソラ",
    role: { title: "記事担当", mission: "週に3本の記事を出す" },
    doneWhen: "下書きが3本そろう",
    wait: "社長の判断待ち",
    projects: ["記事", "サイト"],
  });
  const lines = words.split("\n");
  assert.match(lines[0] ?? "", /^（OpenCEO からの知らせ：自律の時間です/u);
  assert.match(lines[0] ?? "", /社長の言葉ではなく、何の承認でもありません/u);
  assert.match(words, /使命: 記事担当（週に3本の記事を出す）/u);
  assert.match(words, /完了の条件: 下書きが3本そろう/u);
  assert.match(words, /待っていること「社長の判断待ち」/u);
  assert.match(words, /担当プロジェクト: 記事、サイト/u);
  assert.match(words, /次の一歩を1つだけ/u);
  assert.match(words, /今までどおり社長の承認が要ります/u);
  assert.match(words, /ask_owner/u);
  // Nothing known: it says so, and that doing nothing is an answer.
  const bare = wakeWords({
    name: "ソラ",
    role: null,
    doneWhen: "",
    wait: "",
    projects: [],
  });
  assert.match(bare, /使命: まだ決まっていません/u);
  assert.match(bare, /完了の条件: 決まっていません/u);
  assert.match(bare, /手がかり: なし/u);
  assert.match(bare, /進めることなし/u);
});

test("the first line of a woken turn's reply is its report, and says whether anything moved", () => {
  assert.equal(
    progressLine("\n## **下書きを1本書きました**\n詳しくは…"),
    "下書きを1本書きました",
  );
  assert.equal(progressLine("- ・ テストを直した\n"), "テストを直した");
  assert.equal(progressLine("あ".repeat(100)).length, 80);
  assert.ok(progressLine("あ".repeat(100)).endsWith("…"));
  assert.equal(progressLine("   \n\n"), "");
  assert.equal(movedNothing(""), true);
  assert.equal(movedNothing("進めることなし"), true);
  assert.equal(movedNothing("進められることなし（判断待ち）"), true);
  assert.equal(movedNothing("下書きを進めました"), false);
  assert.equal(saysDone("完了：下書きが3本そろいました"), true);
  assert.equal(saysDone("下書きが完了しました"), false);
});

test("what was kept is read back without what cannot be read", () => {
  const kept = readAutonomyRecord({
    settings: { a: on, b: { on: "yes" }, c: null },
    state: { a: { idle: 1 }, b: "x" },
    progress: [
      {
        employeeId: "a",
        at: "2026-12-07T03:00:00.000Z",
        turnId: "t",
        line: "l",
      },
      { employeeId: "a" },
      null,
    ],
  });
  assert.deepEqual(Object.keys(kept.settings), ["a"]);
  assert.deepEqual(kept.state, { a: { idle: 1 } });
  assert.equal(kept.progress.length, 1);
  assert.deepEqual(readAutonomyRecord(null), {
    settings: {},
    state: {},
    progress: [],
  });
});

test("the interval as the office says it", () => {
  assert.deepEqual([30, 60, 120, 90, 1440].map(intervalText), [
    "30分",
    "1時間",
    "2時間",
    "90分",
    "1日",
  ]);
});
