import assert from "node:assert/strict";
import test from "node:test";
import { MemoryRecords } from "./records.ts";
import { CompanyService } from "./service.ts";
import { RecordedBridge } from "./recorded.ts";
import { BUILT_IN_RECORDINGS } from "./recordings.ts";

for (const native of [false, true])
  test(
    "one display read per shared record, even with reservations and empty outside histories (native " +
      String(native) +
      ")",
    async (t) => {
      const at = "2026-01-01T00:00:00.000Z",
        now = () => new Date(at);
      const store = new MemoryRecords(now);
      const bridge = new RecordedBridge({
        recordings: BUILT_IN_RECORDINGS,
        pace: 0,
      });
      const service = new CompanyService({
        store,
        bridge,
        constitution: "fake",
        manualConversations: true,
        now,
      });
      const project = await store.addProject({
        name: "shared",
        folder: "/preview/shared",
        atlasCard: "",
      });
      await store.setProjectOneAtATime(project.id, true);
      const people = [];
      for (let i = 0; i < 34; i++) {
        const p = await store.hire({
          name: "worker" + i,
          look: "look-a",
          agency:
            i === 32 ? "chatgpt-dot" : i === 33 ? "claude-duet" : "openai-plan",
          tool: i < 32 ? "codex" : "outside",
          model: "",
          effort: "",
          ...(i < 32 ? {} : { mailbox: "example" }),
        });
        people.push(p);
        await store.remember(p.id, { kind: "note", text: "memo" });
        if (i < 32)
          for (let j = 0; j < 40; j++)
            await store.saveTurn({
              id: "history-" + i + "-" + j,
              employeeId: p.id,
              status: "completed",
              runId: null,
              startedAt: new Date(
                Date.parse(at) - (41 - j) * 1000,
              ).toISOString(),
              finishedAt: at,
              said: "question " + j,
              reply: "reply " + j,
              error: "",
            });
      }
      const worker = people[0]!,
        waiting = people[1]!,
        outside = people[32]!;
      const current = {
        id: "working",
        employeeId: worker.id,
        runId: null,
        status: "starting" as const,
        startedAt: at,
        finishedAt: null,
        said: "working",
        reply: "",
        error: "",
      };
      await store.saveTurn(current);
      await store.saveFoundations({
        holds: [
          {
            employeeId: worker.id,
            turnId: current.id,
            projectId: project.id,
            at,
          },
        ],
        waits: [{ employeeId: waiting.id, projectId: project.id, at }],
      });
      await store.saveWaitNotes(
        Object.fromEntries(
          people
            .slice(0, 15)
            .map((p) => [
              p.id,
              { at, what: "memo", ownerAction: false, nextCheck: "" },
            ]),
        ),
      );
      await store.saveSchedules(
        people.slice(0, 12).map((p, i) => ({
          id: "schedule-" + i,
          employeeId: p.id,
          at: "2027-01-01T00:00:00.000Z",
          by: "owner" as const,
          text: "fake " + i,
          createdAt: at,
          projectId: project.id,
        })),
      );
      const notices = people.slice(0, 10).map((p, i) => ({
        id: "notice-" + i,
        to: p.id,
        turnId: "history-" + (i + 1) + "-39",
        tries: 0,
        notBefore: "2027-01-01T00:00:00.000Z",
      }));
      await store.saveNotices(notices);
      await service.setConversations({ on: native });
      const reads = [
        "employees",
        "turnsByEmployee",
        "organization",
        "settings",
        "onLeave",
        "seenTurns",
        "pages",
        "access",
        "modelsInUse",
        "queue",
        "notices",
        "schedules",
        "projects",
        "foundations",
        "waitNotes",
        "improvements",
      ] as const;
      const shared = reads.map((k) => ({ k, spy: t.mock.method(store, k) }));
      const extra = (
        ["turn", "turnsOf", "latestTurn", "latestTurns"] as const
      ).map((k) => t.mock.method(store, k));
      const records = t.mock.method(store, "companyRecord");
      const [first, second] = await Promise.all([
        service.view(),
        service.view(),
        service.view(),
        service.attentionCalls(),
      ]);
      assert.deepEqual(first, second);
      assert.notEqual(first.employees[0], second.employees[0]);
      for (const { k, spy } of shared) assert.equal(spy.mock.callCount(), 1, k);
      for (const spy of extra) assert.equal(spy.mock.callCount(), 0);
      for (const key of ["conversations", "autonomy", "decisions"])
        assert.equal(
          records.mock.calls.filter((x) => x.arguments[0] === key).length,
          1,
          key,
        );
      assert.equal(first.employees.length, 34);
      assert.equal(first.schedules?.length, 12);
      assert.ok(first.schedules?.every((s) => s.project === project.name));
      const all = first.employees.flatMap((p) => p.pending ?? []);
      assert.equal(all.filter((x) => x.kind === "waiting").length, 15);
      assert.equal(all.filter((x) => x.kind === "schedule").length, 12);
      assert.deepEqual(
        all.filter((x) => x.kind === "result"),
        people.slice(1, 11).map((p) => ({ kind: "result", who: p.name })),
      );
      assert.deepEqual(
        all.find((x) => x.kind === "foundation"),
        { kind: "foundation", project: "shared", who: worker.name },
      );
      assert.ok(first.employees.every((p) => p.memoryCount === 1));
      assert.equal(
        first.employees[32]!.mailbox,
        native ? undefined : "example",
      );
      assert.equal(first.employees[33]!.lastTurn, null);
      assert.deepEqual(await service.view(), first);
      for (const { k, spy } of shared) assert.equal(spy.mock.callCount(), 2, k);
      assert.deepEqual(await store.notices(), notices);
      await store.setLeave(outside.id, true);
      await store.saveNotices([]);
      await store.saveWaitNotes({});
      await store.saveSchedules([]);
      await store.saveTurn({
        ...current,
        status: "completed",
        finishedAt: at,
        reply: "done",
      });
      const next = await service.view();
      assert.equal(next.employees[32]!.reachable, false);
      assert.equal(next.employees[0]!.lastTurn?.reply, "done");
      assert.deepEqual(
        next.employees.flatMap((x) => x.pending ?? []),
        [{ kind: "foundation", project: "shared", who: "" }],
      );
      assert.equal(next.schedules?.length, 0);
      assert.equal(bridge.started.length, 0);
    },
  );

test("a later view waits for a fresh read, independent lists scan once each and failures are not cached", async (t) => {
  const store = new MemoryRecords();
  const service = new CompanyService({
    store,
    constitution: "fake",
    bridge: new RecordedBridge({ recordings: BUILT_IN_RECORDINGS, pace: 0 }),
  });
  for (let i = 0; i < 8; i++)
    await store.hire({
      name: "fake" + i,
      look: "look-a",
      agency: "openai-plan",
      tool: "codex",
      effort: "",
      model: "",
    });
  const scans = t.mock.method(store, "turnsByEmployee");
  const begin = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>();
  const employees = store.employees.bind(store);
  const spy = t.mock.method(store, "employees");
  spy.mock.mockImplementationOnce(async () => {
    const result = await employees();
    begin.resolve();
    await release.promise;
    return result;
  });
  const old = service.view();
  await begin.promise;
  await store.hire({
    name: "added",
    look: "look-b",
    agency: "openai-plan",
    tool: "codex",
    effort: "",
    model: "",
  });
  const newer = Promise.all([service.view(), service.view()]);
  release.resolve();
  assert.equal((await old).employees.length, 8);
  for (const v of await newer) assert.equal(v.employees.length, 9);
  assert.equal(scans.mock.callCount(), 2);
  await Promise.all([
    service.requestsView(),
    service.requestsView(),
    service.scheduleRunsView(),
    service.scheduleRunsView(),
  ]);
  assert.equal(scans.mock.callCount(), 4);
  scans.mock.mockImplementationOnce(async () => {
    throw Error("synthetic");
  });
  await assert.rejects(service.view(), /synthetic/u);
  assert.equal((await service.view()).employees.length, 9);
});
