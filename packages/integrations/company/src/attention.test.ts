import assert from "node:assert/strict";
import test from "node:test";

import { answerInbox } from "./answer-inbox.ts";
import {
  attentionCalls,
  callPage,
  calledSoFar,
  callsDue,
  drivesThePc,
  nextCall,
  noteFor,
  reminderMinutes,
  type AttentionCall,
  type Called,
} from "./attention.ts";
import type { CompanyView, EmployeeView, TurnView } from "./types.ts";

/**
 * What waits for the owner, and which of it is urgent (ADR 0102).
 */

function turn(over: Partial<TurnView> = {}): TurnView {
  return {
    id: "t1",
    employeeId: "e1",
    status: "completed",
    said: "やって",
    reply: "できました",
    error: "",
    startedAt: "2026-10-29T00:00:00.000Z",
    finishedAt: "2026-10-29T00:01:00.000Z",
    runId: "run-1",
    ...over,
  };
}

function employee(over: Partial<EmployeeView> = {}): EmployeeView {
  return {
    id: "e1",
    name: "ナオ",
    look: "look-a",
    agency: "anthropic-plan",
    agencyLabel: "Anthropic",
    tool: "claude-code",
    toolLabel: "Claude Code",
    model: "",
    effort: "",
    hiredAt: "2026-10-01T00:00:00.000Z",
    state: "idle",
    approval: null,
    role: null,
    fallen: false,
    doing: null,
    recentSteps: [],
    reachable: true,
    reason: "",
    tokens: {
      runs: 0,
      inputTokens: null,
      outputTokens: null,
      totalTokens: null,
    },
    memoryCount: 0,
    lastTurn: null,
    ...over,
  } as EmployeeView;
}

function view(
  employees: EmployeeView[],
  over: Partial<CompanyView> = {},
): CompanyView {
  return {
    name: "会社",
    employees,
    bridge: { state: "reachable", detail: "", mode: "live" },
    generatedAt: "2026-10-29T00:00:00.000Z",
    ...over,
  };
}

/** A reply that stops for the owner, as employees are told to write it. */
const ASKING =
  "ログインで止まりました。\n\n```choices\nログインした\nやめる\n```";

const step = (payload: Record<string, unknown>) => ({ payload });

const approval = {
  requestId: "req-1",
  employeeId: "e1",
  turnId: "t1",
  category: "command",
  toolName: "Bash",
  command: "rm -rf secret-folder",
  cwd: "C:/work",
  changes: [],
  reason: "",
  requestedAt: "2026-10-29T00:00:00.000Z",
  expiresAt: "2026-10-29T01:00:00.000Z",
  fingerprint: "f",
};

test("an approval, a question, an unread reply and a lost sign-in each call the owner", () => {
  const calls = attentionCalls(
    view([
      employee({
        id: "a",
        name: "アオイ",
        approval: { ...approval, employeeId: "a" },
        lastTurn: turn({ id: "ta", status: "running" }),
      }),
      employee({
        id: "b",
        name: "コハル",
        lastTurn: turn({ id: "tb", status: "running" }),
        recentSteps: [step({ activity: "waiting_for_input" })],
      }),
      employee({ id: "c", name: "ツムギ", lastTurn: turn({ id: "tc" }) }),
      employee({ id: "d", name: "カイ", fallen: true }),
    ]),
  );
  assert.deepEqual(
    calls.map((one) => one.key),
    ["approval:a:req-1", "question:b:tb", "reply:c:tc", "fallen:d:signin"],
  );
  assert.ok(calls.every((one) => !one.urgent));
});

test("an employee out of credit calls once for the failure that says so, until it is read (ADR 0178)", () => {
  const failed = turn({
    id: "tf",
    status: "failed",
    reply: "",
    error: "派遣元の残高が切れています（DeepSeek・deepseek-flash）。",
    source: { origin: "schedule", scheduleId: "s1", occurrenceId: "o1" },
  });
  const out = employee({ id: "k", name: "コハル", outOfCredit: true });
  const calls = attentionCalls(view([{ ...out, lastTurn: failed }]));
  assert.deepEqual(
    calls.map((one) => one.key),
    ["credit:k:tf"],
    "one call, and no missed schedule for the same failure",
  );
  assert.match(noteFor(calls[0]!, 1).title, /残高が切れています/u);
  assert.match(noteFor(calls[0]!, 1).body, /入金するか/u);
  // Called once only.
  assert.deepEqual(reminderMinutes(calls[0]!), [0]);
  // Read: nothing calls any more.
  assert.deepEqual(
    attentionCalls(view([{ ...out, lastTurn: failed, lastTurnSeen: true }])),
    [],
  );
});

test("nothing calls for a read reply, a colleague's, a running turn, or somebody on leave", () => {
  assert.deepEqual(
    attentionCalls(
      view([
        employee({ id: "a", lastTurn: turn(), lastTurnSeen: true }),
        employee({ id: "b", lastTurn: turn({ from: "x" }) }),
        employee({ id: "c", lastTurn: turn({ status: "running" }) }),
        employee({ id: "d", onLeave: true, lastTurn: turn(), fallen: true }),
      ]),
    ),
    [],
  );
});

test("somebody working the PC itself is urgent, and called first", () => {
  const calls = attentionCalls(
    view(
      [
        employee({ id: "plain", lastTurn: turn({ id: "t0" }) }),
        // Holding a one-at-a-time foundation such as R10.
        employee({
          id: "r10",
          approval: { ...approval, employeeId: "r10" },
          lastTurn: turn({ status: "running" }),
        }),
        // A turn that drove the desktop or Chrome, now ended with a question.
        employee({
          id: "chrome",
          lastTurn: turn({ computerUse: true, reply: ASKING }),
        }),
        // A run whose steps drive Chrome.
        employee({
          id: "steps",
          lastTurn: turn({ status: "running" }),
          recentSteps: [
            step({ activity: "using_tool", server: "claude-in-chrome" }),
            step({ activity: "waiting_for_input" }),
          ],
        }),
      ],
      { foundations: [{ projectId: "p", holder: "r10", waiting: ["x"] }] },
    ),
  );
  assert.deepEqual(
    calls.map((one) => `${one.employeeId}:${String(one.urgent)}`),
    ["r10:true", "chrome:true", "steps:true", "plain:false"],
  );
});

test("finished PC work is not urgent: not its report, nor a wait for impressions (CO-128)", () => {
  // Sora, 2026-12-03: posted the game, gave R10 back, and waits to hear how
  // it plays. The red mark stayed for a day.
  const wait = {
    kind: "waiting" as const,
    what: "テストプレイの感想（社長）",
    ownerAction: true,
    nextCheck: "",
    at: "2026-10-29T00:00:50.000Z",
  };
  const done = turn({ computerUse: true });
  const urgentOf = (over: Partial<EmployeeView>) =>
    attentionCalls(view([employee({ pending: [wait], ...over })])).map(
      (one) => `${one.kind}:${String(one.urgent)}`,
    );
  assert.deepEqual(urgentOf({ lastTurn: done }), [
    "reply:false",
    "needed:false",
  ]);
  assert.deepEqual(urgentOf({ lastTurn: done, lastTurnSeen: true }), [
    "needed:false",
  ]);
  // Stopped midway with the owner's choices: still urgent, read or not.
  const stopped = turn({ computerUse: true, reply: ASKING });
  assert.deepEqual(urgentOf({ lastTurn: stopped, lastTurnSeen: true }), [
    "needed:true",
  ]);
  // Said in the run that works the PC now: urgent. Said before it: not.
  const running = turn({ status: "running", computerUse: true });
  assert.deepEqual(urgentOf({ lastTurn: running }), ["needed:true"]);
  assert.deepEqual(
    urgentOf({
      lastTurn: { ...running, startedAt: "2026-10-29T01:00:00.000Z" },
    }),
    ["needed:false"],
  );
});

test("the desktop, Chrome and browser tools count as working the PC; reading does not", () => {
  for (const payload of [
    { tool: "mcp__computer-use__left_click", server: "computer-use" },
    { tool: "mcp__claude-in-chrome__navigate", server: "claude-in-chrome" },
    { tool: "browser_click", server: "playwright" },
  ]) {
    assert.equal(drivesThePc(step(payload)), true, payload.tool);
  }
  for (const payload of [
    { tool: "Read" },
    { tool: "WebFetch" },
    { tool: "mcp__openceo__list_projects", server: "openceo" },
  ]) {
    assert.equal(drivesThePc(step(payload)), false, payload.tool);
  }
});

test("urgent calls are repeated until answered; others once or a few times", () => {
  const call = (kind: "approval" | "reply", urgent: boolean) => ({
    key: "k",
    kind,
    employeeId: "e1",
    name: "ナオ",
    urgent,
    project: "",
    about: "",
  });
  assert.deepEqual(reminderMinutes(call("reply", true)), [0, 2, 5, 10, 20, 40]);
  assert.deepEqual(reminderMinutes(call("approval", false)), [0, 10, 30]);
  assert.deepEqual(reminderMinutes(call("reply", false)), [0]);
});

/** A decision that reached the owner at a time on the clock in Tokyo. */
function decisionCall(since: string): AttentionCall {
  return attentionCalls(
    view([employee()], {
      timeZone: "Asia/Tokyo",
      decisions: [
        {
          id: "d-1",
          employeeId: "e1",
          name: "ナオ",
          question: "記事を公開してよいですか？",
          options: ["はい", "いいえ"],
          defaultOption: 1,
          deadline: "2026-12-18T00:00:00.000Z",
          since: new Date(`${since}+09:00`).toISOString(),
          waits: true,
          project: "秘密の企画",
        },
      ],
    }),
  ).find((one) => one.kind === "decision")!;
}
const tokyo = (clock: string): number => Date.parse(`${clock}+09:00`);

/** The times a decision rings, looked at every minute. */
function ringsOf(since: string, until: string): string[] {
  const call = decisionCall(since);
  const rings: string[] = [];
  let known: Called | undefined;
  for (let now = tokyo(since); now <= tokyo(until); now += 60_000) {
    const next = nextCall(call, known, now, false);
    known = next.called;
    if (next.count > 0)
      rings.push(
        new Date(now + 9 * 3600_000).toISOString().slice(8, 16) +
          `#${String(next.count)}`,
      );
  }
  return rings;
}

test("a decision calls at 0, 10 and 30 minutes, then every two hours, and never from 23:00 to 7:00 (ADR 0175)", () => {
  assert.deepEqual(ringsOf("2026-12-17T17:00", "2026-12-18T10:00"), [
    "17T17:00#1",
    "17T17:10#2",
    "17T17:30#3",
    "17T19:30#4",
    "17T21:30#5",
    "18T07:00#6",
    "18T09:00#7",
  ]);
  // Asked at night: it rings once in the morning, not three times.
  assert.deepEqual(ringsOf("2026-12-17T02:00", "2026-12-17T11:30"), [
    "17T07:00#1",
    "17T09:00#2",
    "17T11:00#3",
  ]);
  // The first reminders cross into the night.
  assert.deepEqual(ringsOf("2026-12-17T22:45", "2026-12-18T09:30"), [
    "17T22:45#1",
    "17T22:55#2",
    "18T07:00#3",
    "18T09:00#4",
  ]);
});

test("a restart finds a decision's place again, and what piled up while nobody looked rings once (ADR 0175)", () => {
  const call = decisionCall("2026-12-17T08:00");
  // Started after three days: nothing at once, and the next one only.
  const now = tokyo("2026-12-20T12:00");
  const opened = nextCall(call, undefined, now, true);
  assert.equal(opened.count, 0);
  assert.equal(opened.called.sent, callsDue(call, opened.called.first, now));
  let rings = 0;
  let known = opened.called;
  for (let minute = 1; minute <= 120; minute += 1) {
    const next = nextCall(call, known, now + minute * 60_000, false);
    known = next.called;
    if (next.count > 0) rings += 1;
  }
  assert.equal(rings, 1);
  // The PC slept from 9:00 to 18:00: one call, then the plan goes on.
  const before = calledSoFar(call, tokyo("2026-12-17T09:00"));
  assert.equal(before.sent, 3);
  const woke = nextCall(call, before, tokyo("2026-12-17T18:00"), false);
  assert.equal(woke.count, 7);
  assert.equal(
    nextCall(call, woke.called, tokyo("2026-12-17T18:01"), false).count,
    0,
  );
  // Woken in the night with calls due: not before 7:00.
  const night = nextCall(call, before, tokyo("2026-12-18T02:00"), false);
  assert.equal(night.count, 0);
  assert.equal(night.called.sent, 3);
  assert.ok(
    nextCall(call, night.called, tokyo("2026-12-18T07:00"), false).count > 3,
  );
  // Only decisions keep quiet: somebody stopped for an approval still calls.
  const approval: AttentionCall = { ...call, key: "a", kind: "approval" };
  assert.equal(
    nextCall(approval, undefined, tokyo("2026-12-18T02:00"), false).count,
    1,
  );
});

test("a decision's call opens its page and says nothing of the question or the project (ADR 0175)", () => {
  const call = decisionCall("2026-12-17T08:00");
  assert.equal(callPage(call.key), "/report/d-1/");
  assert.equal(callPage("approval:e1:req-1"), "");
  assert.equal(callPage("decision:e1:../../x"), "");
  const note = noteFor(call, 2);
  assert.equal(note.title, "ナオが決めてほしいことがあります（2回目）");
  assert.doesNotMatch(
    `${note.title}${note.body}${note.detail}`,
    /記事|公開|秘密の企画|はい|[\\/]/u,
  );
});

test("what a call says names who and what, never the work itself", () => {
  const calls = attentionCalls(
    view([
      employee({
        approval,
        lastTurn: turn({ status: "running", computerUse: true }),
      }),
    ]),
  );
  const note = noteFor(calls[0]!, 3);
  assert.equal(
    note.title,
    "【社長の返事待ち・PC作業】ナオが許可を待っています（3回目）",
  );
  assert.equal(note.urgent, true);
  // Waiting on the owner, not stopped (ADR 0110).
  assert.doesNotMatch(`${note.title}${note.body}`, /停止|止まって/u);
  assert.doesNotMatch(`${note.title}${note.body}`, /rm -rf|secret|C:/u);
  // Who and which (CO-076): the name and "a conversation", here.
  assert.match(note.body, /^ナオ・会話。/u);
  assert.equal(note.detail, "依頼:「やって」");
  assert.equal(note.employeeId, "e1");
});

test("a call says which project's work and the owner's words, and a reply says 返信あり (CO-076)", () => {
  const calls = attentionCalls(
    view(
      [
        employee({
          lastTurn: turn({
            id: "t9",
            projectId: "p1",
            said: "マンホールの記事を note に出して。写真はなしで、今日中に。急ぎではない。",
          }),
        }),
      ],
      { projects: [{ id: "p1", name: "r10" } as never] },
    ),
  );
  assert.equal(calls[0]?.project, "r10");
  const note = noteFor(calls[0]!, 1);
  assert.equal(note.title, "【返信あり】ナオから返事があります");
  assert.match(note.body, /^ナオ・「r10」の仕事。/u);
  assert.match(note.detail, /^依頼:「マンホールの記事を note に出して。/u);
  assert.ok(note.detail.length <= 48);
  // What may leave this PC names no words of the owner's.
  assert.doesNotMatch(note.body, /マンホール/u);
});

test("CO-092 attention retains each answer but calls an unchanged schedule group once", () => {
  const a = turn({ id: "a" }),
    b = turn({ id: "b" }),
    s1 = turn({ id: "s1" }),
    s2 = turn({ id: "s2" });
  const entry = (t: TurnView, seen = false) => ({ turn: t, seen, pages: [] });
  const questions = [
    {
      id: "q",
      title: "修復方法",
      source: { origin: "owner" as const },
      answers: [entry(a), entry(b)],
    },
  ];
  const digests = [
    {
      id: "s1",
      source: { origin: "schedule" as const, scheduleId: "hourly" },
      result: null,
      count: 2,
      lastAt: s2.finishedAt!,
      entries: [entry(s1), entry(s2)],
      notification: entry(s1),
    },
  ];
  const calls = attentionCalls(
    view([employee({ lastTurn: s2, questions, scheduleDigests: digests })]),
  );
  assert.deepEqual(
    calls.filter((c) => c.kind === "reply").map((c) => c.turnId),
    ["a", "b", "s1"],
  );
  const read = attentionCalls(
    view([
      employee({
        lastTurn: s2,
        questions,
        scheduleDigests: [{ ...digests[0]!, notification: entry(s1, true) }],
      }),
    ]),
  );
  assert.deepEqual(
    read.filter((c) => c.kind === "reply").map((c) => c.turnId),
    ["a", "b"],
  );
  const newPage = entry(turn({ id: "s3" }));
  const changed = attentionCalls(
    view([
      employee({
        questions,
        scheduleDigests: [
          ...digests,
          {
            ...digests[0]!,
            id: "s3",
            notification: newPage,
            entries: [newPage],
          },
        ],
      }),
    ]),
  );
  assert.ok(changed.some((c) => c.turnId === "s3"));
});

// --------------------------------------------- CO-120: a run that never began

/** A scheduled occurrence's digest, newest first in the employee's list. */
function scheduled(t: TurnView, scheduleId = "evening", seen = false) {
  const entry = { turn: t, seen, pages: [] };
  return {
    id: t.id,
    source: { origin: "schedule" as const, scheduleId },
    result: null,
    count: 1,
    lastAt: t.finishedAt ?? t.startedAt,
    entries: [entry],
    notification: entry,
  };
}

/** Riku's 19:00 run of 2026-11-15: 0.6 s, spawn ENAMETOOLONG. */
const cannotStart = (id: string, day = "15") =>
  turn({
    id,
    status: "failed",
    reply: "",
    error: "うまく答えられませんでした（spawn ENAMETOOLONG）",
    startedAt: `2026-11-${day}T10:00:37.432Z`,
    finishedAt: `2026-11-${day}T10:00:38.020Z`,
    runId: `run-${id}`,
    projectId: "p1",
    said: "（予約していたこと）（毎日 19:00）【にっち note・夜の割安枠】",
  });

test("a scheduled run that could not start calls the owner, with why on the PC only (CO-120)", () => {
  const calls = attentionCalls(
    view(
      [
        employee({
          name: "リク",
          questions: [],
          scheduleDigests: [scheduled(cannotStart("f9f0"))],
        }),
      ],
      { projects: [{ id: "p1", name: "nicchi" } as never] },
    ),
  );
  assert.deepEqual(
    calls.map((one) => one.key),
    ["missed:e1:evening:f9f0"],
  );
  const note = noteFor(calls[0]!, 1);
  assert.equal(note.title, "リクの予定が始まれませんでした");
  assert.match(note.body, /^リク・「nicchi」の仕事。予定の時刻に起動できず/u);
  // The cause and the owner's words stay on this PC (INV-017).
  assert.doesNotMatch(note.body, /ENAMETOOLONG|にっち/u);
  assert.match(
    note.detail,
    /理由: うまく答えられませんでした（spawn ENAMETOOLONG）/u,
  );
  assert.deepEqual(reminderMinutes(calls[0]!), [0]);
});

test("the stored failed turn reaches the call through the answer inbox (CO-120)", () => {
  const stored = {
    ...cannotStart("f9f0a18c"),
    source: {
      origin: "schedule" as const,
      scheduleId: "d77148a2",
      occurrenceId: "1a560639",
      scheduledAt: "2026-11-15T10:00:00Z",
    },
  };
  const inbox = answerInbox([stored], [], []);
  const calls = attentionCalls(
    view([
      employee({
        questions: inbox.questions,
        scheduleDigests: inbox.schedules,
        lastTurn: stored,
      }),
    ]),
  );
  assert.deepEqual(
    calls.map((one) => one.key),
    ["missed:e1:d77148a2:f9f0a18c"],
  );
});

test("the same cause failing again is the same call; a new cause, or a start after it, is not (CO-120)", () => {
  const calls = (digests: ReturnType<typeof scheduled>[]) =>
    attentionCalls(
      view([employee({ questions: [], scheduleDigests: digests })]),
    )
      .filter((one) => one.kind === "missed")
      .map((one) => one.key);
  const first = calls([scheduled(cannotStart("d1", "14"))]);
  // The next day it fails the same way: the key stays, so it is not called again.
  const again = calls([
    scheduled(cannotStart("d2", "15")),
    scheduled(cannotStart("d1", "14")),
  ]);
  assert.deepEqual(first, ["missed:e1:evening:d1"]);
  assert.deepEqual(again, first);
  // A different cause is news.
  const other = calls([
    scheduled({
      ...cannotStart("d3", "16"),
      error: "Claude Code exited with 1",
    }),
    scheduled(cannotStart("d2", "15")),
  ]);
  assert.deepEqual(other, ["missed:e1:evening:d3"]);
  // It started, and failed later or answered: not a missed start.
  for (const later of [
    turn({ id: "ok", said: "（予約していたこと）" }),
    { ...cannotStart("long"), finishedAt: "2026-11-15T10:30:00.000Z" },
    { ...cannotStart("said"), reply: "途中まで" },
    { ...cannotStart("stopped"), stopped: true },
  ])
    assert.deepEqual(
      calls([scheduled(later), scheduled(cannotStart("d2"))]),
      [],
    );
});

test("a missed start is not called once read, or while they sleep off a plan's limit (CO-120)", () => {
  assert.deepEqual(
    attentionCalls(
      view([
        employee({
          questions: [],
          scheduleDigests: [scheduled(cannotStart("r"), "evening", true)],
        }),
        employee({
          id: "e2",
          questions: [],
          resting: { until: "2026-11-15T15:00:00.000Z" },
          scheduleDigests: [scheduled(cannotStart("s"))],
        }),
      ]),
    ),
    [],
  );
  // Failed before a run existed at all: also a missed start.
  assert.equal(
    attentionCalls(
      view([
        employee({
          questions: [],
          scheduleDigests: [
            scheduled({
              ...cannotStart("n"),
              runId: null,
              finishedAt: "2026-11-15T11:00:00.000Z",
            }),
          ],
        }),
      ]),
    )[0]?.kind,
    "missed",
  );
});

test("an unread morning or evening report calls once, with numbers and no names or words (ADR 0153)", () => {
  const calls = attentionCalls(
    view([employee()], {
      digest: {
        id: "20261206T230000000Z",
        at: "2026-12-06T23:00:20.000Z",
        title: "朝の報告（12/07 08:00）",
        lines: [
          "進んだこと: 依頼1件（ナオ「記事を書いて」）",
          "止まっていること: なし",
          "社長に要ること: 判断1件（ナオ「X の投稿を再開しますか？」）",
        ],
        counts: [1, 0, 1],
      },
    }),
  );
  assert.deepEqual(
    calls.map((one) => one.key),
    ["digest:openceo:20261206T230000000Z"],
  );
  const [call] = calls;
  assert.ok(call);
  assert.equal(call.urgent, false);
  assert.deepEqual(reminderMinutes(call), [0]);
  const note = noteFor(call, 1);
  assert.equal(note.title, "朝の報告（12/07 08:00）");
  assert.equal(
    note.body,
    "進んだこと 1件・止まっていること 0件・社長に要ること 1件。開くと、3行の報告が出ます。",
  );
  // What may leave this PC names nobody and quotes nothing (INV-017).
  assert.doesNotMatch(
    `${note.title}${note.body}${note.detail}`,
    /ナオ|記事|投稿/u,
  );
  // Read, it is not in the view and calls nobody.
  assert.deepEqual(attentionCalls(view([employee()])), []);
});

test("an account waiting for the owner's own check calls three times; what leaves this PC names no account (ADR 0154)", () => {
  const calls = attentionCalls(
    view([employee()], {
      accountHolds: [
        {
          account: "x/example",
          reason: "Xの人間確認の画面が出た",
          since: "2026-12-07T14:31:40.000Z",
          employeeId: "",
          name: "OpenCEO",
        },
      ],
    }),
  );
  assert.deepEqual(
    calls.map((one) => one.key),
    ["hold:openceo:x/example"],
  );
  const [call] = calls;
  assert.ok(call);
  assert.equal(call.kind, "hold");
  assert.equal(call.urgent, false);
  assert.equal(call.since, "2026-12-07T14:31:40.000Z");
  assert.deepEqual(reminderMinutes(call), [0, 10, 30]);
  const note = noteFor(call, 2);
  assert.equal(
    note.title,
    "あなたの確認を待っているアカウントがあります（2回目）",
  );
  assert.match(note.body, /止めを外してください/u);
  // The account and what showed stay on this PC (INV-017).
  assert.doesNotMatch(`${note.title}${note.body}`, /example|人間確認の画面/u);
  assert.equal(
    note.detail,
    "止めてあるアカウント: x/example（Xの人間確認の画面が出た）",
  );
  // Lifted, it calls nobody.
  assert.deepEqual(
    attentionCalls(view([employee()], { accountHolds: [] })),
    [],
  );
});
