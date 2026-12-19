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

import { lobbyPlace, lobbyScene, lobbyTouch } from "./lobby-scene.ts";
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

function mount(
  link: Partial<CompanyLink> = {},
  from: string | null = LOBBY,
): Mounted {
  const container = stubElement();
  const chosen: (string | null)[] = [];
  let onView: ((view: CompanyView) => void) | null = null;
  const never = () => Promise.reject(new Error("nothing is asked here"));
  const office = mountOffice({
    document: stubDocument(),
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
    ["オフィス\n2人・作業中 1人", false],
    ["工房\n1人・作業中 0人\n判断 2件・社長待ち 1件", true],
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
    assert.deepEqual(app.answers(), ["オフィス", "工房"], id);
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
