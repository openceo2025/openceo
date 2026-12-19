import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import type {
  BridgeCapability,
  BridgePort,
  RunDescription,
  RunEvent,
  StartRunRequest,
} from "./bridge.ts";
import { CompanyService } from "./service.ts";
import { CompanyStore } from "./store.ts";

/**
 * CO-139's rest (ADR 0165): a work run past the step cap is cut and carried
 * on in a new run; the owner chooses the Artifact tools per room.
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

/** Work runs use a tool many times, then wait until interrupted or released. */
class StepBridge implements BridgePort {
  started: StartRunRequest[] = [];
  interrupted: string[] = [];
  private readonly wakers = new Map<string, () => void>();
  private readonly ended = new Map<string, string>();

  private readonly steps: number;

  constructor(steps: number) {
    this.steps = steps;
  }

  async capabilities(): Promise<readonly BridgeCapability[]> {
    return [
      {
        provider: "claude",
        route: "claude-stream-json",
        available: true,
        reason: "",
      },
    ];
  }

  async startRun(request: StartRunRequest): Promise<{ runId: string }> {
    this.started.push(request);
    return { runId: `run-${String(this.started.length).padStart(4, "0")}` };
  }

  async follow(
    runId: string,
    onEvent: (event: RunEvent) => Promise<void> | void,
  ): Promise<void> {
    const prompt = this.started[Number(runId.slice(4)) - 1]?.prompt ?? "";
    let sequence = 0;
    if (prompt.includes("直して")) {
      for (let one = 0; one < this.steps; one += 1) {
        // Words between the tools are not steps.
        await onEvent({
          kind: "message_delta",
          delta: "。",
          sequence: (sequence += 1),
        } as RunEvent);
        await onEvent({
          kind: "tool_started",
          tool: "Read",
          detail: {},
          sequence: (sequence += 1),
        } as RunEvent);
        if (this.ended.has(runId)) break;
      }
      if (!this.ended.has(runId))
        await new Promise<void>((resolve) => {
          this.wakers.set(runId, resolve);
        });
    }
    const how = this.ended.get(runId) ?? "completed";
    if (how === "completed")
      await onEvent({
        kind: "message_completed",
        text: "終わりました。",
        sequence: (sequence += 1),
      } as RunEvent);
    await onEvent({
      kind: "lifecycle",
      status: how,
      sequence: sequence + 1,
    } as RunEvent);
  }

  async describe(runId: string): Promise<RunDescription | null> {
    const how = this.ended.get(runId) ?? "completed";
    return {
      runId,
      status: how as RunDescription["status"],
      route: "claude-stream-json",
      text: how === "completed" ? "終わりました。" : "",
      error: "",
      session: { provider: "claude", threadId: "", sessionId: `s-${runId}` },
    };
  }

  async resolveApproval(): Promise<void> {}
  async answerQuestion(): Promise<void> {}

  async interrupt(runId: string): Promise<void> {
    this.interrupted.push(runId);
    this.ended.set(runId, "interrupted");
    this.wakers.get(runId)?.();
  }

  finish(runId: string): void {
    this.ended.set(runId, "completed");
    this.wakers.get(runId)?.();
  }
}

const hireSora = {
  name: "ソラ",
  look: "look-a",
  agency: "anthropic-plan",
  tool: "claude-code",
};

async function company(steps: number, now: () => Date) {
  const dir = await mkdtemp(join(tmpdir(), "openceo-cap-"));
  const bridge = new StepBridge(steps);
  const store = new CompanyStore(dir);
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
    stopGraceMs: 500,
    runProcesses: { find: async () => [], end: async () => 0 },
    workStepCap: 5,
    now,
  });
  return { dir, bridge, store, service };
}

async function until(check: () => Promise<boolean>): Promise<void> {
  // Generous: the whole suite runs at once and the end of a run is
  // written in several steps.
  for (let tries = 0; tries < 3000; tries += 1) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("it never happened");
}

test("a work run past the step cap is cut, and carried on in a new run a minute later; a conversation is not cut (ADR 0165)", async () => {
  const clock = { now: new Date("2026-12-14T06:00:00.000Z") };
  const { dir, bridge, store, service } = await company(50, () => clock.now);
  try {
    const sora = await service.hire(hireSora);
    const project = await store.addProject({
      name: "veg",
      folder: dir,
      atlasCard: "Veg",
    });
    // A conversation that uses a tool many times is never cut.
    const talk = await service.talk(sora.id, { text: "直して（会話）" });
    await until(async () => bridge.started.length === 1);
    await until(
      async () => (await service.turn(talk.turn.id)).status === "running",
    );
    bridge.finish("run-0001");
    await talk.done;
    assert.deepEqual(bridge.interrupted, []);
    // Work in a project: cut at the fifth tool.
    await store.saveSchedules([
      {
        id: "w1",
        employeeId: sora.id,
        at: "2026-12-14T06:00:00.000Z",
        text: "veg のバグを直して",
        by: "owner",
        createdAt: "2026-12-14T05:00:00.000Z",
        projectId: project.id,
        granted: { said: "veg のバグを直して", at: "2026-12-14T05:00:00.000Z" },
      },
    ]);
    // Later than the conversation, so the newest turn is the work's.
    clock.now = new Date("2026-12-14T06:00:30.000Z");
    assert.equal(await service.runDueSchedules(), 1);
    await until(async () => bridge.interrupted.includes("run-0002"));
    const work = (await store.latestTurn(sora.id))!;
    await until(async () => (await service.turn(work.id)).status === "failed");
    const cut = await service.turn(work.id);
    assert.match(cut.error, /仕事の回が長くなったので（道具を5回使いました）/u);
    // The next run is booked just after the cut one is marked ended.
    await until(async () => (await store.schedules()).length === 1);
    const [resume] = await store.schedules();
    assert.ok(resume);
    assert.equal(resume.resume?.turnId, work.id);
    assert.equal(resume.resume?.tries, 1);
    assert.equal(resume.projectId, project.id);
    assert.equal(resume.at, "2026-12-14T06:01:30.000Z");
    assert.match(resume.text, /新しい回で続きを/u);
    assert.match(resume.text, /veg のバグを直して/u);
    assert.match(resume.text, /wip コミット/u);
    // A minute later the new run carries it on, and finishes this time.
    clock.now = new Date("2026-12-14T06:02:00.000Z");
    assert.equal(await service.runDueSchedules(), 1);
    await until(async () => bridge.started.length === 3);
    const carried = (await store.latestTurn(sora.id))!;
    assert.equal(carried.resumeOf, work.id);
    // Cut again at its own fifth tool: counted per run, tries go up.
    await until(async () => bridge.interrupted.includes("run-0003"));
    await until(async () => (await store.schedules()).length === 1);
    assert.equal((await store.schedules())[0]?.resume?.tries, 2);
    assert.match(
      (await store.schedules())[0]?.text ?? "",
      /veg のバグを直して/u,
    );
    // The cut run still writes what was read and the log after booking the
    // next one; the folder goes only once it is done.
    await service.idle();
  } finally {
    await rm(dir, GONE);
  }
});

test("the owner chooses the Artifact tools per room; the room's settings carry it (ADR 0165)", async () => {
  const { dir, bridge, store, service } = await company(0, () => new Date());
  try {
    const sora = await service.hire(hireSora);
    const first = await service.talk(sora.id, { text: "やあ" });
    await first.done;
    const settings = join(store.roomOf(sora.id), ".claude", "settings.json");
    // As before: offered, and nothing written.
    await assert.rejects(readFile(settings, "utf8"));
    let view = await service.permissionsView();
    assert.equal(view.employees[0]?.artifact, "on");
    await assert.rejects(
      service.setPermission(
        { employeeId: sora.id, permission: "artifact", value: "maybe" },
        "PC",
      ),
      /「出す」か「出さない」/u,
    );
    view = await service.setPermission(
      { employeeId: sora.id, permission: "artifact", value: "off" },
      "PC",
    );
    assert.equal(view.employees[0]?.artifact, "off");
    const denied = JSON.parse(await readFile(settings, "utf8")) as {
      permissions: { deny: string[] };
    };
    assert.ok(denied.permissions.deny.includes("Artifact"));
    assert.ok(denied.permissions.deny.includes("ArtifactData"));
    // The next conversation keeps it so.
    const again = await service.talk(sora.id, { text: "もう一度" });
    await again.done;
    assert.ok(
      (
        JSON.parse(await readFile(settings, "utf8")) as typeof denied
      ).permissions.deny.includes("Artifact"),
    );
    await service.setPermission(
      { employeeId: sora.id, permission: "artifact", value: "on" },
      "PC",
    );
    assert.deepEqual(
      (JSON.parse(await readFile(settings, "utf8")) as typeof denied)
        .permissions.deny,
      [],
    );
    assert.match(
      (await store.companyLog()).at(-1)?.text ?? "",
      /Artifact の道具を「出す」にしました/u,
    );
    assert.equal(bridge.interrupted.length, 0);
  } finally {
    await rm(dir, GONE);
  }
});
