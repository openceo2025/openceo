import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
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

async function twoRooms() {
  const dir = await mkdtemp(join(tmpdir(), "openceo-two-rooms-"));
  const store = new CompanyStore(dir);
  const bridge = new OpenBridge();
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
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
      await rm(dir, { recursive: true, force: true });
    },
  };
}

// ------------------------------------------- who is in which room (CO-172)

test("each employee is in one room, and no mark is the default room", async () => {
  const { service, store, sora, mina, rei, cleanup } = await twoRooms();
  try {
    const view = await service.view();
    assert.deepEqual(view.rooms, [
      { id: "main", name: "オフィス" },
      { id: "atelier", name: "工房" },
    ]);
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
