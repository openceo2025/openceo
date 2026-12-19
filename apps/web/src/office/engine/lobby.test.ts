import assert from "node:assert/strict";
import { test } from "node:test";

import {
  LOBBY,
  LOBBY_FLOOR,
  MAX_ROOMS,
  type CompanyView,
  type EmployeeView,
  type LobbyRoomView,
  type LobbyView,
} from "@openceo/integration-company";

import {
  lobbyPlace,
  lobbyScene,
  lobbyTouch,
  paneSize,
  paneTop,
} from "./lobby-scene.ts";
import { mountOffice, type CompanyLink, type OfficeHandle } from "./office.ts";
import { stubDocument, stubElement, stubWindow } from "./stub-dom.ts";
import { TILE, VIEW_TILES } from "./world.ts";

/**
 * The lobby on the screen (CO-184, ADR 0179): a window for each room, which
 * leads into it, and a floor with the lobby's own furniture. The people are
 * made up.
 */

type Element = ReturnType<typeof stubElement>;

const windowOf = (
  id: string,
  name: string,
  over: Partial<LobbyRoomView> = {},
): LobbyRoomView => ({
  id,
  name,
  people: 2,
  working: 0,
  sleeping: 0,
  waiting: 0,
  decisions: 0,
  ...over,
});

const lobbyOf = (count: number): LobbyView => ({
  name: "ロビー",
  furniture: {},
  rooms: Array.from({ length: count }, (_one, n) =>
    windowOf(`room-${String(n)}`, `部屋${String(n)}`),
  ),
});

function employee(id: string, name: string, room: string): EmployeeView {
  return {
    id,
    name,
    room,
    look: "haru",
    agency: "anthropic-plan",
    agencyLabel: "Anthropic（月額プラン）",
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
  };
}

const VIEW: CompanyView = {
  name: "OpenCEO",
  employees: [
    employee("e1", "社員1", "main"),
    employee("e2", "社員2", "works"),
    employee("e3", "社員3", "main"),
  ],
  rooms: [
    { id: "main", name: "オフィス", secretary: "e1", extra: 0, layout: {} },
    { id: "works", name: "工房", secretary: "e2", extra: 1, layout: {} },
  ],
  lobby: {
    name: "ロビー",
    furniture: {},
    rooms: [
      windowOf("main", "オフィス", { working: 1 }),
      windowOf("works", "工房", { people: 1, decisions: 2, waiting: 1 }),
    ],
  },
  bridge: { state: "reachable", detail: "", mode: "live" },
  generatedAt: "2026-12-01T00:00:00.000Z",
  secretary: "e1",
  layout: {},
  teams: [
    {
      id: "t1",
      name: "事務",
      members: ["e1"],
      room: "main",
      colour: "#4e79a7",
      mark: "1",
    },
  ],
};

interface Mounted {
  readonly office: OfficeHandle;
  readonly chosen: (string | null)[];
  find(className: string): Element;
  all(className: string): Element[];
  show(view: CompanyView): void;
  press(label: string): Promise<void>;
  answers(): string[];
}

const never = () => Promise.reject(new Error("nothing is asked here"));

function mount(
  link: Partial<CompanyLink> = {},
  from: string | null = LOBBY,
  document: { createElement(tag: string): Element } = stubDocument(),
): Mounted {
  const container = stubElement();
  const chosen: (string | null)[] = [];
  let onView: ((view: CompanyView) => void) | null = null;
  const office = mountOffice({
    document,
    container,
    window: stubWindow(),
    company: {
      watch(view) {
        onView = view;
        return () => undefined;
      },
      hire: never,
      talk: never,
      memory: never,
      moveFurniture: never,
      roomChoice: { get: () => from, set: (room) => void chosen.push(room) },
      ...link,
    },
  });
  const all = (className: string) =>
    container
      .descendants()
      .filter((one) => one.className.split(" ").includes(className));
  const find = (className: string): Element => {
    const found = all(className)[0];
    assert.ok(found, `the office must build ${className}`);
    return found;
  };
  const answers = () => find("office__choices").children;
  return {
    office,
    chosen,
    find,
    all,
    show(view) {
      onView?.(view);
      office.frame(1000);
    },
    async press(label) {
      const button = answers().find((one) => one.textContent === label);
      assert.ok(button, `no answer ${label}`);
      button.click();
      await new Promise((done) => setTimeout(done, 0));
      office.frame(2000);
    },
    answers: () => answers().map((one) => one.textContent),
  };
}

test("every room has a window and a door, whatever their number (CO-184)", () => {
  for (let count = 2; count <= MAX_ROOMS; count += 1) {
    const scene = lobbyScene(lobbyOf(count));
    const { rows } = scene.map;
    assert.ok(
      rows.every((row) => row.length === VIEW_TILES),
      "as wide as the screen",
    );
    if (count <= 6) assert.equal(rows.length, VIEW_TILES, "on one screen");
    else assert.ok(rows.length > VIEW_TILES);
    const taken = new Set<string>();
    for (const one of scene.windows) {
      for (let y = one.y; y < one.y + one.height; y += 1) {
        for (let x = one.x; x < one.x + one.width; x += 1) {
          const key = `${String(x)},${String(y)}`;
          assert.ok(!taken.has(key), "no window is over another");
          assert.equal(rows[y]?.[x], "#", "in the wall");
          taken.add(key);
        }
      }
      assert.equal(rows[one.door.y]?.[one.door.x], "O");
      for (const [x, y] of [
        [one.x, one.y],
        [one.x + one.width - 1, one.y + one.height - 1],
        [one.door.x, one.door.y],
      ] as const) {
        const touched = lobbyTouch(scene, (x + 0.5) * TILE, (y + 0.5) * TILE);
        assert.ok(touched?.kind === "room");
        assert.equal(touched.room.id, one.room.id);
      }
    }
    assert.equal(scene.windows.length, count);
    assert.equal(
      rows.filter((row) => row.startsWith("#.") && row.endsWith(".#")).length,
      LOBBY_FLOOR.rows,
    );
  }
});

test("nobody stands in the lobby, and each window says what is in its room (CO-184)", () => {
  const app = mount();
  app.show(VIEW);
  const map = app.office.currentMap();
  assert.equal(map.id, "lobby");
  assert.deepEqual(map.people, []);
  assert.equal(app.find("office__rooms").textContent, "ロビー");
  const words = app
    .all("window")
    .filter((one) => !one.hidden)
    .map((one) => [one.textContent, one.className.includes("badge")]);
  assert.deepEqual(words, [
    ["オフィス\n2人・作業中1", false],
    ["工房\n1人・作業中0\n判断2・待ち1", true],
  ]);
  // Nobody's name, desk or team from the room left behind is shown.
  assert.deepEqual(
    app.all("feet").filter((one) => !one.hidden),
    [],
  );
  assert.equal(app.find("office__teams").hidden, true);
});

test("a window and its door lead into the room, and the way back is offered (CO-184)", async () => {
  const app = mount();
  app.show(VIEW);
  const [, works] = lobbyScene(VIEW.lobby!).windows;
  app.office.tap(works!.x + 3, works!.y + 5);
  assert.equal(app.office.currentMap().id, "office");
  assert.deepEqual(
    app.office.staff.map((one) => one.id),
    ["e2"],
  );
  assert.equal(app.find("office__rooms").textContent, "工房");
  app.office.frame(2000);
  assert.deepEqual(
    app.all("window").filter((one) => !one.hidden),
    [],
  );

  // By the room's own door, to the lobby.
  app.office.tap(9.5, 39.5);
  assert.deepEqual(app.answers(), [
    "「オフィス」へ行く",
    "「ロビー」へ行く",
    "候補を呼ぶ",
  ]);
  await app.press("「ロビー」へ行く");
  assert.equal(app.office.currentMap().id, "lobby");
  assert.equal(app.office.camera().y, 0);

  // By the door under the first window.
  const { door } = lobbyScene(VIEW.lobby!).windows[0]!;
  app.office.tap(door.x + 0.5, door.y + 0.5);
  assert.equal(app.find("office__rooms").textContent, "オフィス");
  assert.deepEqual(app.chosen, ["works", LOBBY, null]);
});

test("the lobby's door and its name over it list the rooms (CO-184)", async () => {
  const app = mount();
  app.show(VIEW);
  app.office.tap(9.5, 19.5);
  assert.deepEqual(app.answers(), ["「オフィス」へ行く", "「工房」へ行く"]);
  assert.doesNotMatch(app.find("office__line").textContent, /いまここ/u);
  app.find("office__rooms").click();
  await app.press("「工房」へ行く");
  assert.equal(app.office.currentMap().id, "office");
});

test("what waits for the owner is called in the lobby, and leads to its room (CO-184)", () => {
  const app = mount();
  const waiting = {
    ...VIEW,
    employees: VIEW.employees.map((one) =>
      one.id === "e3"
        ? ({
            ...one,
            approval: {
              requestId: "r1",
              command: "git status",
              reason: "",
              changes: [],
              toolName: "Bash",
              cwd: "",
            },
          } as unknown as EmployeeView)
        : one,
    ),
  };
  app.show(waiting);
  const alert = app.find("office__alerts").children[0];
  assert.ok(alert);
  alert.click();
  assert.equal(app.office.currentMap().id, "office");
  assert.match(app.find("office__speaker").textContent, /社員3/u);
});

test("what is one room's to set asks which room first (CO-184)", async () => {
  const asked: unknown[][] = [];
  const app = mount({
    setSecretary: (...args) => {
      asked.push(args);
      return Promise.resolve({});
    },
  });
  app.show(VIEW);
  const pick = (id: string) => {
    app.office.pressB();
    if (!app.office.menu.open) app.office.pressB();
    const rows = app.office.menuScreen()?.rows ?? [];
    app.office.menuPick(rows.findIndex((one) => one.into?.id === id));
  };
  for (const id of ["secretary", "hire", "roomSize"]) {
    pick(id);
    assert.deepEqual(
      app.answers(),
      // The lobby's own post is named here too (CO-188).
      [...(id === "secretary" ? ["総合窓口"] : []), "オフィス", "工房"],
      id,
    );
  }
  pick("secretary");
  await app.press("オフィス");
  assert.equal(app.office.currentMap().id, "office");
  await app.press("社員3");
  assert.deepEqual(asked, [["e3", "main"]]);
});

test("the counter is moved on the lobby's floor, and only there (CO-184)", async () => {
  const asked: unknown[][] = [];
  const app = mount({
    moveFurniture: (...args) => {
      asked.push(args);
      return Promise.resolve({});
    },
  });
  app.show(VIEW);
  const { floor } = lobbyScene(VIEW.lobby!);
  const tile = (x: number, y: number) =>
    app.office.currentMap().rows[floor.y + y]?.[floor.x + x];
  assert.equal(tile(7, 1), "K");
  app.office.tap(floor.x + 8.5, floor.y + 1.5);
  assert.match(app.find("office__line").textContent, /まだだれもいません/u);
  await app.press("動かす");
  // Over the wall, off its end, and in front of the door.
  for (const [x, y] of [
    [2, -1],
    [16, 1],
    [9, 4],
  ] as const) {
    app.office.tap(floor.x + x + 0.5, floor.y + y + 0.5);
    assert.deepEqual(asked, []);
    assert.equal(app.office.currentMap().id, "lobby", "still moving it");
  }
  app.office.tap(floor.x + 2.5, floor.y + 3.5);
  await new Promise((done) => setTimeout(done, 0));
  assert.deepEqual(asked, [["counter", 2, 3, LOBBY]]);
  assert.deepEqual([tile(7, 1), tile(2, 3), tile(4, 3)], [".", "K", "K"]);

  app.office.tap(floor.x + 2.5, floor.y + 3.5);
  await app.press("動かす");
  await app.press("元の場所に戻す");
  assert.deepEqual(asked.at(-1), ["counter", null, null, LOBBY]);
  assert.equal(tile(7, 1), "K");
});

test("furniture is counted from the floor, so another room moves none of it (CO-184)", () => {
  const moved = { counter: { x: 2, y: 3 } };
  for (const count of [2, 5, 12]) {
    const scene = lobbyScene({ ...lobbyOf(count), furniture: moved });
    const [counter] = scene.furniture;
    assert.deepEqual(
      [counter!.x - scene.floor.x, counter!.y - scene.floor.y, counter!.moved],
      [2, 3, true],
    );
    assert.equal(lobbyPlace(scene, counter!, 1, scene.floor.y - 1), null);
  }
  // A place it does not fit in, from a file written by hand.
  const [counter] = lobbyScene({
    ...lobbyOf(2),
    furniture: { counter: { x: 17, y: 3 } },
  }).furniture;
  assert.equal(counter!.moved, false);
});

test("a company down to one room has no lobby to stand in (CO-184)", () => {
  const app = mount();
  app.show(VIEW);
  const { rooms: _rooms, lobby: _lobby, ...one } = VIEW;
  void _rooms;
  void _lobby;
  app.show(one);
  assert.equal(app.office.currentMap().id, "office");
  assert.equal(app.find("office__rooms").hidden, true);
  assert.deepEqual(app.chosen, [null]);
  // Nor is it ever where a company of one room opens.
  const other = mount();
  other.show(one);
  assert.equal(other.office.currentMap().id, "office");
});

test("more windows than the screen holds are scrolled to (CO-184)", () => {
  const rooms = Array.from({ length: 9 }, (_one, n) => ({
    id: n === 0 ? "main" : `room-${String(n)}`,
    name: `部屋${String(n)}`,
    extra: 0,
    layout: {},
  }));
  const app = mount();
  const lobby: LobbyView = {
    name: "ロビー",
    furniture: {},
    rooms: rooms.map(({ id, name }) => windowOf(id, name)),
  };
  app.show({ ...VIEW, rooms, lobby });
  assert.equal(app.office.camera().y, 0);
  app.office.scrollBy(6 * TILE);
  assert.equal(app.office.camera().y, 6 * TILE);
  app.office.tap(lobbyScene(lobby).windows[8]!.x + 1, 15);
  assert.equal(app.find("office__rooms").textContent, "部屋8");
  assert.equal(app.office.camera().y, 0);
});

// ------------------------------------------- the rooms in their windows

const SHADOW = "rgba(0,0,0,0.35)";

/** Counts what is painted on each canvas, by the canvas it is on. */
function countingDocument(): {
  document: { createElement(tag: string): Element };
  painted: Map<Element, { sprites: number; times: number }>;
} {
  const painted = new Map<Element, { sprites: number; times: number }>();
  return {
    painted,
    document: {
      createElement(tag) {
        const element = stubElement(tag);
        if (tag !== "canvas") return element;
        const count = { sprites: 0, times: 0 };
        painted.set(element, count);
        const context = {
          fillStyle: "",
          fillRect(_x: number, _y: number, w: number, h: number) {
            if (w === VIEW_TILES * TILE && h === w) {
              count.times += 1;
              count.sprites = 0;
            }
            // The shadow under somebody, drawn without the artwork.
            if (this.fillStyle === SHADOW) count.sprites += 1;
          },
        };
        element.getContext = () => context as never;
        return element;
      },
    },
  };
}

test("each window shows its own room's people, painted less often than the room on the screen (CO-185)", () => {
  const { document, painted } = countingDocument();
  const app = mount({}, LOBBY, document);
  app.show(VIEW);
  const [screen] = app.all("office__screen");
  const panes = app.all("office__pane");
  assert.equal(panes.length, 2);
  const times = () => panes.map((one) => painted.get(one)!.times);
  const before = { panes: times(), screen: painted.get(screen!)!.times };
  // Two seconds at sixty frames a second.
  let now = 1000;
  let most = 0;
  for (let n = 0; n < 120; n += 1) {
    const was = times();
    now += 1000 / 60;
    app.office.frame(now);
    const is = times();
    most = Math.max(
      most,
      is.reduce((sum, one, at) => sum + one - was[at]!, 0),
    );
  }
  assert.equal(painted.get(screen!)!.times - before.screen, 120);
  assert.equal(most, 1, "no frame paints more than one of them");
  for (const [at, one] of times().entries()) {
    const extra = one - before.panes[at]!;
    assert.ok(extra >= 8 && extra <= 11, `${String(extra)} in two seconds`);
  }
  assert.deepEqual(
    panes.map((one) => painted.get(one)!.sprites),
    [2, 1],
    "the two of the office, and the one of the workshop",
  );
  assert.equal(painted.get(screen!)!.sprites, 0, "nobody is in the lobby");

  // What is drawn in a window is not where the owner is.
  assert.equal(app.office.currentMap().id, "lobby");
  assert.equal(app.find("office__rooms").textContent, "ロビー");
  assert.deepEqual(app.chosen, []);
});

test("the windows go with the lobby, and with their rooms (CO-185)", () => {
  const { document } = countingDocument();
  const app = mount({}, LOBBY, document);
  app.show(VIEW);
  const more = {
    ...VIEW,
    rooms: [
      ...VIEW.rooms!,
      { id: "study", name: "研究室", extra: 0, layout: {} },
    ],
    lobby: {
      ...VIEW.lobby!,
      rooms: [...VIEW.lobby!.rooms, windowOf("study", "研究室", { people: 0 })],
    },
  };
  app.show(more);
  const lefts = app.all("office__pane").map((one) => one.style.left);
  assert.equal(lefts.length, 3);
  assert.equal(new Set(lefts).size, 3, "each in its own place");
  app.show(VIEW);
  assert.equal(app.all("office__pane").length, 2);
  app.office.tap(3, 5);
  assert.equal(app.office.currentMap().id, "office");
  assert.deepEqual(app.all("office__pane"), []);
  app.office.frame(3000);
  assert.deepEqual(
    app.office.staff.map((one) => [one.id, one.x, one.y]),
    [
      ["e1", 8.5, 5.5],
      ["e3", 11.5, 5.5],
    ],
    "seated as if never looked at through a window",
  );
});

test("a window looks at whoever is at work, above its words (CO-185)", () => {
  for (const count of [2, 3, 4, 6, 12]) {
    for (const one of lobbyScene(lobbyOf(count)).windows) {
      const size = paneSize(one);
      assert.ok(size.pixels <= VIEW_TILES * TILE);
      assert.ok(size.clear > 6 * TILE, "more than a row of desks is clear");
      assert.ok(size.height <= one.height * TILE - 5);
      const quiet = [5.5, 8.5, 11.5].map((y) => ({ y, lively: false }));
      assert.equal(paneTop([], 20, size), 0);
      // Somebody at the end of a long room calls the window down to them.
      const top = paneTop([...quiet, { y: 35.5, lively: true }], 40, size);
      assert.ok(top < 34 * TILE && top + size.clear >= 36 * TILE);
    }
  }
});

// ------------------------------------------------------ the decision desk

const decisionOf = (n: number, employeeId: string, name: string) => ({
  id: `d${String(n)}`,
  employeeId,
  name,
  question: `問い${String(n)}`,
  options: ["はい", "いいえ"],
  defaultOption: 1,
  deadline: "2026-12-20T00:00:00.000Z",
  since: `2026-12-19T00:${String(n).padStart(2, "0")}:00.000Z`,
});

test("the decision desk lists what waits in every room, and opens it where it is answered (CO-186)", async () => {
  const asked: unknown[][] = [];
  const app = mount({
    moveFurniture: never,
    answerDecision: (...args: unknown[]) => {
      asked.push(args);
      return Promise.resolve({}) as never;
    },
  });
  const { floor } = lobbyScene(VIEW.lobby!);
  const desk = () => app.office.tap(floor.x + 2.5, floor.y + 1.5);
  const count = () =>
    app
      .all("office__label")
      .filter((one) => !one.hidden && one.textContent.startsWith("判断の机"))
      .map((one) => [one.textContent, one.className.includes("badge")]);

  app.show(VIEW);
  assert.deepEqual(count(), [["判断の机 0件", false]]);
  desk();
  assert.match(app.find("office__line").textContent, /ありません/u);
  assert.deepEqual(app.answers(), ["動かす"]);

  app.show({
    ...VIEW,
    decisions: [decisionOf(1, "e1", "社員1"), decisionOf(2, "e2", "社員2")],
  });
  assert.deepEqual(count(), [["判断の机 2件", true]]);
  desk();
  const rows = app.answers();
  assert.match(rows[0]!, /^［工房］判断・社員2「問い2」（/u);
  assert.match(rows[1]!, /^［オフィス］判断・社員1「問い1」（/u);
  assert.equal(rows.length, 3);
  await app.press(rows[0]!);
  // Its own card, with its own answers; the desk itself answered nothing.
  assert.equal(app.find("office__rooms").textContent, "工房");
  assert.match(app.find("office__line").textContent, /問い2/u);
  assert.ok(app.answers().some((one) => one.startsWith("はい")));
  assert.deepEqual(asked, []);
});

test("a long list on the desk is turned, and one answered meanwhile is not opened (CO-186)", async () => {
  const app = mount({ answerDecision: never as never });
  const { floor } = lobbyScene(VIEW.lobby!);
  const decisions = Array.from({ length: 10 }, (_one, n) =>
    decisionOf(n + 1, "e1", "社員1"),
  );
  app.show({ ...VIEW, decisions });
  app.office.tap(floor.x + 2.5, floor.y + 1.5);
  assert.equal(app.answers().length, 10, "eight, the rest, and moving it");
  await app.press("ほか 2件を見る");
  const last = app.answers()[1]!;
  assert.match(last, /問い1」/u);
  app.show({ ...VIEW, decisions: decisions.slice(1) });
  await app.press(last);
  assert.equal(app.office.currentMap().id, "lobby");
  assert.match(app.find("office__line").textContent, /9件/u);
});

// ----------------------------------------------- the plans every room shares

test("the usage board says what is left for everybody, and which room used it (CO-187)", async () => {
  const app = mount();
  const { floor } = lobbyScene(VIEW.lobby!);
  const board = () => app.office.tap(floor.x + 14.5, floor.y + 1.5);
  app.show(VIEW);
  board();
  assert.match(app.find("office__line").textContent, /まだ分かりません/u);
  app.show({
    ...VIEW,
    usage: {
      fetchedAt: "2026-12-19T00:00:00.000Z",
      items: [
        {
          id: "claude-plan-seven-day",
          label: "Claude 週",
          kind: "window",
          percentLeft: 45,
          value: "45%",
          resetAt: "",
          estimated: false,
          note: "長い説明",
        },
      ],
      rooms: [
        {
          room: "main",
          name: "オフィス",
          day: { turns: 2, tokens: 900 },
          week: { turns: 9, tokens: 750_000 },
        },
        {
          room: "works",
          name: "工房",
          day: { turns: 0, tokens: 0 },
          week: { turns: 1, tokens: 250_000 },
        },
        {
          room: null,
          name: "",
          day: { turns: 0, tokens: 0 },
          week: { turns: 1, tokens: 0 },
        },
      ],
    },
  });
  board();
  const said = app.find("office__line").textContent;
  assert.match(said, /部屋を増やしても増えません/u);
  assert.match(said, /Claude 週：残り 45%/u);
  assert.match(
    said,
    /オフィス：今日 2回・900トークン／この7日 9回・75万トークン（全体の 75%）/u,
  );
  assert.match(said, /工房：今日 0回.*（全体の 25%）/u);
  assert.match(said, /もうない部屋/u);
  assert.doesNotMatch(said, /長い説明/u);
  await app.press("くわしく（社員ごと・予算）");
  assert.match(app.find("office__line").textContent, /長い説明/u);
});

test("every piece on the lobby's floor has its name over it, and none is on another (CO-187)", () => {
  const app = mount();
  app.show(VIEW);
  const { furniture } = lobbyScene(VIEW.lobby!);
  const tiles = furniture.flatMap((one) =>
    Array.from(
      { length: one.width },
      (_one, dx) => `${String(one.x + dx)},${String(one.y)}`,
    ),
  );
  assert.equal(new Set(tiles).size, tiles.length);
  const names = app
    .all("office__label")
    .filter((one) => !one.hidden)
    .map((one) => one.textContent);
  for (const one of furniture) {
    assert.ok(
      names.some((name) => name.startsWith(one.label)),
      one.label,
    );
  }
});

// ------------------------------------------------- the counter (CO-188)

/** The company with 社員3 at the lobby's counter. */
const STAFFED: CompanyView = {
  ...VIEW,
  lobby: {
    ...VIEW.lobby!,
    secretary: "e3",
    rooms: [
      windowOf("main", "オフィス", { people: 1 }),
      windowOf("works", "工房", { people: 1 }),
    ],
  },
};

test("whoever is at the counter stands behind it, and a touch talks to them (CO-188)", async () => {
  const app = mount();
  app.show(STAFFED);
  const { floor } = lobbyScene(STAFFED.lobby!);
  const map = app.office.currentMap();
  assert.deepEqual(
    map.people.map(({ id, x, y, face }) => [
      id,
      x - floor.x,
      y - floor.y,
      face,
    ]),
    [["e3", 8.5, 0.5, "down"]],
  );
  // They are whose the counter is, so it does not say its own name too.
  const words = app.all("office__label").filter((one) => !one.hidden);
  assert.equal(
    words.filter((one) => one.textContent.startsWith("社員3・総合窓口")).length,
    1,
  );
  assert.ok(!words.some((one) => one.textContent === "総合窓口"));

  for (const [x, y] of [
    [8, 0],
    [7, 1],
    [9, 1],
  ] as const) {
    app.office.tap(floor.x + x + 0.5, floor.y + y + 0.5);
    assert.match(app.find("office__speaker").textContent, /社員3/u);
    assert.equal(app.office.currentMap().id, "lobby");
    app.office.tap(floor.x + 0.5, floor.y + 4.5);
  }
});

test("somebody at the counter is in no room as well, and leaves it again (CO-188)", () => {
  const app = mount({}, "main");
  app.show(STAFFED);
  const here = () => app.office.currentMap().people.map((one) => one.id);
  assert.deepEqual(here(), ["e1"]);
  app.show(VIEW);
  assert.deepEqual(here(), ["e1", "e3"]);
});

test("what they call the owner for opens at the counter (CO-188)", () => {
  const app = mount({}, "works");
  app.show({
    ...STAFFED,
    employees: STAFFED.employees.map((one) =>
      one.id === "e3"
        ? ({
            ...one,
            approval: {
              requestId: "r1",
              command: "git status",
              reason: "",
              changes: [],
              toolName: "Bash",
              cwd: "",
            },
          } as unknown as EmployeeView)
        : one,
    ),
  });
  const call = app.find("office__alerts").children[0];
  assert.ok(call, "their call hangs over every room");
  call.click();
  app.office.frame(3000);
  assert.equal(app.office.currentMap().id, "lobby");
  assert.match(app.find("office__speaker").textContent, /社員3/u);
});

test("the owner chooses who is at the counter: no room's secretary (CO-188)", async () => {
  const asked: unknown[][] = [];
  const app = mount({
    setSecretary: (...args) => {
      asked.push(args);
      return Promise.resolve({});
    },
  });
  app.show(VIEW);
  const { floor } = lobbyScene(VIEW.lobby!);
  app.office.tap(floor.x + 8.5, floor.y + 1.5);
  assert.deepEqual(app.answers(), ["窓口に立つ人を選ぶ", "動かす"]);
  await app.press("窓口に立つ人を選ぶ");
  // 社員1 and 社員2 are their rooms' secretaries.
  assert.deepEqual(app.answers(), ["社員3"]);
  await app.press("社員3");
  assert.deepEqual(asked, [["e3", LOBBY]]);
  assert.deepEqual(
    app.office.currentMap().people.map((one) => one.id),
    ["e3"],
  );

  // Staffed, the post is changed from the menu: a touch talks to them.
  app.office.pressB();
  if (!app.office.menu.open) app.office.pressB();
  const rows = app.office.menuScreen()?.rows ?? [];
  app.office.menuPick(rows.findIndex((one) => one.into?.id === "secretary"));
  await app.press("総合窓口");
  assert.deepEqual(app.answers(), [
    "社員3に頼む",
    "窓口の人を替える",
    "窓口に人を置かない",
    "動かす",
  ]);
  await app.press("窓口に人を置かない");
  assert.deepEqual(asked.at(-1), [null, LOBBY]);
  assert.deepEqual(app.office.currentMap().people, []);
});

test("nothing is put where somebody stands behind the counter (CO-188)", () => {
  const scene = lobbyScene(lobbyOf(3));
  const [counter, desk] = scene.furniture;
  const put = (piece: typeof counter, x: number, y: number) =>
    lobbyPlace(scene, piece!, scene.floor.x + x, scene.floor.y + y);
  assert.equal(desk!.key, "decisions");
  assert.equal(put(desk, 8, 0), null, "where they stand");
  assert.equal(put(counter, 5, 0), null, "no room behind it");
  assert.equal(put(counter, 2, 2), null, "they would stand on the desk");
  assert.deepEqual(put(counter, 2, 3), { x: 2, y: 3 });
});
