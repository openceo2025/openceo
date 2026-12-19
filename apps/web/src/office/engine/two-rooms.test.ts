import assert from "node:assert/strict";
import { test } from "node:test";

import type { CompanyView, EmployeeView } from "@openceo/integration-company";

import { roomShown, viewOfRoom, withRoomChanged } from "../rooms.ts";
import { mountOffice, type CompanyLink, type OfficeHandle } from "./office.ts";
import { stubDocument, stubElement, stubWindow } from "./stub-dom.ts";

/**
 * The owner's office in a company of two rooms (CO-178, ADR 0179): one room
 * is drawn at a time, the door and the name over the room lead to the other,
 * and what waits for the owner is in view from both. The people are made up.
 */

type Element = ReturnType<typeof stubElement>;

function employee(
  id: string,
  name: string,
  over: Partial<EmployeeView> = {},
): EmployeeView {
  return {
    id,
    name,
    room: "main",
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
    ...over,
  };
}

const VIEW: CompanyView = {
  name: "OpenCEO",
  employees: [
    employee("e1", "社員1"),
    employee("e2", "社員2", { room: "works" }),
    employee("e3", "社員3"),
    employee("e4", "社員4", { room: "works" }),
  ],
  rooms: [
    {
      id: "main",
      name: "オフィス",
      secretary: "e1",
      extra: 0,
      layout: { "seat:e3": { x: 5, y: 16 } },
    },
    {
      id: "works",
      name: "工房",
      secretary: "e2",
      extra: 1,
      layout: { "shelf-docs": { x: 4, y: 12 } },
    },
  ],
  bridge: { state: "reachable", detail: "", mode: "live" },
  generatedAt: "2026-12-01T00:00:00.000Z",
  secretary: "e1",
  layout: { "seat:e3": { x: 5, y: 16 } },
  teams: [
    {
      id: "t1",
      name: "事務",
      members: ["e1"],
      room: "main",
      colour: "#4e79a7",
      mark: "1",
    },
    {
      id: "t2",
      name: "木工",
      members: ["e4"],
      room: "works",
      colour: "#f28e2b",
      mark: "2",
    },
  ],
};

interface Mounted {
  readonly office: OfficeHandle;
  readonly chosen: (string | null)[];
  find(className: string): Element;
  show(view: CompanyView): void;
  /** Presses the answer with this label, and lets what it asked come back. */
  press(label: string): Promise<void>;
  answers(): string[];
}

function mount(
  link: Partial<CompanyLink> = {},
  from: string | null = null,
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
  const find = (className: string): Element => {
    const found = container
      .descendants()
      .find((one) => one.className.split(" ").includes(className));
    assert.ok(found, `the office must build ${className}`);
    return found;
  };
  const answers = () => find("office__choices").children;
  return {
    office,
    chosen,
    find,
    show(view) {
      onView?.(view);
      office.frame(1000);
    },
    async press(label) {
      const button = answers().find((one) => one.textContent === label);
      assert.ok(button, `no answer ${label}`);
      button.click();
      await new Promise((done) => setTimeout(done, 0));
    },
    answers: () => answers().map((one) => one.textContent),
  };
}

const staffOf = (app: Mounted) => app.office.staff.map((one) => one.id);

test("only the people, desks, furniture and length of one room are drawn (CO-178)", () => {
  const app = mount();
  app.show(VIEW);
  assert.deepEqual(staffOf(app), ["e1", "e3"]);
  assert.equal(app.office.currentMap().rows.length, 20);
  assert.equal(app.find("office__rooms").hidden, false);
  assert.equal(app.find("office__rooms").textContent, "オフィス");
  assert.deepEqual(
    app.office.staff.map((one) => [one.x, one.y]),
    [
      [8.5, 5.5],
      [5.5, 16.5],
    ],
  );

  const other = mount({}, "works");
  other.show(VIEW);
  assert.deepEqual(staffOf(other), ["e2", "e4"], "the address kept the room");
  assert.equal(other.office.currentMap().rows.length, 40);
  assert.equal(other.find("office__rooms").textContent, "工房");
  const docs = other.office
    .currentMap()
    .objects.find((one) => one.id === "shelf-docs");
  assert.deepEqual([docs?.x, docs?.y], [4, 12]);
  // The first seat of a room is its first person's, whoever was hired first.
  assert.deepEqual(
    other.office.staff.map((one) => [one.x, one.y])[0],
    [8.5, 5.5],
  );
});

test("the door leads to the other room and back, and the address follows (CO-178)", async () => {
  const app = mount();
  app.show(VIEW);
  app.office.tap(9.5, 19.5);
  assert.deepEqual(app.answers(), ["「工房」へ行く", "候補を呼ぶ"]);
  await app.press("「工房」へ行く");
  assert.deepEqual(staffOf(app), ["e2", "e4"]);
  assert.deepEqual(app.chosen, ["works"]);
  assert.equal(
    app.find("office__dialogue").classList.contains("talking"),
    false,
  );

  // A look that comes later leaves the owner where they went.
  app.show({ ...VIEW });
  assert.deepEqual(staffOf(app), ["e2", "e4"]);

  app.find("office__rooms").click();
  assert.match(app.find("office__line").textContent, /工房：2人.*いまここ/u);
  await app.press("「オフィス」へ行く");
  assert.deepEqual(staffOf(app), ["e1", "e3"]);
  assert.deepEqual(app.chosen, ["works", null]);
  assert.equal(app.office.currentMap().rows.length, 20);
});

test("a room that is gone leaves the owner in the default room (CO-178)", () => {
  const app = mount({}, "works");
  app.show(VIEW);
  const { rooms: _rooms, ...one } = VIEW;
  void _rooms;
  app.show({
    ...one,
    employees: VIEW.employees.map((who) => {
      const { room: _room, ...rest } = who;
      void _room;
      return rest;
    }),
  });
  assert.deepEqual(staffOf(app), ["e1", "e2", "e3", "e4"]);
  assert.equal(app.find("office__rooms").hidden, true);
});

test("what waits for the owner in another room is in view, and leads there (CO-178)", () => {
  const app = mount({ answerDecision: () => Promise.resolve(null) });
  app.show({
    ...VIEW,
    decisions: [
      {
        id: "d1",
        room: "works",
        employeeId: "e4",
        name: "社員4",
        question: "どちらの木にしますか？",
        options: ["杉", "檜"],
        defaultOption: 0,
        deadline: "2026-12-30T00:00:00.000Z",
        askedAt: "2026-12-01T00:00:00.000Z",
      } as unknown as NonNullable<CompanyView["decisions"]>[number],
    ],
  });
  const alert = app
    .find("office__alerts")
    .children.find((one) => one.textContent.includes("1"));
  assert.ok(alert, "the decision is marked over the first room");
  alert.click();
  assert.deepEqual(staffOf(app), ["e2", "e4"]);
  assert.ok(app.answers().includes("檜"));
});

test("a call opened from a notification goes to the room it is from (CO-178)", () => {
  const app = mount();
  app.office.openCall("reply:e4:t1");
  app.show(VIEW);
  assert.deepEqual(staffOf(app), ["e2", "e4"]);
  assert.match(app.find("office__speaker").textContent, /社員4/u);
});

test("moving, lengthening and the secretary are asked of the room on the screen (CO-178)", async () => {
  const asked: unknown[][] = [];
  const say =
    (what: string) =>
    (...args: unknown[]) => {
      asked.push([what, ...args]);
      return Promise.resolve({});
    };
  const app = mount(
    {
      moveFurniture: say("move"),
      setRoomSize: say("size"),
      setSecretary: say("secretary"),
    },
    "works",
  );
  app.show(VIEW);
  app.office.tap(4.5, 12.5);
  await app.press("動かす");
  app.office.tap(6.5, 12.5);
  await new Promise((done) => setTimeout(done, 0));
  assert.deepEqual(asked.shift(), ["move", "shelf-docs", 6, 12, "works"]);
  assert.equal(
    app.office.currentMap().objects.find((one) => one.id === "shelf-docs")?.x,
    6,
  );

  const root = () => app.office.menuScreen()?.rows ?? [];
  const pick = (id: string) => {
    app.office.pressB();
    if (!app.office.menu.open) app.office.pressB();
    app.office.menuPick(root().findIndex((one) => one.into?.id === id));
  };
  pick("roomSize");
  assert.equal(
    app.find("office__speaker").textContent,
    "部屋を拡張する（工房）",
  );
  await app.press("+1");
  assert.deepEqual(asked.shift(), ["size", 2, "works"]);
  assert.equal(app.office.currentMap().rows.length, 60);

  pick("secretary");
  assert.deepEqual(app.answers(), ["社員2に頼む", "社員4", "秘書を置かない"]);
  await app.press("社員4");
  assert.deepEqual(asked.shift(), ["secretary", "e4", "works"]);
});

test("somebody who comes in by a room's door is hired into it (CO-178)", async () => {
  const hired: unknown[] = [];
  const app = mount(
    {
      hire: (request) => {
        hired.push(request.room);
        return Promise.resolve(employee("e9", request.name, { room: "works" }));
      },
    },
    "works",
  );
  app.show(VIEW);
  app.office.tap(9.5, 39.5);
  await app.press("候補を呼ぶ");
  app.office.frame(2000);
  const waiting = app.office
    .currentMap()
    .people.find((one) => one.id.startsWith("candidate:"));
  assert.ok(waiting);
  app.office.tap(waiting.x, waiting.y - 0.3);
  for (let step = 0; step < 6 && hired.length === 0; step += 1) {
    await app.press(app.answers()[0]!);
  }
  assert.deepEqual(hired, ["works"]);
  assert.deepEqual(staffOf(app), ["e2", "e4", "e9"]);
});

test("a company of one room is handed back as it is (CO-178)", () => {
  const { rooms: _rooms, ...one } = VIEW;
  void _rooms;
  assert.equal(viewOfRoom(one, "works"), one);
  assert.equal(roomShown(one, null), null);
  assert.deepEqual(withRoomChanged(one, null, { extra: 0 }), one);
  assert.deepEqual(withRoomChanged(one, null, { secretary: null, extra: 2 }), {
    ...Object.fromEntries(
      Object.entries(one).filter(([key]) => key !== "secretary"),
    ),
    roomExtra: 2,
  });
});

test("a change to one room leaves the other, and the company's own fields, alone (CO-178)", () => {
  const works = withRoomChanged(VIEW, "works", { extra: 0, secretary: null });
  assert.equal(works.secretary, "e1");
  assert.deepEqual(works.layout, VIEW.layout);
  assert.deepEqual(works.rooms?.[0], VIEW.rooms?.[0]);
  assert.equal(works.rooms?.[1]?.extra, 0);
  assert.equal(works.rooms?.[1]?.secretary, undefined);

  const main = withRoomChanged(VIEW, "main", { secretary: "e3" });
  assert.equal(main.secretary, "e3");
  assert.equal(main.rooms?.[0]?.secretary, "e3");
  assert.deepEqual(main.rooms?.[1], VIEW.rooms?.[1]);
});

// ------------------------------- rooms made, named and removed (CO-180)

const openRooms = (app: Mounted) => {
  for (let tries = 0; tries < 3 && !app.office.menu.open; tries += 1)
    app.office.pressB();
  const rows = app.office.menuScreen()?.rows ?? [];
  app.office.menuPick(rows.findIndex((one) => one.into?.id === "rooms"));
};

const fieldOf = (app: Mounted) =>
  app.find("office__field") as Element & { value: string };

const write = async (app: Mounted, words: string) => {
  fieldOf(app).value = words;
  app.find("office__send").click();
  await new Promise((done) => setTimeout(done, 0));
};

test("the owner makes the first room from the menu, and goes in (CO-180)", async () => {
  const { rooms: _rooms, teams: _teams, ...rest } = VIEW;
  void _rooms;
  void _teams;
  const one: CompanyView = {
    ...rest,
    employees: [employee("e1", "社員1", {})],
  };
  const asked: string[] = [];
  const app = mount({
    makeRoom: (name) => {
      asked.push(name);
      return name === "ロビー"
        ? Promise.reject(new Error("「ロビー」はもう使われています。"))
        : Promise.resolve({
            id: "room-1",
            rooms: [
              VIEW.rooms![0]!,
              { id: "room-1", name: "工房", extra: 0, layout: {} },
            ],
          });
    },
    renameRoom: () => Promise.reject(new Error("not asked")),
    removeRoom: () => Promise.reject(new Error("not asked")),
  });
  app.show(one);
  assert.equal(app.find("office__rooms").hidden, true);
  openRooms(app);
  assert.deepEqual(app.answers(), ["部屋を作る"]);
  await app.press("部屋を作る");
  // Refused: the words stay, and why is said.
  await write(app, "ロビー");
  assert.match(app.find("office__line").textContent, /もう使われています/u);
  assert.equal(fieldOf(app).value, "ロビー");
  await write(app, " 工房 ");
  assert.deepEqual(asked, ["ロビー", "工房"]);
  assert.match(app.find("office__line").textContent, /まだだれもいません/u);
  assert.equal(app.find("office__rooms").hidden, false);
  assert.deepEqual(staffOf(app), ["e1"]);
  await app.press("「工房」へ行く");
  assert.deepEqual(staffOf(app), []);
  assert.equal(app.find("office__rooms").textContent, "工房");
});

test("a room is named and removed from the menu, and nobody is left in it (CO-180)", async () => {
  const asked: string[][] = [];
  let full = true;
  const app = mount(
    {
      makeRoom: () => Promise.reject(new Error("not asked")),
      renameRoom: (id, name) => {
        asked.push(["rename", id, name]);
        return Promise.resolve({
          id,
          rooms: VIEW.rooms!.map((room) =>
            room.id === id ? { ...room, name } : room,
          ),
        });
      },
      removeRoom: (id) => {
        asked.push(["remove", id]);
        if (full) return Promise.reject(new Error("社員 2人 が残っています。"));
        return Promise.resolve({ rooms: [VIEW.rooms![0]!] });
      },
    },
    "works",
  );
  app.show(VIEW);
  openRooms(app);
  assert.deepEqual(app.answers(), ["部屋を作る", "オフィス", "工房"]);
  await app.press("オフィス");
  assert.deepEqual(app.answers(), ["名前を変える"]);

  openRooms(app);
  await app.press("工房");
  await app.press("名前を変える");
  assert.equal(fieldOf(app).value, "工房");
  await write(app, "木工");
  assert.deepEqual(asked.shift(), ["rename", "works", "木工"]);
  assert.equal(app.find("office__rooms").textContent, "木工");

  const remove = async () => {
    openRooms(app);
    await app.press("木工");
    await app.press("部屋を消す");
    assert.equal(asked.length, 0, "asked first");
    assert.deepEqual(app.answers(), ["消す", "やめる"]);
    await app.press("消す");
    assert.deepEqual(asked.shift(), ["remove", "works"]);
  };
  await remove();
  assert.match(app.find("office__line").textContent, /残っています/u);
  assert.equal(app.find("office__rooms").textContent, "木工");
  full = false;
  app.show({
    ...VIEW,
    rooms: VIEW.rooms!.map((room) =>
      room.id === "works" ? { ...room, name: "木工" } : room,
    ),
    employees: [employee("e1", "社員1")],
  });
  await remove();
  assert.equal(app.find("office__rooms").hidden, true);
  assert.deepEqual(staffOf(app), ["e1"]);
  assert.equal(app.chosen.at(-1), null);
});
