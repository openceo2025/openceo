import assert from "node:assert/strict";
import test from "node:test";
import { OWNER_SPEAKER } from "./conversation.ts";
import type { PageView } from "./pages.ts";
import {
  requestList,
  type RequestEmployee,
  type RequestsView,
} from "./request-list.ts";
import type {
  QueuedMessage,
  Schedule,
  WaitNote,
  WorkNotice,
} from "./records.ts";
import type { TurnView } from "./types.ts";

/**
 * The request list (CO-093, ADR 0116) reads what the owner asked of whom
 * from the company's own records: the turn their words became, work granted
 * on that turn, turns carrying it on, notices and the wait notes employees
 * left. Nothing is typed in by hand.
 */

const employees: readonly RequestEmployee[] = [
  { id: "aoi", name: "アオイ", title: "秘書" },
  { id: "mitsuki", name: "ミツキ", title: "開発" },
];

function turn(
  part: Partial<TurnView> & Pick<TurnView, "id" | "employeeId">,
): TurnView {
  return {
    status: "completed",
    said: "お願いします",
    reply: "",
    error: "",
    startedAt: "2026-11-06T01:00:00.000Z",
    finishedAt: "2026-11-06T01:05:00.000Z",
    runId: null,
    ...part,
  };
}

function list(parts: {
  readonly turns?: readonly TurnView[];
  readonly queued?: readonly QueuedMessage[];
  readonly notices?: readonly WorkNotice[];
  readonly schedules?: readonly Schedule[];
  readonly waitNotes?: Readonly<Record<string, WaitNote>>;
  readonly pages?: readonly PageView[];
  readonly seen?: readonly string[];
  readonly limit?: number;
  readonly measured?: ReadonlyMap<string, number>;
}): RequestsView {
  const turns = new Map<string, TurnView[]>();
  for (const employee of employees) turns.set(employee.id, []);
  for (const one of parts.turns ?? []) turns.get(one.employeeId)?.push(one);
  return requestList({
    employees,
    turns,
    queued: parts.queued ?? [],
    notices: parts.notices ?? [],
    schedules: parts.schedules ?? [],
    waitNotes: parts.waitNotes ?? {},
    pages: parts.pages ?? [],
    seen: parts.seen ?? [],
    now: "2026-11-06T02:00:00.000Z",
    ...(parts.limit !== undefined ? { limit: parts.limit } : {}),
    ...(parts.measured ? { measured: parts.measured } : {}),
  });
}

test("the owner's own turn is one request, with the answer it got", () => {
  const view = list({
    turns: [
      turn({
        id: "o1",
        employeeId: "aoi",
        said: "来週の予定をまとめて",
        reply: "まとめました。",
        startedAt: "2026-11-06T01:00:00.000Z",
        finishedAt: "2026-11-06T01:05:00.000Z",
      }),
    ],
  });
  assert.equal(view.total, 1);
  const one = view.requests[0]!;
  assert.equal(one.id, "o1");
  assert.equal(one.employeeId, "aoi");
  assert.equal(one.employeeName, "アオイ");
  assert.equal(one.employeeTitle, "秘書");
  assert.equal(one.said, "来週の予定をまとめて");
  assert.equal(one.at, "2026-11-06T01:00:00.000Z");
  assert.equal(one.state, "done");
  assert.equal(one.waiting.kind, "none");
  assert.equal(one.reply, "まとめました。");
  assert.equal(one.replyTurnId, "o1");
  assert.equal(one.finishedAt, "2026-11-06T01:05:00.000Z");
  assert.equal(one.error, "");
  assert.equal(one.queued, false);
});

test("a request running now says who is working on it", () => {
  const view = list({
    turns: [
      turn({
        id: "o1",
        employeeId: "aoi",
        status: "running",
        reply: "",
        finishedAt: null,
      }),
    ],
  });
  const one = view.requests[0]!;
  assert.equal(one.state, "running");
  assert.deepEqual(one.waiting, { kind: "answer", who: ["アオイ"] });
  assert.equal(one.reply, "");
  assert.equal(one.finishedAt, null);
  assert.equal(one.unread, false);
});

test("work granted on the owner's turn is the same request, and a colleague who did it is shown", () => {
  const view = list({
    turns: [
      turn({ id: "o1", employeeId: "aoi", said: "ミツキにこの修正を頼んで" }),
      turn({
        id: "m1",
        employeeId: "mitsuki",
        from: "aoi",
        projectId: "p1",
        granted: {
          said: "ミツキにこの修正を頼んで",
          at: "2026-11-06T01:00:00.000Z",
          turnId: "o1",
        },
        said: "この修正を頼まれました",
        reply: "直しました。",
        startedAt: "2026-11-06T01:02:00.000Z",
        finishedAt: "2026-11-06T01:09:00.000Z",
      }),
    ],
  });
  // The work turn is not a second request: the owner said it once.
  assert.equal(view.total, 1);
  const one = view.requests[0]!;
  assert.equal(one.employeeId, "aoi");
  assert.equal(one.reply, "直しました。");
  assert.equal(one.replyTurnId, "m1");
  assert.deepEqual(one.helpers, [
    { id: "mitsuki", name: "ミツキ", state: "completed" },
  ]);
});

test("a turn carried on after the plan's limit is part of the same request", () => {
  const view = list({
    turns: [
      turn({
        id: "o1",
        employeeId: "aoi",
        status: "failed",
        error: "利用枠",
        finishedAt: null,
        reply: "",
      }),
      turn({
        id: "r1",
        employeeId: "aoi",
        resumeOf: "o1",
        resumes: 1,
        said: "続きをお願いします",
        reply: "続きをやりました。",
        startedAt: "2026-11-06T03:00:00.000Z",
        finishedAt: "2026-11-06T03:04:00.000Z",
      }),
    ],
  });
  assert.equal(view.total, 1);
  const one = view.requests[0]!;
  assert.equal(one.state, "done");
  assert.equal(one.reply, "続きをやりました。");
  assert.equal(one.replyTurnId, "r1");
});

test("a booked resume is what the request is waiting for", () => {
  const view = list({
    turns: [
      turn({
        id: "o1",
        employeeId: "aoi",
        status: "failed",
        error: "利用枠",
        finishedAt: null,
      }),
    ],
    schedules: [
      {
        id: "s1",
        employeeId: "aoi",
        at: "2026-11-06T05:00:00.000Z",
        text: "続き",
        by: "openceo",
        createdAt: "2026-11-06T01:10:00.000Z",
        resume: { turnId: "o1", tries: 1 },
      },
    ],
  });
  const one = view.requests[0]!;
  assert.equal(one.state, "waiting");
  assert.deepEqual(one.waiting, {
    kind: "resume",
    at: "2026-11-06T05:00:00.000Z",
  });
});

test("a paused resume is not waited for", () => {
  const view = list({
    turns: [
      turn({
        id: "o1",
        employeeId: "aoi",
        status: "failed",
        error: "利用枠",
        finishedAt: null,
      }),
    ],
    schedules: [
      {
        id: "s1",
        employeeId: "aoi",
        at: "2026-11-06T05:00:00.000Z",
        text: "続き",
        by: "openceo",
        createdAt: "2026-11-06T01:10:00.000Z",
        resume: { turnId: "o1", tries: 1 },
        pausedBy: "owner",
      },
    ],
  });
  const one = view.requests[0]!;
  assert.equal(one.waiting.kind, "none");
  assert.equal(one.state, "failed");
  assert.equal(one.error, "利用枠");
});

test("a notice still to be delivered means the result is being passed on", () => {
  const view = list({
    turns: [
      turn({ id: "o1", employeeId: "aoi", said: "ミツキに頼んで" }),
      turn({
        id: "m1",
        employeeId: "mitsuki",
        projectId: "p1",
        granted: {
          said: "ミツキに頼んで",
          at: "2026-11-06T01:00:00.000Z",
          turnId: "o1",
        },
        reply: "できました。",
        startedAt: "2026-11-06T01:02:00.000Z",
      }),
    ],
    notices: [
      {
        id: "n1",
        to: "aoi",
        turnId: "m1",
        tries: 0,
        notBefore: "2026-11-06T01:09:00.000Z",
      },
    ],
  });
  const one = view.requests[0]!;
  assert.equal(one.state, "waiting");
  assert.deepEqual(one.waiting, { kind: "result", who: ["アオイ"] });
});

test("what an employee said they wait for is shown, and a note after a colleague's question is not pinned on the request", () => {
  const note = (at: string): WaitNote => ({
    what: "社長のログイン待ちです",
    ownerAction: true,
    nextCheck: "2026-11-06T03:00:00.000Z",
    at,
  });
  const turns = [
    turn({ id: "o1", employeeId: "aoi", reply: "できました。" }),
    // A colleague asked something later; the note belongs to that, not to o1.
    turn({
      id: "q1",
      employeeId: "aoi",
      from: "mitsuki",
      said: "これを見てもらえますか",
      status: "running",
      reply: "",
      finishedAt: null,
      startedAt: "2026-11-06T01:30:00.000Z",
    }),
  ];
  const onRequest = list({
    turns: [turns[0]!],
    waitNotes: { aoi: note("2026-11-06T01:10:00.000Z") },
  });
  assert.equal(onRequest.requests[0]!.waiting.kind, "owner");
  const afterColleague = list({
    turns,
    waitNotes: { aoi: note("2026-11-06T01:40:00.000Z") },
  });
  assert.equal(afterColleague.requests.length, 1);
  assert.equal(afterColleague.requests[0]!.waiting.kind, "none");
});

test("words still kept for a busy employee are a request waiting for them to be free", () => {
  const view = list({
    queued: [
      {
        id: "q1",
        to: "mitsuki",
        from: OWNER_SPEAKER,
        text: "これもお願い",
        at: "2026-11-06T01:20:00.000Z",
      },
      // A colleague's words are not the owner's request.
      {
        id: "q2",
        to: "mitsuki",
        from: "aoi",
        text: "手伝って",
        at: "2026-11-06T01:21:00.000Z",
      },
      // Words carrying on a stopped turn belong to that request.
      {
        id: "q3",
        to: "mitsuki",
        from: OWNER_SPEAKER,
        text: "続き",
        at: "2026-11-06T01:22:00.000Z",
        resume: { turnId: "o9", tries: 1 },
      },
    ],
  });
  assert.equal(view.total, 1);
  const one = view.requests[0]!;
  assert.equal(one.id, "queued:q1");
  assert.equal(one.queued, true);
  assert.equal(one.employeeName, "ミツキ");
  assert.equal(one.state, "waiting");
  assert.deepEqual(one.waiting, { kind: "free", who: "ミツキ" });
});

test("a failure says why, and the owner's stop is told apart from it", () => {
  const failed = list({
    turns: [
      turn({
        id: "o1",
        employeeId: "aoi",
        status: "failed",
        reply: "",
        error: "利用枠がありません",
        finishedAt: "2026-11-06T01:03:00.000Z",
      }),
    ],
  }).requests[0]!;
  assert.equal(failed.state, "failed");
  assert.equal(failed.error, "利用枠がありません");
  const stopped = list({
    turns: [
      turn({
        id: "o2",
        employeeId: "aoi",
        status: "failed",
        reply: "",
        error: "社長が止めました",
        stopped: true,
        finishedAt: "2026-11-06T01:03:00.000Z",
      }),
    ],
  }).requests[0]!;
  assert.equal(stopped.state, "stopped");
});

test("the report pages the work made are on the request", () => {
  const view = list({
    turns: [
      turn({ id: "o1", employeeId: "aoi" }),
      turn({
        id: "m1",
        employeeId: "mitsuki",
        projectId: "p1",
        granted: {
          said: "お願い",
          at: "2026-11-06T01:00:00.000Z",
          turnId: "o1",
        },
        reply: "まとめました。",
        finishedAt: "2026-11-06T01:09:00.000Z",
      }),
    ],
    pages: [
      {
        id: "page1",
        kind: "report",
        employeeId: "mitsuki",
        turnId: "m1",
        title: "報告",
        createdAt: "2026-11-06T01:09:30.000Z",
      },
    ],
  });
  const one = view.requests[0]!;
  assert.equal(one.pages.length, 1);
  assert.equal(one.pages[0]!.id, "page1");
  assert.equal(one.reply, "まとめました。");
});

test("the newest answer is unread until the office has shown it", () => {
  const turns = [
    turn({
      id: "o1",
      employeeId: "aoi",
      reply: "できました。",
      finishedAt: "2026-11-06T01:05:00.000Z",
    }),
  ];
  assert.equal(list({ turns }).requests[0]!.unread, true);
  assert.equal(list({ turns, seen: ["o1"] }).requests[0]!.unread, false);
});

test("what was not the owner asking is left out", () => {
  const view = list({
    turns: [
      turn({ id: "c1", employeeId: "aoi", from: "mitsuki", said: "教えて" }),
      turn({
        id: "s1",
        employeeId: "aoi",
        system: true,
        said: "OpenCEO: 報告してください",
      }),
      turn({
        id: "t1",
        employeeId: "aoi",
        retrospective: true,
        said: "振り返り",
      }),
      turn({
        id: "o1",
        employeeId: "aoi",
        said: "本当の依頼",
        startedAt: "2026-11-06T00:30:00.000Z",
      }),
    ],
  });
  assert.equal(view.total, 1);
  assert.equal(view.requests[0]!.id, "o1");
});

test("open requests stay in the list past the limit, and the newer ones come first", () => {
  const turns = [
    turn({
      id: "old",
      employeeId: "aoi",
      said: "古い依頼",
      startedAt: "2026-11-05T01:00:00.000Z",
    }),
    turn({
      id: "done",
      employeeId: "aoi",
      said: "終わった依頼",
      startedAt: "2026-11-06T01:00:00.000Z",
    }),
    turn({
      id: "now",
      employeeId: "aoi",
      said: "作業中の依頼",
      status: "running",
      reply: "",
      finishedAt: null,
      startedAt: "2026-11-05T02:00:00.000Z",
    }),
  ];
  const view = list({ turns, limit: 1 });
  assert.equal(view.total, 3);
  assert.equal(view.left, 1);
  assert.deepEqual(
    view.requests.map((one) => one.id),
    ["done", "now"],
  );
});

test("the owner saying it to everybody is marked", () => {
  const view = list({
    turns: [turn({ id: "o1", employeeId: "aoi", toAll: true })],
  });
  assert.equal(view.requests[0]!.toAll, true);
});

test("each request shows the tokens of every turn on it, and how many ended turns nobody measured (ADR 0165)", () => {
  const turns = [
    turn({ id: "o1", employeeId: "aoi", said: "ミツキにこの修正を頼んで" }),
    turn({
      id: "m1",
      employeeId: "mitsuki",
      from: "aoi",
      projectId: "p1",
      granted: { said: "x", at: "2026-11-06T01:00:00.000Z", turnId: "o1" },
      startedAt: "2026-11-06T01:02:00.000Z",
    }),
    turn({
      id: "m2",
      employeeId: "mitsuki",
      resumeOf: "m1",
      resumes: 1,
      startedAt: "2026-11-06T01:20:00.000Z",
    }),
    turn({
      id: "m3",
      employeeId: "mitsuki",
      resumeOf: "m1",
      resumes: 2,
      status: "running",
      finishedAt: null,
      startedAt: "2026-11-06T01:40:00.000Z",
    }),
  ];
  const view = list({
    turns,
    measured: new Map([
      ["o1", 120_000],
      ["m1", 2_400_000],
    ]),
  });
  // m2 ended without a measure; m3 is still running, not yet unmeasured.
  assert.deepEqual(view.requests[0]?.tokens, {
    measured: 2_520_000,
    unmeasured: 1,
  });
  // Without measures given, nothing is said about tokens.
  assert.equal(list({ turns }).requests[0]?.tokens, undefined);
});
