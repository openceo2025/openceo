import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import type { BridgePort, RunEvent, StartRunRequest } from "./bridge.ts";
import type { SavedRooms } from "./rooms.ts";
import { CompanyService } from "./service.ts";
import { CompanyStore } from "./store.ts";

/**
 * A company of two rooms (ADR 0179): the default one and 「工房」, with its
 * own secretary. The people are made up.
 */

/**
 * A last note may still be on its way to the folder when a test ends (a
 * notice, a diagnostic), and Windows then says it is not empty: try again.
 */
const GONE = {
  recursive: true,
  force: true,
  maxRetries: 10,
  retryDelay: 50,
} as const;

/** Runs stay open until `release`, so an employee can use tools in them. */
class OpenBridge implements BridgePort {
  readonly started: StartRunRequest[] = [];
  private waiting: (() => void)[] = [];
  private open = false;

  capabilities() {
    return Promise.resolve([
      {
        provider: "claude" as const,
        route: "claude-stream-json" as const,
        available: true,
        reason: "",
      },
    ]);
  }
  startRun(request: StartRunRequest) {
    this.started.push(request);
    return Promise.resolve({ runId: `run-${String(this.started.length)}` });
  }
  /** Lets every run end, those that start later too. */
  release(): void {
    this.open = true;
    for (const go of this.waiting.splice(0)) go();
  }
  async follow(
    _runId: string,
    onEvent: (event: RunEvent) => Promise<void> | void,
  ): Promise<void> {
    if (!this.open) await new Promise<void>((go) => this.waiting.push(go));
    await onEvent({
      kind: "lifecycle",
      status: "completed",
      sequence: 1,
    } as RunEvent);
  }
  describe(runId: string) {
    return Promise.resolve({
      runId,
      status: "completed" as const,
      route: "claude-stream-json" as const,
      text: "終わりました。",
      error: "",
      session: {
        provider: "claude" as const,
        threadId: "",
        sessionId: `session-${runId}`,
      },
    });
  }
  resolveApproval = () => Promise.resolve();
  answerQuestion = () => Promise.resolve();
  interrupt = () => Promise.resolve();
  modelOptions = () =>
    Promise.resolve({
      codex: [],
      codexDefault: "",
      claudeApi: [],
      claudePlan: [
        {
          model: "claude-opus-5-5",
          label: "Claude Opus 5.5",
          vendor: "anthropic",
          efforts: [],
        },
      ],
    });
}

async function twoRooms(now: () => Date = () => new Date()) {
  const dir = await mkdtemp(join(tmpdir(), "openceo-two-rooms-"));
  const store = new CompanyStore(dir, "default", now);
  const bridge = new OpenBridge();
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
    now,
    colleagueServer: {
      command: "node",
      args: ["colleague-mcp.js"],
      origin: "http://127.0.0.1:3000",
    },
  });
  const person = (name: string, look: string, room?: string) =>
    store.hire({
      name,
      look,
      agency: "anthropic-plan",
      tool: "claude-code",
      model: "",
      effort: "",
      ...(room ? { room } : {}),
    });
  const sora = await person("ソラ", "look-a");
  const mina = await person("ミナ", "look-b");
  const rei = await person("レイ", "look-c", "atelier");
  await store.setSecretary(sora.id);
  const rooms: SavedRooms = {
    version: 1,
    rooms: [
      { id: "main", name: "オフィス" },
      { id: "atelier", name: "工房", secretary: rei.id },
    ],
  };
  await store.saveRooms(rooms);
  return {
    dir,
    store,
    service,
    bridge,
    sora,
    mina,
    rei,
    /** The token the newest run was started with. */
    token: () =>
      bridge.started.at(-1)?.extraMcpServers?.[0]?.env["OPENCEO_RUN_TOKEN"] ??
      "",
    profile: async (id: string) =>
      JSON.parse(
        await readFile(
          join(dir, "companies", "default", "employees", id, "profile.json"),
          "utf8",
        ),
      ) as Record<string, unknown>,
    cleanup: async () => {
      bridge.release();
      await service.idle();
      await rm(dir, GONE);
    },
  };
}

test("the view shows every room at once, until there is one room again (CO-182)", async () => {
  const { service, store, dir, rei, cleanup } = await twoRooms();
  try {
    const { lobby } = await service.view();
    assert.equal(lobby?.name, "ロビー");
    assert.equal(lobby?.secretary, undefined);
    assert.deepEqual(
      lobby?.rooms.map(({ id, people }) => [id, people]),
      [
        ["main", 2],
        ["atelier", 1],
      ],
    );
    // What the lobby keeps is a name, its furniture and who is at the counter.
    const saved = (await store.savedRooms()) as { rooms: SavedRooms };
    await store.saveRooms({
      ...saved.rooms,
      lobby: {
        name: "玄関",
        secretary: rei.id,
        furniture: { counter: { x: 3, y: 4 } },
      },
    });
    const named = (await service.view()).lobby;
    assert.equal(named?.name, "玄関");
    assert.equal(named?.secretary, rei.id);
    assert.deepEqual(named?.furniture, { counter: { x: 3, y: 4 } });
    // They are seen at the counter, not at a desk too; their records stay.
    assert.equal(named?.rooms[1]?.people, 0);
    assert.equal((await service.view()).rooms?.[1]?.id, "atelier");

    await rm(join(dir, "companies", "default", "rooms.json"));
    assert.equal("lobby" in (await service.view()), false);
  } finally {
    await cleanup();
  }
});

// ------------------------------------------- who is in which room (CO-172)

test("each employee is in one room, and no mark is the default room", async () => {
  const { service, store, sora, mina, rei, cleanup } = await twoRooms();
  try {
    const view = await service.view();
    assert.deepEqual(
      view.rooms?.map(({ id, name }) => ({ id, name })),
      [
        { id: "main", name: "オフィス" },
        { id: "atelier", name: "工房" },
      ],
    );
    assert.deepEqual(
      view.employees.map((one) => [one.id, one.room]).sort(),
      [
        [sora.id, "main"],
        [mina.id, "main"],
        [rei.id, "atelier"],
      ].sort(),
    );

    // A room that is no longer listed: its people are in the default room.
    await store.saveRooms({
      version: 1,
      rooms: [
        { id: "main", name: "オフィス" },
        { id: "other", name: "別室" },
      ],
    });
    const moved = (await service.view()).employees.find(
      (one) => one.id === rei.id,
    );
    assert.equal(moved?.room, "main");
  } finally {
    await cleanup();
  }
});

test("the owner moves somebody to another room, and they bring everything along", async () => {
  const { service, store, sora, mina, rei, profile, cleanup } =
    await twoRooms();
  try {
    await store.remember(mina.id, { kind: "note", text: "前からの記憶" });
    const before = await store.roomOf(mina.id);
    const view = await service.moveToRoom(mina.id, { room: "atelier" });
    assert.equal(view.room, "atelier");
    assert.equal((await profile(mina.id))["room"], "atelier");
    assert.equal(await store.roomOf(mina.id), before);
    const memory = (await store.memory(mina.id)).map((one) => one.text);
    assert.equal(memory[0], "前からの記憶");
    assert.match(memory.at(-1) ?? "", /「オフィス」から「工房」へ異動/u);
    assert.equal(
      (await store.companyLog()).at(-1)?.text,
      "（ミナ が「オフィス」から「工房」へ異動しました）",
    );

    // Back again: the default room is kept as no mark at all.
    await service.moveToRoom(mina.id, { room: "main" });
    assert.ok(!("room" in (await profile(mina.id))));

    // Where they already are: nothing happens, and nothing is said.
    const said = (await store.companyLog()).length;
    await service.moveToRoom(mina.id, { room: "main" });
    assert.equal((await store.companyLog()).length, said);

    await assert.rejects(
      service.moveToRoom(mina.id, { room: "nowhere" }),
      /その部屋は見つかりません/u,
    );
    await assert.rejects(service.moveToRoom(mina.id, {}), /部屋を選んで/u);
    // A room keeps its secretary until somebody else is named.
    await assert.rejects(
      service.moveToRoom(sora.id, { room: "atelier" }),
      /「オフィス」の秘書です/u,
    );
    await assert.rejects(
      service.moveToRoom(rei.id, { room: "main" }),
      /「工房」の秘書です/u,
    );
  } finally {
    await cleanup();
  }
});

test("nobody is moved in the middle of a conversation", async () => {
  const { service, bridge, mina, cleanup } = await twoRooms();
  try {
    const talk = await service.talk(mina.id, { text: "やあ" });
    await assert.rejects(
      service.moveToRoom(mina.id, { room: "atelier" }),
      /仕事中/u,
    );
    bridge.release();
    await talk.done;
    await service.idle();
    await service.moveToRoom(mina.id, { room: "atelier" });
  } finally {
    await cleanup();
  }
});

test("somebody is hired into the room chosen, and into the default one otherwise", async () => {
  const { service, profile, cleanup } = await twoRooms();
  try {
    const hire = {
      look: "look-d",
      agency: "anthropic-plan",
      tool: "claude-code",
    };
    const nao = await service.hire({ ...hire, name: "ナオ", room: "atelier" });
    assert.equal(nao.room, "atelier");
    const yui = await service.hire({ ...hire, name: "ユイ" });
    assert.equal(yui.room, "main");
    assert.ok(!("room" in (await profile(yui.id))));
    await assert.rejects(
      service.hire({ ...hire, name: "ルカ", room: "nowhere" }),
      /その部屋は見つかりません/u,
    );
    await assert.rejects(
      service.hire({ ...hire, name: "ルカ", room: "../x" }),
      /入る部屋を選んで/u,
    );
  } finally {
    await cleanup();
  }
});

test("an employee hiring on the owner's words names the room", async () => {
  const { service, store, sora, token, cleanup } = await twoRooms();
  try {
    await service.talk(sora.id, {
      text: "工房に2人追加して。モデルは Opus 5.5 で",
    });
    const hire = async (room?: string) =>
      (await service.useTool(token(), {
        tool: "hire_colleague",
        args: {
          agency: "anthropic-plan",
          model: "claude-opus-5-5",
          ...(room ? { room } : {}),
        },
      })) as {
        hired: boolean;
        reason?: string;
        employee?: { name: string; room?: string };
      };
    const wrong = await hire("ない部屋");
    assert.equal(wrong.hired, false);
    assert.match(wrong.reason ?? "", /いまある部屋: オフィス、工房/u);
    const right = await hire("工房");
    assert.equal(right.employee?.room, "工房");
    const hired = (await store.employees()).find(
      (one) => one.name === right.employee?.name,
    );
    assert.equal(hired?.room, "atelier");
    assert.match(
      (await store.companyLog()).at(-1)?.text ?? "",
      /、部屋「工房」/u,
    );
    assert.equal((await hire()).employee?.room, "オフィス");
  } finally {
    await cleanup();
  }
});

// -------------------------------- seats, length and how many fit (CO-173)

test("each room keeps its own furniture; the default room's stays in layout.json", async () => {
  const { service, store, dir, mina, rei, cleanup } = await twoRooms();
  try {
    const root = join(dir, "companies", "default");
    const at = { x: 4, y: 12 };
    await service.moveFurniture({ key: "shelf-docs", ...at });
    await service.moveFurniture({
      key: `seat:${rei.id}`,
      x: 6,
      y: 9,
      room: "atelier",
    });
    assert.deepEqual(
      JSON.parse(await readFile(join(root, "layout.json"), "utf8")),
      { moved: { "shelf-docs": at } },
    );
    assert.deepEqual(
      JSON.parse(await readFile(join(root, "layouts", "atelier.json"), "utf8")),
      { moved: { [`seat:${rei.id}`]: { x: 6, y: 9 } } },
    );
    const view = await service.view();
    assert.deepEqual(view.layout, { "shelf-docs": at });
    assert.deepEqual(view.rooms, [
      {
        id: "main",
        name: "オフィス",
        secretary: (await store.organization()).secretary,
        extra: 0,
        layout: { "shelf-docs": at },
      },
      {
        id: "atelier",
        name: "工房",
        secretary: rei.id,
        extra: 0,
        layout: { [`seat:${rei.id}`]: { x: 6, y: 9 } },
      },
    ]);

    // A seat is in the room its employee works in, and nowhere else.
    await assert.rejects(
      service.moveFurniture({
        key: `seat:${mina.id}`,
        x: 6,
        y: 9,
        room: "atelier",
      }),
      /この部屋にいません/u,
    );
    await assert.rejects(
      service.moveFurniture({ key: "shelf-docs", ...at, room: "nowhere" }),
      /その部屋は見つかりません/u,
    );

    // Somebody who leaves a room leaves their place in it.
    await service.moveFurniture({ key: `seat:${mina.id}`, x: 5, y: 8 });
    await service.moveToRoom(mina.id, { room: "atelier" });
    assert.deepEqual(await store.layout(), { "shelf-docs": at });
  } finally {
    await cleanup();
  }
});

test("the lobby keeps where its own furniture stands, and no room's moves (CO-184)", async () => {
  const { service, store, cleanup } = await twoRooms();
  try {
    const before = (await service.view()).layout;
    await service.moveFurniture({ key: "counter", x: 2, y: 3, room: "_lobby" });
    const after = await service.view();
    assert.deepEqual(after.lobby?.furniture, { counter: { x: 2, y: 3 } });
    assert.deepEqual(after.layout, before);
    assert.deepEqual(after.rooms?.[1]?.layout, {});
    // What the lobby is called is kept beside it.
    const kept = await store.savedRooms();
    assert.ok(kept.state === "kept");
    await store.saveRooms({
      ...kept.rooms,
      lobby: { ...kept.rooms.lobby, name: "玄関" },
    });
    await service.moveFurniture({
      key: "counter",
      x: null,
      y: null,
      room: "_lobby",
    });
    const back = (await service.view()).lobby;
    assert.deepEqual([back?.name, back?.furniture], ["玄関", {}]);

    for (const body of [
      { key: "shelf-docs", x: 2, y: 3 },
      { key: "counter", x: 18, y: 3 },
      { key: "counter", x: 2, y: 5 },
      { key: "counter", x: 2.5, y: 1 },
      { key: "counter", x: 2, y: null },
    ]) {
      await assert.rejects(
        service.moveFurniture({ ...body, room: "_lobby" }),
        /動かせません/u,
      );
    }
  } finally {
    await cleanup();
  }
});

test("a company of one room has no lobby to furnish (CO-184)", async () => {
  const { root, service, cleanup } = await oneRoom();
  try {
    await assert.rejects(
      service.moveFurniture({ key: "counter", x: 2, y: 3, room: "_lobby" }),
      /2つ以上/u,
    );
    await assert.rejects(readFile(join(root, "rooms.json"), "utf8"));
  } finally {
    await cleanup();
  }
});

test("a room's length and how many fit are its own", async () => {
  const { service, store, mina, rei, cleanup } = await twoRooms();
  try {
    await service.setRoomSize({ extra: 1, room: "atelier" });
    const atelier = async () =>
      (await service.view()).rooms?.find((one) => one.id === "atelier");
    assert.equal((await atelier())?.extra, 1);
    // The default room, and the file it keeps its length in, are as before.
    assert.equal((await service.view()).roomExtra, undefined);
    assert.equal((await store.settings()).roomExtra, undefined);

    // Below the first room's floor, only where the room is that long.
    const low = { key: "shelf-docs", x: 4, y: 30 };
    await assert.rejects(service.moveFurniture(low), /動かせません/u);
    await service.moveFurniture({ ...low, room: "atelier" });
    await assert.rejects(
      service.setRoomSize({ extra: 0, room: "atelier" }),
      /机をそのエリアから/u,
    );
    await service.moveFurniture({
      key: "shelf-docs",
      x: null,
      y: null,
      room: "atelier",
    });
    await service.setRoomSize({ extra: 0, room: "atelier" });
    assert.equal((await atelier())?.extra, 0);

    // Fifty in one room: that room is full, and the other is not.
    const hire = { agency: "anthropic-plan", tool: "claude-code" } as const;
    for (let n = 0; n < 48; n += 1) {
      await store.hire({
        ...hire,
        name: `社員${String(n)}`,
        look: "look-d",
        model: "",
        effort: "",
      });
    }
    const one = { ...hire, name: "ナオ", look: "look-d" };
    await assert.rejects(service.hire(one), /50 人まで/u);
    const nao = await service.hire({ ...one, room: "atelier" });
    assert.equal(nao.room, "atelier");
    await assert.rejects(
      service.moveToRoom(nao.id, { room: "main" }),
      /「オフィス」に入れるのは 50 人まで/u,
    );
    await service.moveToRoom(mina.id, { room: "atelier" });
    await service.moveToRoom(nao.id, { room: "main" });
    assert.equal((await atelier())?.secretary, rei.id);
  } finally {
    await cleanup();
  }
});

// ------------------------------------------- teams and projects (CO-174)

test("a team is in one room, and only that room's people are in it", async () => {
  const { service, store, sora, mina, rei, cleanup } = await twoRooms();
  try {
    const none = (await service.teams()).teams.updatedAt;
    const draft = (name: string, members: string[], more = {}) => ({
      name,
      about: "",
      members,
      leaders: [],
      ...more,
    });
    // A new team is where its people are; the default room has no mark.
    await service.saveTeams({
      basedOn: none,
      teams: [draft("開発", [sora.id, mina.id]), draft("制作", [rei.id])],
    });
    const first = (await store.teams()).teams;
    assert.deepEqual(
      first.map((one) => one.room),
      [undefined, "atelier"],
    );
    assert.ok(!("room" in first[0]!));

    // Saved by a screen that knows nothing of rooms, it stays where it is.
    const save = async (teams: unknown) =>
      service.saveTeams({
        basedOn: (await store.teams()).updatedAt,
        teams,
      });
    await save(
      first.map(({ id, name, about, members, leaders }) => ({
        id,
        name,
        about,
        members,
        leaders,
      })),
    );
    assert.equal((await store.teams()).teams[1]?.room, "atelier");

    // Somebody from another room is refused, here and in the same words.
    await assert.rejects(
      save([first[0], { ...first[1], members: [rei.id, mina.id] }]),
      /「制作」は「工房」のチームです。ミナ はほかの部屋に/u,
    );
    await assert.rejects(
      save([draft("混ざった", [rei.id, mina.id])]),
      /「オフィス」のチームです。レイ は/u,
    );

    // Moving somebody takes them out of the team they leave, and says so.
    await service.moveToRoom(mina.id, { room: "atelier" });
    assert.deepEqual((await store.teams()).teams[0]?.members, [sora.id]);
    assert.match(
      (await store.companyLog()).at(-1)?.text ?? "",
      /へ異動しました。チーム「開発」からは外れました）$/u,
    );
  } finally {
    await cleanup();
  }
});

test("an employee arranging teams, or hiring into one, keeps to its room", async () => {
  const { service, store, sora, rei, token, cleanup } = await twoRooms();
  try {
    await service.talk(sora.id, {
      text: "工房に制作チームを作って、2人追加して。Opus 5.5 で",
    });
    const tool = async (name: string, args: Record<string, unknown>) =>
      (await service.useTool(token(), { tool: name, args })) as {
        done?: boolean;
        hired?: boolean;
        reason?: string;
        employee?: { room?: string; team?: string };
      };
    assert.match(
      (
        await tool("set_team", {
          team: "制作",
          members: ["ソラ"],
          room: "工房",
        })
      ).reason ?? "",
      /ソラ はほかの部屋に/u,
    );
    assert.match(
      (await tool("set_team", { team: "制作", room: "ない部屋" })).reason ?? "",
      /いまある部屋/u,
    );
    const made = await tool("set_team", { team: "制作", members: ["レイ"] });
    assert.equal(made.done, true);
    assert.equal((await store.teams()).teams[0]?.room, "atelier");

    const opus = { agency: "anthropic-plan", model: "claude-opus-5-5" };
    assert.match(
      (
        await tool("hire_colleague", {
          ...opus,
          team: "制作",
          room: "オフィス",
        })
      ).reason ?? "",
      /「オフィス」のチームではありません/u,
    );
    // Into a team: its room, without naming the room as well.
    const hired = await tool("hire_colleague", { ...opus, team: "制作" });
    assert.equal(hired.employee?.room, "工房");
    assert.equal(hired.employee?.team, "制作");
    assert.equal((await store.teams()).teams[0]?.members.length, 2);
    assert.ok((await store.teams()).teams[0]?.members.includes(rei.id));
  } finally {
    await cleanup();
  }
});

test("a project is everybody's, and may say which room mostly uses it", async () => {
  const { service, store, dir, cleanup } = await twoRooms();
  try {
    const made = await service.addProject({ text: `野菜\n${dir}` });
    assert.ok(!("room" in made));
    const projectId = made.id;
    const there = await service.setProjectShared({
      projectId,
      room: "atelier",
    });
    assert.equal(there.room, "atelier");
    assert.equal((await store.projects())[0]?.room, "atelier");
    await assert.rejects(
      service.setProjectShared({ projectId, room: "nowhere" }),
      /その部屋は見つかりません/u,
    );
    const back = await service.setProjectShared({ projectId, room: "main" });
    assert.ok(!("room" in back));
  } finally {
    await cleanup();
  }
});

// --------------------------------- marks on what is written (CO-175)

test("waits, decisions, work states, words and use say which room they came from", async () => {
  const { service, store, bridge, dir, sora, rei, token, cleanup } =
    await twoRooms();
  try {
    const tools = async (token: string, word: string) => {
      const call = (tool: string, args: Record<string, unknown>) =>
        service.useTool(token, { tool, args });
      await call("note_my_wait", { what: `${word}の結果` });
      const asked = (await call("ask_owner", {
        project: "野菜",
        background:
          "野菜の絵を2つの案で描きました。どちらで仕上げるかを決めると、今日のうちに次の絵に進めます。",
        question: `${word}はどちらにしますか？`,
        options: ["A", "B"],
        effects: ["Aで仕上げます", "Bで仕上げます"],
        default: "A",
        recommend: "A",
        recommend_reason: "見やすいからです。",
        no_image_reason: "言葉だけの話です。",
        needs_owner_approval: true,
      })) as { asked: boolean; reply?: string };
      assert.equal(asked.asked, true, asked.reply);
      await call("write_work_state", {
        id: `state-${word}`,
        based_on: 0,
        title: word,
        goal: word,
      });
    };
    await service.talk(rei.id, { text: "工房で進めて" });
    const reiToken = token();
    await tools(reiToken, "atelier");
    await service.talk(sora.id, { text: "オフィスで進めて" });
    await tools(token(), "main");
    const states = await store.workStates();
    // Whoever writes it next, the state stays in the room it was opened in.
    await service.useTool(token(), {
      tool: "write_work_state",
      args: { id: "state-atelier", based_on: 1, current: "続き" },
    });
    bridge.release();
    await service.idle();

    const waits = await store.waitNotes();
    assert.equal(waits[rei.id]?.room, "atelier");
    assert.ok(!("room" in waits[sora.id]!));

    const open = (await service.view()).decisions ?? [];
    assert.deepEqual(
      open.map((one) => [one.employeeId, one.room]).sort(),
      [
        [rei.id, "atelier"],
        [sora.id, "main"],
      ].sort(),
    );

    assert.equal(
      states.find((one) => one.id === "state-atelier")?.room,
      "atelier",
    );
    assert.ok(!("room" in states.find((one) => one.id === "state-main")!));
    const again = (await store.workStates()).find(
      (one) => one.id === "state-atelier",
    );
    assert.equal(again?.version, 2);
    assert.equal(again?.room, "atelier");

    // The owner's words to somebody, and their reply, are in their room.
    const log = await store.companyLog();
    const roomOfWords = (text: string) =>
      log.find((one) => one.text.includes(text))?.room;
    assert.equal(roomOfWords("工房で進めて"), "atelier");
    assert.equal(roomOfWords("オフィスで進めて"), undefined);
    assert.equal(
      log.find((one) => one.from === rei.id && one.text === "終わりました。")
        ?.room,
      "atelier",
    );

    const measures = await store.turnMeasures();
    const measured = (id: string) =>
      measures.find((one) => one.employeeId === id);
    assert.equal(measured(rei.id)?.room, "atelier");
    assert.ok(!("room" in measured(sora.id)!));
    const runs = await readFile(
      join(
        dir,
        "companies",
        "default",
        "employees",
        rei.id,
        "usage-runs.jsonl",
      ),
      "utf8",
    );
    assert.match(runs, /"room":"atelier"/u);

    // Their next words are the new room's; what was written stays marked.
    await store.setSecretary(null);
    await service.moveToRoom(sora.id, { room: "atelier" });
    const later = await service.talk(sora.id, { text: "工房に来ました" });
    await later.done;
    const after = await store.companyLog();
    assert.equal(
      after.find((one) => one.text === "工房に来ました")?.room,
      "atelier",
    );
    assert.equal(
      after.find((one) => one.text === "オフィスで進めて")?.room,
      undefined,
    );
  } finally {
    await cleanup();
  }
});

// --------------------- a secretary for each room, and asking across (CO-176)

test("each room has its secretary, by the owner's naming, and by the title", async () => {
  const { service, store, mina, sora, rei, cleanup } = await twoRooms();
  try {
    const titleOf = async (id: string) =>
      (await service.view()).employees.find((one) => one.id === id)?.role
        ?.title;
    assert.equal(await titleOf(sora.id), "秘書");
    assert.equal(await titleOf(rei.id), "秘書");
    assert.equal(await titleOf(mina.id), undefined);

    // Named: the secretary of the room they work in, and of no other.
    const nao = await service.hire({
      name: "ナオ",
      look: "look-d",
      agency: "anthropic-plan",
      tool: "claude-code",
      room: "atelier",
    });
    const secretaries = async () =>
      (await service.view()).rooms?.map((one) => one.secretary);
    await service.setSecretary({ employeeId: nao.id });
    assert.deepEqual(await secretaries(), [sora.id, nao.id]);
    assert.equal((await store.organization()).secretary, sora.id);
    // Written as the title, as in the role field (ADR 0090).
    await service.setRole(rei.id, { text: "秘書" });
    assert.deepEqual(await secretaries(), [sora.id, rei.id]);
    await service.setSecretary({ employeeId: null, room: "atelier" });
    assert.deepEqual(await secretaries(), [sora.id, undefined]);

    // Letting one go empties the post of their room only.
    await service.setSecretary({ employeeId: nao.id });
    await service.dismiss(nao.id, { confirm: true });
    assert.deepEqual(await secretaries(), [sora.id, undefined]);
  } finally {
    await cleanup();
  }
});

test("work is not handed into another room: the server points to its secretary", async () => {
  const { service, store, bridge, dir, sora, mina, rei, token, cleanup } =
    await twoRooms();
  try {
    await service.addProject({ text: `野菜\n${dir}` });
    const kai = await service.hire({
      name: "カイ",
      look: "look-d",
      agency: "anthropic-plan",
      tool: "claude-code",
      room: "atelier",
    });
    // Even somebody's boss, and even the company's first secretary.
    await store.setRole(kai.id, {
      title: "絵",
      mission: "",
      reportsTo: sora.id,
    });
    await service.talk(sora.id, { text: "カイに絵を頼んで" });
    const soraToken = token();
    const assign = async (name: string) =>
      (await service.useTool(soraToken, {
        tool: "assign_work",
        args: { name, project: "野菜", request: "絵を描いて" },
      })) as { answered: boolean; reason: string };
    const started = bridge.started.length;
    const refused = await assign("カイ");
    assert.equal(refused.answered, false);
    assert.match(
      refused.reason,
      /「工房」の人なので、部屋をまたいで直接は頼めません。「工房」の秘書の レイ に、talk_to_colleague で/u,
    );
    // Not the other secretary either: they are asked, not assigned.
    assert.equal((await assign("レイ")).answered, false);
    assert.equal(bridge.started.length, started);
    // In their own room, as before.
    assert.equal((await assign("ミナ")).answered, true);
    assert.equal(bridge.started.length, started + 1);

    const talk = (name: string) =>
      service.askColleague(soraToken, { name, message: "絵をお願いします" });
    const across = await talk("カイ");
    assert.equal(across.answered, false);
    assert.match(across.reason, /秘書の レイ に/u);
    assert.equal(bridge.started.length, started + 1);

    // Listed: their own room, and the other room's secretary.
    const listed = await service.colleagues(soraToken);
    assert.deepEqual(
      listed.map((one) => [one.name, one.room, one.mayAssign]).sort(),
      [
        ["ミナ", "オフィス", true],
        ["レイ", "工房", false],
      ].sort(),
    );

    bridge.release();
    const answer = await talk("レイ");
    assert.equal(answer.answered, true);
    assert.equal(answer.reply, "終わりました。");

    // With nobody at that room's post, it is the owner's.
    await service.setSecretary({ employeeId: null, room: "atelier" });
    assert.match((await talk("レイ")).reason, /社長に回して/u);
    void mina;
    void rei;
  } finally {
    await cleanup();
  }
});

test("each room's secretary sorts their own room's, and no other's", async () => {
  let at = new Date("2026-12-19T03:00:00.000Z");
  const { service, bridge, mina, sora, rei, token, cleanup } = await twoRooms(
    () => at,
  );
  try {
    const kai = await service.hire({
      name: "カイ",
      look: "look-d",
      agency: "anthropic-plan",
      tool: "claude-code",
      room: "atelier",
    });
    await service.view();
    at = new Date(at.getTime() + 1000);
    for (const one of [mina, kai]) {
      await service.talk(one.id, { text: "進めて" });
      await service.useTool(token(), {
        tool: "ask_owner",
        args: {
          project: "野菜",
          background:
            "野菜の絵を2つの案で描きました。どちらで仕上げるかを決めると、今日のうちに次の絵に進めます。",
          question: `${one.name}の絵はどちらですか？`,
          options: ["A", "B"],
          effects: ["Aで仕上げます", "Bで仕上げます"],
          default: "A",
          recommend: "A",
          recommend_reason: "見やすいからです。",
          no_image_reason: "言葉だけの話です。",
          needs_owner_approval: false,
        },
      });
    }
    bridge.release();
    await service.idle();
    const before = bridge.started.length;
    at = new Date(at.getTime() + 3 * 60_000);
    await service.runRoutines();
    const prompts = bridge.started.slice(before).map((one) => one.prompt);
    assert.equal(prompts.length, 2);
    const [main, atelier] = [
      prompts.find((one) => one.includes("ミナの絵"))!,
      prompts.find((one) => one.includes("カイの絵"))!,
    ];
    assert.ok(!main.includes("カイの絵"));
    assert.ok(!atelier.includes("ミナの絵"));
    const latest = async (id: string) =>
      (await service.view()).employees.find((one) => one.id === id)?.lastTurn;
    assert.equal((await latest(sora.id))?.sorting, true);
    assert.equal((await latest(rei.id))?.sorting, true);

    // A verdict on another room's is refused.
    const idOf = (prompt: string) => /id: (decision:\S+)/u.exec(prompt)![1]!;
    const tokenOf = (prompt: string) =>
      bridge.started.find((one) => one.prompt === prompt)!.extraMcpServers![0]!
        .env["OPENCEO_RUN_TOKEN"]!;
    const sort = async (as: string, id: string) =>
      (await service.useTool(tokenOf(as), {
        tool: "sort_for_owner",
        args: { verdicts: [{ id, verdict: "pass", reason: "要ります" }] },
      })) as { sorted: number; refused: string[] };
    const wrong = await sort(main, idOf(atelier));
    assert.equal(wrong.sorted, 0);
    assert.match(wrong.refused[0] ?? "", /ほかの部屋の人のもの/u);
    assert.equal((await sort(atelier, idOf(atelier))).sorted, 1);
    assert.deepEqual(
      (await service.view()).decisions?.map((one) => one.room),
      ["atelier"],
    );
  } finally {
    await cleanup();
  }
});

// ------------------------------------ what each employee is told (CO-179)

test("the owner names who is at the lobby's counter, and no room's secretary is (CO-188)", async () => {
  const { service, store, mina, sora, rei, cleanup } = await twoRooms();
  try {
    const counter = async () => (await service.view()).lobby?.secretary;
    const name = (employeeId: string | null) =>
      service.setSecretary({ employeeId, room: "_lobby" });
    await name(mina.id);
    assert.equal(await counter(), mina.id);
    // Both rooms keep the secretary they had.
    assert.deepEqual(
      (await service.view()).rooms?.map((one) => one.secretary),
      [sora.id, rei.id],
    );
    // One person is in one place.
    await assert.rejects(name(sora.id), /ソラ は「オフィス」の秘書です/u);
    await assert.rejects(
      service.setSecretary({ employeeId: mina.id }),
      /総合窓口の秘書です/u,
    );
    assert.equal(await counter(), mina.id);
    // 「秘書」 as their title takes no room's post from anybody.
    await service.setRole(mina.id, { text: "秘書" });
    assert.equal((await store.organization()).secretary, sora.id);

    // Where the furniture stands is kept when somebody else is named.
    await service.moveFurniture({ key: "counter", x: 6, y: 1, room: "_lobby" });
    await name(null);
    assert.equal(await counter(), undefined);
    assert.deepEqual((await service.view()).lobby?.furniture, {
      counter: { x: 6, y: 1 },
    });

    // Somebody who leaves the company leaves the counter.
    await name(mina.id);
    await service.dismiss(mina.id, { confirm: true });
    assert.equal(await counter(), undefined);
    assert.equal(
      ((await store.savedRooms()) as { rooms: SavedRooms }).rooms.lobby
        ?.secretary,
      undefined,
    );
  } finally {
    await cleanup();
  }
});

test("a company of one room has no counter (CO-188)", async () => {
  const { service, dir, mina, cleanup } = await twoRooms();
  try {
    await rm(join(dir, "companies", "default", "rooms.json"));
    await assert.rejects(
      service.setSecretary({ employeeId: mina.id, room: "_lobby" }),
      /総合窓口はありません/u,
    );
  } finally {
    await cleanup();
  }
});

test("the counter asks each room through its secretary, and knows how each is (CO-188)", async () => {
  const { service, bridge, dir, sora, rei, mina, token, cleanup } =
    await twoRooms();
  try {
    await service.addProject({ text: `野菜\n${dir}` });
    const luna = await service.hire({
      name: "ルナ",
      look: "look-d",
      agency: "anthropic-plan",
      tool: "claude-code",
    });
    await service.setSecretary({ employeeId: luna.id, room: "_lobby" });
    await service.talk(luna.id, { text: "会社の様子は？" });
    const lunas = token();
    // Each room's secretary, and nobody else: not even the room their own
    // records are in.
    assert.deepEqual(
      (await service.colleagues(lunas))
        .map((one) => [one.name, one.room, one.mayAssign])
        .sort(),
      [
        ["ソラ", "オフィス", false],
        ["レイ", "工房", false],
      ].sort(),
    );
    assert.deepEqual(
      (await service.roomsNow(lunas))?.map(({ name, people }) => [
        name,
        people,
      ]),
      [
        ["オフィス", 2],
        ["工房", 1],
      ],
    );
    const ask = (from: string, name: string) =>
      service.askColleague(from, { name, message: "様子を教えてください" });
    assert.match((await ask(lunas, "ミナ")).reason, /秘書の ソラ に/u);
    // Work is the room's secretary's to give out.
    const assigned = (await service.useTool(lunas, {
      tool: "assign_work",
      args: { name: "ソラ", project: "野菜", request: "調べて" },
    })) as { answered: boolean; reason: string };
    assert.equal(assigned.answered, false);
    assert.match(assigned.reason, /秘書の ソラ に、talk_to_colleague で/u);

    // Anybody finds the counter, and is told of no other room's state.
    await service.talk(mina.id, { text: "おはよう" });
    const minas = token();
    assert.ok(
      (await service.colleagues(minas)).some(
        (one) => one.name === "ルナ" && one.room === "ロビー",
      ),
    );
    assert.equal(await service.roomsNow(minas), null);

    bridge.release();
    assert.equal((await ask(lunas, "ソラ")).answered, true);
    assert.equal((await ask(lunas, "レイ")).answered, true);
    void sora;
    void rei;
  } finally {
    await cleanup();
  }
});

test("the counter's brief names every room's secretary, and the others are told of the counter (CO-188)", async () => {
  const { service, store, bridge, mina, cleanup } = await twoRooms();
  try {
    const luna = await service.hire({
      name: "ルナ",
      look: "look-d",
      agency: "anthropic-plan",
      tool: "claude-code",
    });
    bridge.release();
    const briefOf = async (id: string) => {
      await service.talk(id, { text: "おはよう" });
      await service.idle();
      return await readFile(join(store.roomOf(id), "CLAUDE.md"), "utf8");
    };
    assert.ok(!(await briefOf(mina.id)).includes("総合窓口"));
    await service.setSecretary({ employeeId: luna.id, room: "_lobby" });

    const lunas = await briefOf(luna.id);
    assert.match(lunas, /# あなたは総合窓口の秘書です/u);
    assert.match(lunas, / {2}- 「オフィス」の秘書: ソラ\n/u);
    assert.match(lunas, / {2}- 「工房」の秘書: レイ\n/u);
    assert.ok(!lunas.includes("の人です。頼まれたこと"));

    const minas = await briefOf(mina.id);
    assert.match(minas, /- この部屋の仲間: ソラ\n/u);
    assert.match(minas, /- 「ロビー」の総合窓口の秘書: ルナ/u);
  } finally {
    await cleanup();
  }
});

test("an employee is told of their own room, and of the others only the secretary", async () => {
  const { service, store, bridge, mina, sora, rei, cleanup } = await twoRooms();
  try {
    const kai = await service.hire({
      name: "カイ",
      look: "look-d",
      agency: "anthropic-plan",
      tool: "claude-code",
      room: "atelier",
    });
    const team = (id: string, name: string, who: string, room?: string) => ({
      id,
      name,
      about: `${name}の仕事`,
      members: [who],
      leaders: [who],
      ...(room ? { room } : {}),
    });
    await store.saveTeams({
      version: 1,
      updatedAt: "2026-12-19T00:00:00.000Z",
      teams: [
        team("team-1", "開発チーム", sora.id),
        team("team-2", "絵チーム", kai.id, "atelier"),
      ],
    });
    bridge.release();
    const briefOf = async (id: string) => {
      await service.talk(id, { text: "おはよう" });
      await service.idle();
      return await readFile(join(store.roomOf(id), "CLAUDE.md"), "utf8");
    };

    const minas = await briefOf(mina.id);
    assert.match(minas, /あなたは「オフィス」の人です/u);
    assert.match(minas, /- この部屋の秘書: ソラ\n- この部屋の仲間: ソラ\n/u);
    assert.match(minas, / {2}- 「工房」の秘書: レイ\n/u);
    assert.match(minas, /- 開発チーム: ソラ/u);
    assert.ok(!minas.includes("絵チーム"));
    assert.ok(!minas.includes("カイ"));

    const reis = await briefOf(rei.id);
    assert.match(reis, /あなたは「工房」の人です/u);
    assert.match(reis, /- この部屋の秘書は、あなたです/u);
    assert.match(reis, /- この部屋の仲間: カイ\n/u);
    assert.match(reis, /- 絵チーム: カイ/u);
    assert.ok(!reis.includes("開発チーム"));
    assert.ok(!reis.includes("ミナ"));

    // Nobody at the other room's post: the owner is who to go to.
    await service.setSecretary({ employeeId: null, room: "atelier" });
    assert.match(await briefOf(mina.id), / {2}- 「工房」の秘書: まだいません/u);
  } finally {
    await cleanup();
  }
});

test("a company whose only room is the default one is told nothing of rooms", async () => {
  const { service, store, bridge, mina, cleanup } = await twoRooms();
  try {
    bridge.release();
    await store.saveRooms({
      version: 1,
      rooms: [{ id: "main", name: "オフィス" }],
    });
    await service.talk(mina.id, { text: "おはよう" });
    await service.idle();
    const brief = await readFile(
      join(store.roomOf(mina.id), "CLAUDE.md"),
      "utf8",
    );
    assert.ok(!brief.includes("# あなたの部屋"));
    assert.ok(!brief.includes("ほかの部屋"));
  } finally {
    await cleanup();
  }
});

// ------------------------------- rooms made, named and removed (CO-180)

/** A company as every one is today: no rooms.json, two people, a team. */
async function oneRoom() {
  const dir = await mkdtemp(join(tmpdir(), "openceo-making-rooms-"));
  const store = new CompanyStore(dir, "default");
  const service = new CompanyService({
    store,
    bridge: new OpenBridge(),
    constitution: null,
    settleMs: 1,
  });
  const hire = (name: string) =>
    store.hire({
      name,
      look: "look-a",
      agency: "anthropic-plan",
      tool: "claude-code",
      model: "",
      effort: "",
    });
  const sora = await hire("ソラ");
  const mina = await hire("ミナ");
  await store.setSecretary(sora.id);
  await store.saveSettings({ roomExtra: 1 });
  await store.saveLayout({ terminal: { x: 6, y: 12 } });
  return {
    root: join(dir, "companies", "default"),
    store,
    service,
    sora,
    mina,
    cleanup: async () => {
      await service.idle();
      await rm(dir, GONE);
    },
  };
}

test("the first room made leaves the company's own room as it is, and a copy of it", async () => {
  const { root, store, service, sora, mina, cleanup } = await oneRoom();
  try {
    const before = await service.view();
    const made = await service.makeRoom({ name: "  もの  づくり " });
    assert.deepEqual(
      made.rooms.map(({ id, name, secretary, extra, layout }) => ({
        id,
        name,
        secretary,
        extra,
        layout,
      })),
      [
        {
          id: "main",
          name: "オフィス",
          secretary: sora.id,
          extra: 1,
          layout: { terminal: { x: 6, y: 12 } },
        },
        {
          id: made.id,
          name: "もの づくり",
          secretary: undefined,
          extra: 0,
          layout: {},
        },
      ],
    );
    // The default room's secretary and length are kept where they were.
    assert.deepEqual(
      JSON.parse(await readFile(join(root, "rooms.json"), "utf8")),
      {
        version: 1,
        rooms: [
          { id: "main", name: "オフィス" },
          { id: made.id, name: "もの づくり" },
        ],
      },
    );
    const view = await service.view();
    assert.deepEqual(view.rooms, made.rooms);
    assert.deepEqual(view.layout, before.layout);
    assert.equal(view.secretary, sora.id);
    assert.deepEqual(
      view.employees.map((one) => one.room),
      ["main", "main"],
    );

    // What it was, to go back to.
    const copies = await readdir(join(root, "backups"));
    assert.equal(copies.length, 1);
    assert.match(copies[0]!, /^before-rooms-\d{4}-/u);
    const copy = async (...file: string[]): Promise<unknown> =>
      JSON.parse(
        await readFile(join(root, "backups", copies[0]!, ...file), "utf8"),
      ) as unknown;
    assert.deepEqual(await copy("settings.json"), { roomExtra: 1 });
    assert.equal(
      ((await copy("organization.json")) as { secretary: string }).secretary,
      sora.id,
    );
    assert.equal(
      (
        (await copy("employees", mina.id, "profile.json")) as {
          name: string;
        }
      ).name,
      "ミナ",
    );

    // A second room takes no second copy.
    const other = await service.makeRoom({ name: "工房" });
    assert.equal(other.rooms.length, 3);
    assert.equal((await readdir(join(root, "backups"))).length, 1);
    const log = (await store.companyLog()).map((one) => one.text);
    assert.ok(log.includes("（部屋「もの づくり」ができました）"));
  } finally {
    await cleanup();
  }
});

test("a room's name is one nobody could take for another", async () => {
  const { service, cleanup } = await oneRoom();
  try {
    for (const name of ["", "   ", "あ".repeat(21), 3, undefined]) {
      await assert.rejects(service.makeRoom({ name }), /20 文字まで/u);
    }
    for (const name of ["オフィス", "ロビー", " ロビー "]) {
      await assert.rejects(service.makeRoom({ name }), /もう使われています/u);
    }
    const { id } = await service.makeRoom({ name: "工房" });
    await assert.rejects(
      service.renameRoom("main", { name: "工房" }),
      /もう使われています/u,
    );
    await assert.rejects(
      service.renameRoom("nowhere", { name: "別室" }),
      /見つかりません/u,
    );
    const names = async () =>
      (await service.view()).rooms?.map((one) => one.name);
    await service.renameRoom("main", { name: "本社" });
    await service.renameRoom(id!, { name: "木工の部屋" });
    // Its own name again is no change and no error.
    await service.renameRoom(id!, { name: "木工の部屋" });
    assert.deepEqual(await names(), ["本社", "木工の部屋"]);

    for (let n = 2; n < 12; n += 1)
      await service.makeRoom({ name: `部屋${String(n)}` });
    await assert.rejects(
      service.makeRoom({ name: "十三番目" }),
      /12 部屋まで/u,
    );
  } finally {
    await cleanup();
  }
});

test("only an empty room is removed, and the company is then its one room again", async () => {
  const { service, store, mina, cleanup } = await oneRoom();
  try {
    const before = await service.view();
    const { id } = await service.makeRoom({ name: "工房" });
    const remove = (room: string) =>
      service.removeRoom(room, { confirm: true });
    await assert.rejects(service.removeRoom(id!, {}), /確かめてから/u);
    await assert.rejects(remove("main"), /はじめの部屋なので/u);
    await assert.rejects(remove("nowhere"), /見つかりません/u);

    await service.moveToRoom(mina.id, { room: id });
    await store.saveTeams({
      version: 1,
      updatedAt: "2026-12-19T00:00:00.000Z",
      teams: [
        {
          id: "team-1",
          name: "木工チーム",
          about: "",
          members: [mina.id],
          leaders: [mina.id],
          room: id!,
        },
      ],
    });
    await assert.rejects(remove(id!), /社員 1人・チーム 1つ が残っている/u);
    await service.moveToRoom(mina.id, { room: "main" });
    await assert.rejects(remove(id!), /チーム 1つ が残っている/u);
    await store.saveTeams({
      version: 1,
      updatedAt: "2026-12-19T00:01:00.000Z",
      teams: [],
    });
    const left = await remove(id!);
    assert.deepEqual(
      left.rooms.map((one) => one.id),
      ["main"],
    );

    // As it was before any room was made.
    const after = await service.view();
    assert.deepEqual(Object.keys(after).sort(), Object.keys(before).sort());
    assert.deepEqual(
      after.employees.map((one) => [one.name, one.room]),
      before.employees.map((one) => [one.name, undefined]),
    );
    assert.deepEqual(after.layout, before.layout);
    const log = (await store.companyLog()).map((one) => one.text);
    assert.ok(log.includes("（部屋「工房」をなくしました）"));

    // Its id is not given to the next one.
    assert.notEqual((await service.makeRoom({ name: "工房" })).id, id);
  } finally {
    await cleanup();
  }
});

test("two rooms made at once are both kept, and a broken list is not written over", async () => {
  const { root, service, cleanup } = await oneRoom();
  try {
    await Promise.all([
      service.makeRoom({ name: "工房" }),
      service.makeRoom({ name: "別室" }),
    ]);
    assert.equal((await service.view()).rooms?.length, 3);
    // The same name asked for twice at once is one room.
    const both = await Promise.allSettled([
      service.makeRoom({ name: "倉庫" }),
      service.makeRoom({ name: "倉庫" }),
    ]);
    assert.deepEqual(both.map((one) => one.status).sort(), [
      "fulfilled",
      "rejected",
    ]);
    await writeFile(join(root, "rooms.json"), "{", "utf8");
    await assert.rejects(service.makeRoom({ name: "離れ" }), /読めないので/u);
    assert.equal(await readFile(join(root, "rooms.json"), "utf8"), "{");
  } finally {
    await cleanup();
  }
});

test("the child's room makes, names and removes no rooms", async () => {
  const dir = await mkdtemp(join(tmpdir(), "openceo-child-rooms-"));
  const service = new CompanyService({
    store: new CompanyStore(dir, "default"),
    bridge: new OpenBridge(),
    constitution: null,
    settleMs: 1,
    child: true,
  });
  try {
    for (const asked of [
      service.makeRoom({ name: "工房" }),
      service.renameRoom("main", { name: "工房" }),
      service.removeRoom("main", { confirm: true }),
    ]) {
      await assert.rejects(asked, /その操作はできません/u);
    }
  } finally {
    await service.idle();
    await rm(dir, GONE);
  }
});
