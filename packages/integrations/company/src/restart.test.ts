import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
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
import type { RestartPort } from "./restart.ts";
import { CompanyService, ServiceRefusal } from "./service.ts";
import { CompanyStore } from "./store.ts";
import type { TurnView } from "./types.ts";

/**
 * A booked restart (ADR 0150).
 *
 * Fixed here: nothing restarts while anybody works; nothing starts by itself
 * while it is booked; a run stopped on the owner's approval is set aside and
 * carried on after the restart; and the booking is the owner's to take back.
 * Nothing here restarts anything: the restart is a fake that counts.
 */

/**
 * Runs that either wait for the owner's approval until interrupted, or
 * work until released, or answer at once, by what each run was told.
 */
class RestartBridge implements BridgePort {
  started: StartRunRequest[] = [];
  interrupted: string[] = [];
  decisions: string[] = [];
  private readonly wakers = new Map<string, () => void>();
  private readonly ended = new Map<string, string>();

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

  private kindOf(runId: string): "ask" | "work" | "answer" {
    const prompt = this.started[Number(runId.slice(4)) - 1]?.prompt ?? "";
    if (prompt.includes("許可がいる")) return "ask";
    if (prompt.includes("長い仕事")) return "work";
    return "answer";
  }

  async follow(
    runId: string,
    onEvent: (event: RunEvent) => Promise<void> | void,
  ): Promise<void> {
    const kind = this.kindOf(runId);
    if (kind === "ask") {
      await onEvent({
        kind: "approval_requested",
        requestId: `req-${runId}`,
        category: "command",
        toolName: "Bash",
        command: "npm publish",
        cwd: "C:/work/veg",
        changes: [],
        reason: "公開したい",
        sequence: 1,
      } as unknown as RunEvent);
    }
    if (kind !== "answer" && !this.ended.has(runId)) {
      await new Promise<void>((resolve) => {
        this.wakers.set(runId, resolve);
      });
    }
    const how = this.ended.get(runId) ?? "completed";
    if (how === "completed") {
      await onEvent({
        kind: "message_completed",
        text: "終わりました。",
        sequence: 2,
      } as RunEvent);
    }
    await onEvent({
      kind: "lifecycle",
      status: how,
      sequence: 3,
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
      session: {
        provider: "claude",
        threadId: "",
        sessionId: `session-${runId}`,
      },
    };
  }

  async resolveApproval(
    runId: string,
    requestId: string,
    decision: string,
  ): Promise<void> {
    this.decisions.push(`${requestId}:${decision}`);
    this.ended.set(runId, "completed");
    this.wakers.get(runId)?.();
  }

  async answerQuestion(): Promise<void> {}

  async interrupt(runId: string): Promise<void> {
    this.interrupted.push(runId);
    this.ended.set(runId, "interrupted");
    this.wakers.get(runId)?.();
  }

  /** Lets a working run finish. */
  finish(runId: string): void {
    this.ended.set(runId, "completed");
    this.wakers.get(runId)?.();
  }
}

/** A restart that only counts, failing when told to. */
function fakeRestart(fail = false): RestartPort & { count: number } {
  const port = {
    count: 0,
    restart: async () => {
      port.count += 1;
      if (fail) throw new Error("restart-company.ps1 exited with 1");
    },
  };
  return port;
}

const hireSora = {
  name: "ソラ",
  look: "look-a",
  agency: "anthropic-plan",
  tool: "claude-code",
};
const hireMina = { ...hireSora, name: "ミナ" };

async function restartCompany(
  options: {
    restarter?: RestartPort | null;
    now?: () => Date;
    dir?: string;
  } = {},
) {
  const dir =
    options.dir ?? (await mkdtemp(join(tmpdir(), "openceo-restart-")));
  const bridge = new RestartBridge();
  const store = new CompanyStore(dir);
  const service = new CompanyService({
    store,
    bridge,
    constitution: null,
    settleMs: 1,
    stopGraceMs: 500,
    runProcesses: { find: async () => [], end: async () => 0 },
    restarter:
      options.restarter === undefined ? fakeRestart() : options.restarter,
    ...(options.now ? { now: options.now } : {}),
  });
  return {
    dir,
    bridge,
    store,
    service,
    cleanup: () => rm(dir, { recursive: true, force: true }),
  };
}

/** Waits until something is true, a little at a time. */
async function until(check: () => Promise<boolean>): Promise<void> {
  for (let tries = 0; tries < 300; tries += 1) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("it never happened");
}

const running = (service: CompanyService, id: string) => async () =>
  (await service.turn(id)).status === "running";

test("the owner books a restart, and takes it back; nobody else can, and nothing restarts meanwhile (ADR 0150)", async () => {
  const restart = fakeRestart();
  const { service, store, cleanup } = await restartCompany({
    restarter: restart,
  });
  try {
    assert.deepEqual((await service.view()).restart, { reserved: false });
    await assert.rejects(service.reserveRestart({ on: "yes" }));
    assert.deepEqual(await service.reserveRestart({ on: true }), {
      reserved: true,
    });
    assert.ok((await store.settings()).restartReservedAt);
    assert.deepEqual((await service.view()).restart, { reserved: true });
    assert.deepEqual(await service.reserveRestart({ on: false }), {
      reserved: false,
    });
    assert.equal((await store.settings()).restartReservedAt, undefined);
    assert.equal(await service.checkRestart(), "none");
    assert.equal(restart.count, 0);
    const log = (await service.conversation()).map((one) => one.text);
    assert.ok(log.some((text) => text.includes("再起動を予約しました")));
    assert.ok(log.some((text) => text.includes("予約を取り消しました")));
  } finally {
    await cleanup();
  }
  // Where OpenCEO cannot restart itself, there is nothing to book.
  const nowhere = await restartCompany({ restarter: null });
  try {
    assert.equal((await nowhere.service.view()).restart, undefined);
    await assert.rejects(
      nowhere.service.reserveRestart({ on: true }),
      (error: unknown) =>
        error instanceof ServiceRefusal &&
        /再起動できません/u.test(error.message),
    );
  } finally {
    await nowhere.cleanup();
  }
});

test("a booked restart waits while anybody works, holds what would start by itself, and restarts once their hands stop (ADR 0150)", async () => {
  const restart = fakeRestart();
  const clock = { now: new Date("2026-12-06T03:00:00.000Z") };
  const { bridge, service, store, cleanup } = await restartCompany({
    restarter: restart,
    now: () => clock.now,
  });
  try {
    const sora = await service.hire(hireSora);
    const mina = await service.hire(hireMina);
    const work = await service.talk(sora.id, { text: "長い仕事をして" });
    await until(running(service, work.turn.id));
    await service.reserveRestart({ on: true });
    assert.equal(await service.checkRestart(), "waiting");
    assert.equal(restart.count, 0);
    // A schedule that comes due waits for after the restart.
    await store.saveSchedules([
      {
        id: "s1",
        employeeId: sora.id,
        at: "2026-12-06T03:01:00.000Z",
        text: "日報を書いて",
        by: "owner",
        createdAt: "2026-12-06T02:00:00.000Z",
      },
    ]);
    clock.now = new Date("2026-12-06T03:02:00.000Z");
    assert.equal(await service.runDueSchedules(), 0);
    assert.equal((await store.schedules()).length, 1);
    // The work ends: everybody's hands are still, and it restarts.
    bridge.finish("run-0001");
    await work.done;
    assert.equal(await service.checkRestart(), "restarting");
    assert.equal(restart.count, 1);
    assert.equal((await store.settings()).restartReservedAt, undefined);
    assert.deepEqual((await service.view()).restart, { reserved: true });
    // Asked again, it does not restart twice.
    assert.equal(await service.checkRestart(), "restarting");
    assert.equal(restart.count, 1);
    // Nothing is started while it restarts.
    await assert.rejects(
      service.talk(mina.id, { text: "こんにちは" }),
      /再起動しています/u,
    );
    const log = (await service.conversation()).map((one) => one.text);
    assert.ok(
      log.some((text) => text.includes("予約どおり OpenCEO を再起動します")),
    );
  } finally {
    await cleanup();
  }
});

test("a run waiting for the owner's approval is set aside for the restart, and carried on after it (ADR 0150)", async () => {
  const restart = fakeRestart();
  const clock = { now: new Date("2026-12-06T03:00:00.000Z") };
  const first = await restartCompany({
    restarter: restart,
    now: () => clock.now,
  });
  try {
    const sora = await first.service.hire(hireSora);
    const asked = await first.service.talk(sora.id, {
      text: "許可がいる公開をして",
    });
    await until(
      async () =>
        (await first.service.view()).employees[0]?.approval !== null &&
        (await first.service.view()).employees[0]?.approval !== undefined,
    );
    await first.service.reserveRestart({ on: true });
    // Waiting for the owner is not working: the moment has come.
    assert.equal(await first.service.checkRestart(), "restarting");
    await asked.done;
    assert.equal(restart.count, 1);
    assert.deepEqual(first.bridge.interrupted, ["run-0001"]);
    assert.deepEqual(first.bridge.decisions, []);
    const parked: TurnView = await first.service.turn(asked.turn.id);
    assert.equal(parked.status, "failed");
    assert.match(parked.error, /再起動のため/u);
    assert.equal((await first.service.view()).employees[0]?.approval, null);
    const [resume] = await first.store.schedules();
    assert.ok(resume);
    assert.equal(resume.resume?.turnId, asked.turn.id);
    assert.equal(resume.at, "2026-12-06T03:02:00.000Z");
    assert.match(resume.text, /再起動するため/u);
    assert.match(resume.text, /許可がいる公開をして/u);
    assert.match(resume.text, /もう一度許可を求めて/u);
  } catch (error) {
    await first.cleanup();
    throw error;
  }
  // After the restart: the same records, a new process.
  clock.now = new Date("2026-12-06T03:03:00.000Z");
  const second = await restartCompany({
    restarter: fakeRestart(),
    now: () => clock.now,
    dir: first.dir,
  });
  try {
    assert.equal((await second.store.settings()).restartReservedAt, undefined);
    assert.equal(await second.service.runDueSchedules(), 1);
    const sora = (await second.store.employees())[0]!;
    await until(async () => {
      const latest = await second.store.latestTurn(sora.id);
      return latest !== null && latest.status !== "starting";
    });
    const carried = (await second.store.latestTurn(sora.id))!;
    assert.equal(carried.resumeOf !== undefined, true);
    assert.match(carried.said, /再起動するため/u);
    // It asks for the approval again, and the owner answers it now.
    await until(async () =>
      Boolean((await second.service.view()).employees[0]?.approval),
    );
    const again = (await second.service.view()).employees[0]!.approval!;
    await second.service.decide({
      requestId: again.requestId,
      fingerprint: again.fingerprint,
      decision: "allow",
    });
    await until(
      async () =>
        (await second.service.turn(carried.id)).status === "completed",
    );
    assert.deepEqual(second.bridge.decisions, ["req-run-0001:allow"]);
    // A completed turn can still be recording notices. Let that work
    // finish before removing the isolated company (ADR 0192).
    await second.service.idle();
  } finally {
    await second.cleanup();
  }
});

test("a restart that cannot be handed over says so, and what was set aside carries on here (ADR 0150)", async () => {
  const restart = fakeRestart(true);
  const { service, store, cleanup } = await restartCompany({
    restarter: restart,
  });
  try {
    await service.hire(hireSora);
    await service.reserveRestart({ on: true });
    assert.equal(await service.checkRestart(), "none");
    assert.equal(restart.count, 1);
    assert.equal((await store.settings()).restartReservedAt, undefined);
    assert.deepEqual((await service.view()).restart, { reserved: false });
    const log = (await service.conversation()).map((one) => one.text);
    assert.ok(log.some((text) => text.includes("再起動できませんでした")));
  } finally {
    await cleanup();
  }
});

test("a restart booked before OpenCEO started again is taken as done, not done twice (ADR 0155)", async () => {
  const restart = fakeRestart();
  const clock = { now: new Date("2026-12-14T02:59:00.000Z") };
  const { service, store, cleanup } = await restartCompany({
    restarter: restart,
    now: () => clock.now,
  });
  try {
    // Booked the evening before; the PC restarted, and OpenCEO with it.
    await store.saveSettings({
      ...(await store.settings()),
      restartReservedAt: "2026-12-13T11:42:14.000Z",
    });
    // Nothing is held for it meanwhile.
    assert.equal(await service.runDueSchedules(), 0);
    assert.equal(await service.checkRestart(), "none");
    assert.equal(restart.count, 0);
    assert.equal((await store.settings()).restartReservedAt, undefined);
    const log = (await service.conversation()).map((one) => one.text);
    assert.ok(log.some((text) => text.includes("済んだものとして外しました")));
    // One booked now is still the owner's booking, and is done.
    clock.now = new Date("2026-12-14T03:10:00.000Z");
    await service.reserveRestart({ on: true });
    assert.equal(await service.checkRestart(), "restarting");
    assert.equal(restart.count, 1);
  } finally {
    await cleanup();
  }
});

test("past the restart's deadline, work still going is set aside and carried on after it; a run on a shared foundation is waited for (ADR 0164)", async () => {
  const restart = fakeRestart();
  const clock = { now: new Date("2026-12-14T03:00:00.000Z") };
  const { bridge, service, store, cleanup } = await restartCompany({
    restarter: restart,
    now: () => clock.now,
  });
  try {
    const sora = await service.hire(hireSora);
    const mina = await service.hire(hireMina);
    const work = await service.talk(sora.id, { text: "長い仕事をして" });
    await until(running(service, work.turn.id));
    const pc = await service.talk(mina.id, {
      text: "長い仕事でマウスを動かして",
    });
    await until(running(service, pc.turn.id));
    // ミナ holds the PC's mouse: stopping her midway is not safe.
    await store.saveFoundations({
      holds: [
        {
          projectId: "r10",
          employeeId: mina.id,
          turnId: pc.turn.id,
          at: "2026-12-14T03:00:00.000Z",
        },
      ],
      waits: [],
    });
    await service.reserveRestart({ on: true });
    assert.match(
      (await service.conversation()).at(-1)?.text ?? "",
      /30分たっても終わらない作業は/u,
    );
    // Within the deadline, everybody's work is waited for.
    clock.now = new Date("2026-12-14T03:29:00.000Z");
    assert.equal(await service.checkRestart(), "waiting");
    assert.deepEqual(bridge.interrupted, []);
    // Past it, still waiting for ミナ, and nobody is cut meanwhile.
    clock.now = new Date("2026-12-14T03:31:00.000Z");
    assert.equal(await service.checkRestart(), "waiting");
    assert.deepEqual(bridge.interrupted, []);
    // ミナ lets the mouse go and finishes; ソラ's work is set aside.
    await store.saveFoundations({ holds: [], waits: [] });
    bridge.finish("run-0002");
    await pc.done;
    assert.equal(await service.checkRestart(), "restarting");
    await work.done;
    assert.equal(restart.count, 1);
    assert.deepEqual(bridge.interrupted, ["run-0001"]);
    const parked = await service.turn(work.turn.id);
    assert.equal(parked.status, "failed");
    assert.match(parked.error, /作業の途中でいったん止めました/u);
    const [resume] = await store.schedules();
    assert.ok(resume);
    assert.equal(resume.resume?.turnId, work.turn.id);
    assert.match(resume.text, /作業の途中/u);
    assert.match(resume.text, /長い仕事をして/u);
    assert.doesNotMatch(resume.text, /許可を待っていた操作/u);
    const log = (await service.conversation()).map((one) => one.text);
    assert.ok(
      log.some((text) =>
        text.includes("時間内に終わらなかった作業1件は、再起動のあと"),
      ),
    );
  } finally {
    await cleanup();
  }
});
