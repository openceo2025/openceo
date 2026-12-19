import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import type { BridgePort } from "./bridge.ts";
import { CompanyService } from "./service.ts";
import { CompanyStore } from "./store.ts";

/**
 * A company of one room, as it is before rooms are told apart (CO-170,
 * ADR 0179).
 *
 * Every company running today has one room and no `rooms.json`. What the
 * office is given for it, and what its files hold, is written down here, so
 * that telling rooms apart changes neither. The people are made up.
 */

/** Mind Atlas, not running: nothing here starts a conversation. */
const silentBridge: BridgePort = {
  capabilities: () => Promise.resolve([]),
  startRun: () => Promise.reject(new Error("no run is started here")),
  follow: () => Promise.resolve(),
  describe: () => Promise.resolve(null),
  resolveApproval: () => Promise.resolve(),
  answerQuestion: () => Promise.resolve(),
  interrupt: () => Promise.resolve(),
};

async function oneRoomCompany() {
  const dir = await mkdtemp(join(tmpdir(), "openceo-one-room-"));
  // A clock that moves a minute at each look, so the order hired is kept.
  let minute = 0;
  const now = () => new Date(Date.UTC(2026, 11, 1, 0, minute++));
  const store = new CompanyStore(dir, "default", now);
  const person = (name: string, look: string) =>
    store.hire({
      name,
      look,
      agency: "anthropic-plan",
      tool: "claude-code",
      model: "",
      effort: "",
    });
  const sora = await person("ソラ", "look-a");
  const mina = await person("ミナ", "look-b");
  const haru = await person("ハル", "look-c");
  await store.setRole(mina.id, {
    title: "開発リーダー",
    mission: "作る",
    reportsTo: "owner",
  });
  await store.setSecretary(sora.id);
  await store.saveSettings({ roomExtra: 1 });
  await store.saveLayout({
    "shelf-docs": { x: 4, y: 12 },
    [`seat:${haru.id}`]: { x: 5, y: 30 },
  });
  await store.saveTeams({
    version: 1,
    updatedAt: "2026-12-01T00:00:00.000Z",
    teams: [
      {
        id: "team-1",
        name: "開発チーム",
        about: "作るチーム",
        members: [mina.id, haru.id],
        leaders: [mina.id],
      },
    ],
  });
  const service = new CompanyService({
    store,
    bridge: silentBridge,
    constitution: null,
    settleMs: 1,
    now,
  });
  return {
    dir,
    store,
    service,
    sora,
    mina,
    haru,
    cleanup: () => rm(dir, { recursive: true, force: true }),
  };
}

test("one room: the view the office draws is what it always was (CO-170)", async () => {
  const { service, sora, mina, haru, cleanup } = await oneRoomCompany();
  try {
    const view = await service.view();
    // Nothing is added for a company with one room: not a list of rooms, not
    // a mark on anybody.
    assert.deepEqual(Object.keys(view).sort(), [
      "accountHolds",
      "assignments",
      "attention",
      "bridge",
      "decisions",
      "defaulted",
      "employees",
      "foundations",
      "generatedAt",
      "health",
      "kept",
      "layout",
      "name",
      "openProposals",
      "pages",
      "projects",
      "retrospectiveAuto",
      "roomExtra",
      "schedules",
      "secretary",
      "sorting",
      "teams",
      "timeZone",
    ]);
    for (const one of view.employees) {
      assert.deepEqual(Object.keys(one).sort(), [
        "access",
        "agency",
        "agencyLabel",
        "approval",
        "doing",
        "effort",
        "fallen",
        "hiredAt",
        "id",
        "lastTurn",
        "look",
        "memoryCount",
        "model",
        "modelInUse",
        "name",
        "pending",
        "questions",
        "reachable",
        "reason",
        "recentSteps",
        "role",
        "scheduleDigests",
        "state",
        "tokens",
        "tool",
        "toolLabel",
      ]);
    }
    // Everybody in the order hired, which is the order of their seats.
    assert.deepEqual(
      view.employees.map(({ id, name, role }) => [id, name, role?.title]),
      [
        [sora.id, "ソラ", "秘書"],
        [mina.id, "ミナ", "開発リーダー"],
        [haru.id, "ハル", undefined],
      ],
    );
    assert.equal(view.secretary, sora.id);
    assert.equal(view.roomExtra, 1);
    assert.deepEqual(view.layout, {
      "shelf-docs": { x: 4, y: 12 },
      [`seat:${haru.id}`]: { x: 5, y: 30 },
    });
    assert.deepEqual(
      view.teams?.map(({ id, name, members }) => ({ id, name, members })),
      [{ id: "team-1", name: "開発チーム", members: [mina.id, haru.id] }],
    );
  } finally {
    await cleanup();
  }
});

test("one room: the files keep their names and their shape (CO-170)", async () => {
  const { dir, store, service, sora, mina, cleanup } = await oneRoomCompany();
  try {
    const { readFile, readdir } = await import("node:fs/promises");
    const root = join(dir, "companies", "default");
    const read = async (file: string): Promise<unknown> =>
      JSON.parse(await readFile(join(root, file), "utf8")) as unknown;
    // Through the owner's doors, not the store's.
    await service.moveFurniture({ key: "terminal", x: 6, y: 12 });
    await service.setSecretary({ employeeId: mina.id });
    await service.setRoomSize({ extra: 2 });
    const layout = (await read("layout.json")) as {
      moved: Record<string, unknown>;
    };
    assert.deepEqual(layout.moved["terminal"], { x: 6, y: 12 });
    assert.equal(
      ((await read("organization.json")) as { secretary: string }).secretary,
      mina.id,
    );
    assert.deepEqual(await read("settings.json"), { roomExtra: 2 });
    assert.deepEqual(Object.keys((await store.employee(sora.id))!).sort(), [
      "agency",
      "effort",
      "hiredAt",
      "id",
      "look",
      "model",
      "name",
      "tool",
    ]);
    const files = await readdir(root);
    assert.equal(files.includes("rooms.json"), false);
    assert.equal(files.includes("layouts"), false);
  } finally {
    await cleanup();
  }
});

test("one room: how many fit, and when it may be made shorter, count everybody (CO-170)", async () => {
  const { store, service, haru, cleanup } = await oneRoomCompany();
  try {
    // Somebody's seat stands in the added rows.
    await assert.rejects(
      service.setRoomSize({ extra: 0 }),
      /机をそのエリアからなくしてください/u,
    );
    await service.moveFurniture({ key: `seat:${haru.id}`, x: null, y: null });
    assert.deepEqual(await service.setRoomSize({ extra: 0 }), { roomExtra: 0 });
    for (let n = 3; n < 50; n += 1) {
      await store.hire({
        name: `社員${String(n)}`,
        look: "look-a",
        agency: "anthropic-plan",
        tool: "claude-code",
        model: "",
        effort: "",
      });
    }
    await assert.rejects(
      service.hire({
        name: "五十一人目",
        look: "look-a",
        agency: "anthropic-plan",
        tool: "claude-code",
      }),
      /同時に雇えるのは 50 人まで/u,
    );
  } finally {
    await cleanup();
  }
});
