import assert from "node:assert/strict";
import test from "node:test";

import { attentionCalls } from "./attention.ts";
import { LOBBY_LINE_LIMIT, lobbyView, ownerCalls } from "./lobby.ts";
import type { Lobby } from "./rooms.ts";
import type {
  CompanyView,
  DecisionView,
  EmployeeView,
  RoomView,
  TurnView,
} from "./types.ts";

/** The lobby read from the company's view (CO-182, ADR 0179). */

const LOBBY: Lobby = { name: "ロビー", secretary: null, furniture: {} };

function turn(over: Partial<TurnView> = {}): TurnView {
  return {
    id: "t1",
    employeeId: "e1",
    status: "completed",
    said: "やって",
    reply: "できました",
    error: "",
    startedAt: "2026-12-19T00:00:00.000Z",
    finishedAt: "2026-12-19T00:01:00.000Z",
    runId: "run-1",
    ...over,
  };
}

function person(id: string, over: Partial<EmployeeView> = {}): EmployeeView {
  return {
    id,
    name: id,
    look: "look-a",
    agency: "anthropic-plan",
    agencyLabel: "Anthropic",
    tool: "claude-code",
    toolLabel: "Claude Code",
    model: "",
    effort: "",
    hiredAt: "2026-12-01T00:00:00.000Z",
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
    lastTurnSeen: true,
    ...over,
  };
}

function view(
  employees: EmployeeView[],
  over: Partial<CompanyView> = {},
): CompanyView {
  return {
    name: "会社",
    employees,
    bridge: { state: "reachable", detail: "", mode: "live" },
    generatedAt: "2026-12-19T00:00:00.000Z",
    ...over,
  };
}

const ROOMS: RoomView[] = [
  { id: "main", name: "オフィス", secretary: "sora", extra: 0, layout: {} },
  { id: "atelier", name: "工房", secretary: "rei", extra: 0, layout: {} },
  { id: "empty", name: "空き部屋", extra: 0, layout: {} },
];

const decision = (employeeId: string): DecisionView => ({
  id: `d-${employeeId}`,
  employeeId,
  name: employeeId,
  question: "どちらにしますか？",
  options: ["はい", "いいえ"],
  defaultOption: 1,
  deadline: "2026-12-20T00:00:00.000Z",
});

test("each room is a window: who is there, who works or sleeps, what waits, what was last said", () => {
  const lobby = lobbyView(
    view(
      [
        person("sora", { room: "main", state: "thinking" }),
        person("mina", {
          room: "main",
          lastTurnSeen: false,
          lastTurn: turn({
            id: "t-mina",
            reply: "**表**を直しました。\n- 詳細",
          }),
        }),
        person("rei", {
          room: "atelier",
          state: "using_tool",
          lastTurn: turn({
            id: "t-rei",
            reply: "```state\n```\n# 木を切りました",
            finishedAt: "2026-12-19T00:05:00.000Z",
          }),
        }),
        person("kai", { room: "atelier", resting: { until: "" } }),
      ],
      { rooms: ROOMS, decisions: [decision("rei")] },
    ),
    LOBBY,
  );
  assert.deepEqual(lobby, {
    name: "ロビー",
    furniture: {},
    rooms: [
      {
        id: "main",
        name: "オフィス",
        secretary: "sora",
        people: 2,
        working: 1,
        sleeping: 0,
        waiting: 1,
        decisions: 0,
        latest: {
          employeeId: "mina",
          name: "mina",
          at: "2026-12-19T00:01:00.000Z",
          line: "表を直しました。",
        },
      },
      {
        id: "atelier",
        name: "工房",
        secretary: "rei",
        people: 2,
        working: 1,
        sleeping: 1,
        waiting: 0,
        decisions: 1,
        latest: {
          employeeId: "rei",
          name: "rei",
          at: "2026-12-19T00:05:00.000Z",
          line: "木を切りました",
        },
      },
      {
        id: "empty",
        name: "空き部屋",
        people: 0,
        working: 0,
        sleeping: 0,
        waiting: 0,
        decisions: 0,
      },
    ],
  });
});

test("a company of one room is one window with everybody in it", () => {
  const lobby = lobbyView(
    view([person("sora"), person("mina")], { secretary: "sora" }),
    LOBBY,
  );
  assert.deepEqual(
    lobby.rooms.map(({ id, name, secretary, people }) => ({
      id,
      name,
      secretary,
      people,
    })),
    [{ id: "main", name: "オフィス", secretary: "sora", people: 2 }],
  );
});

test("the counter is empty until somebody of the company stands at it", () => {
  const company = view([person("sora")]);
  assert.equal(lobbyView(company, LOBBY).secretary, undefined);
  assert.equal(
    lobbyView(company, { ...LOBBY, secretary: "gone" }).secretary,
    undefined,
  );
  assert.equal(
    lobbyView(company, { ...LOBBY, secretary: "sora" }).secretary,
    "sora",
  );
});

test("a window's line is the newest finished answer, short, and never OpenCEO's own errand", () => {
  const long = "あ".repeat(LOBBY_LINE_LIMIT + 1);
  const line = (people: EmployeeView[]) =>
    lobbyView(view(people), LOBBY).rooms[0]?.latest?.line;
  assert.equal(
    line([person("a", { lastTurn: turn({ reply: long }) })]),
    `${"あ".repeat(LOBBY_LINE_LIMIT)}…`,
  );
  // A colleague's talk after it does not hide the newer of the two.
  assert.equal(
    line([
      person("a", {
        lastTurn: turn({ status: "running", reply: "途中" }),
        ownerTurn: turn({ reply: "社長への返事" }),
      }),
    ]),
    "社長への返事",
  );
  assert.equal(
    line([person("a", { lastTurn: turn({ sorting: true }) })]),
    undefined,
  );
  assert.equal(
    line([person("a", { lastTurn: turn({ status: "failed" }) })]),
    undefined,
  );
});

test("what waits in every room is one list, the newest first, as many as the windows count (CO-186)", () => {
  const company = view(
    [
      person("sora", {
        room: "main",
        pending: [
          {
            kind: "waiting",
            what: "再起動を  押してもらう",
            nextCheck: "",
            ownerAction: true,
            at: "2026-12-19T02:00:00.000Z",
          },
        ],
      }),
      person("mina", {
        room: "main",
        lastTurnSeen: false,
        lastTurn: turn({ id: "t-mina", said: "表を直して" }),
      }),
      person("rei", { room: "atelier" }),
      // Somebody still marked with a room that is gone is in the first one.
      person("kai", {
        room: "gone",
        lastTurnSeen: false,
        lastTurn: turn({
          id: "t-kai",
          reply: "押してよいですか？",
          computerUse: true,
        }),
      }),
    ],
    {
      rooms: ROOMS,
      decisions: [
        { ...decision("rei"), since: "2026-12-19T01:00:00.000Z" },
        { ...decision("sora"), since: "2026-12-19T03:00:00.000Z" },
      ],
      accountHolds: [
        {
          account: "x/example",
          reason: "人間確認",
          since: "2026-12-19T02:30:00.000Z",
          name: "rei",
        } as unknown as NonNullable<CompanyView["accountHolds"]>[number],
      ],
      digest: {
        id: "d1",
        title: "朝の報告",
        at: "2026-12-19T04:00:00.000Z",
        counts: [1, 0, 0],
      } as unknown as NonNullable<CompanyView["digest"]>,
    },
  );
  const list = ownerCalls(company, attentionCalls(company));
  assert.deepEqual(
    list.map(({ kind, name, room, what, at }) => [kind, name, room, what, at]),
    [
      // Whoever works the PC keeps the owner off it: first, however old.
      ["reply", "kai", "オフィス", "やって", "2026-12-19T00:01:00.000Z"],
      [
        "decision",
        "sora",
        "オフィス",
        "どちらにしますか？",
        "2026-12-19T03:00:00.000Z",
      ],
      ["hold", "x/example", "", "人間確認", "2026-12-19T02:30:00.000Z"],
      [
        "needed",
        "sora",
        "オフィス",
        "再起動を 押してもらう",
        "2026-12-19T02:00:00.000Z",
      ],
      [
        "decision",
        "rei",
        "工房",
        "どちらにしますか？",
        "2026-12-19T01:00:00.000Z",
      ],
      ["reply", "mina", "オフィス", "表を直して", "2026-12-19T00:01:00.000Z"],
    ],
  );
  const counted = lobbyView(company, LOBBY).rooms.reduce(
    (sum, one) => sum + one.waiting + one.decisions,
    0,
  );
  assert.equal(list.length, counted + 1, "the windows, and the held account");
});
