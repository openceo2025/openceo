import assert from "node:assert/strict";
import test from "node:test";

import { previewCompany } from "./preview.ts";
import { RECORDED_REPLY } from "./recorded.ts";
import { MemoryRecords } from "./records.ts";
import type { CompanyView } from "./types.ts";

/**
 * The phone preview's company (CO-005).
 *
 * Fixed here: with nothing but the page, hiring and talking go through the
 * real service and come back as a recording that says it is one; a change is
 * shown at once rather than at the next tick; and records live in memory
 * only. Nothing here opens a socket or touches a file (INV-018).
 */

function manualTimer() {
  const pending = new Map<number, () => void>();
  let next = 0;
  return {
    pending,
    set: (run: () => void) => {
      next += 1;
      pending.set(next, run);
      return next;
    },
    clear: (handle: unknown) => void pending.delete(handle as number),
  };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

test("the preview hires and talks with nothing behind it, and says it is a recording", async () => {
  const timer = manualTimer();
  const company = previewCompany({ pace: 0, timer });
  const views: CompanyView[] = [];
  const stop = company.watch(
    (view) => views.push(view),
    (message) => assert.fail(message),
  );
  await settle();
  assert.equal(views.at(-1)?.bridge.mode, "recorded");
  assert.equal(views.at(-1)?.employees.length, 0);

  const sora = await company.hire({
    name: "ソラ",
    look: "look-a",
    agency: "anthropic-plan",
    tool: "claude-code",
  });
  await settle();
  assert.equal(views.at(-1)?.employees.length, 1, "shown without a tick");

  const turn = await company.talk(sora.id, "様子はどう？");
  assert.equal(turn.status, "running");
  await company.idle();
  await settle();
  const after = views.at(-1)?.employees[0];
  assert.equal(after?.lastTurn?.status, "completed");
  assert.equal(after?.lastTurn?.reply, RECORDED_REPLY);
  assert.equal(after?.tokens.totalTokens, 1936);
  const memory = await company.memory(sora.id);
  assert.deepEqual(
    memory.entries.map((one) => one.kind),
    ["note", "owner", "self"],
  );

  stop();
  const count = views.length;
  for (const run of timer.pending.values()) run();
  await settle();
  assert.equal(views.length, count, "nothing is shown after stopping");
  assert.equal(timer.pending.size, 0, "no timer is left behind");
});

test("a refusal comes back as a rejected promise with the owner's words", async () => {
  const company = previewCompany({ pace: 0, timer: manualTimer() });
  await assert.rejects(
    company.hire({
      name: "",
      look: "look-a",
      agency: "anthropic-plan",
      tool: "claude-code",
    }),
    /名前/u,
  );
});

test("records in memory keep the newest turn and the order of hiring", async () => {
  let clock = Date.UTC(2026, 9, 5);
  const records = new MemoryRecords(() => new Date((clock += 1000)));
  const a = await records.hire({
    name: "A",
    look: "look-a",
    agency: "anthropic-plan",
    tool: "claude-code",
    model: "",
    effort: "",
  });
  const b = await records.hire({
    name: "B",
    look: "look-b",
    agency: "openai-plan",
    tool: "codex",
    model: "",
    effort: "",
  });
  assert.deepEqual(
    (await records.employees()).map((one) => one.id),
    [a.id, b.id],
  );
  const base = {
    employeeId: a.id,
    said: "x",
    reply: "",
    error: "",
    finishedAt: null,
    runId: null,
  };
  await records.saveTurn({
    ...base,
    id: "turn-0001",
    status: "completed",
    startedAt: "2026-10-05T00:00:01.000Z",
  });
  await records.saveTurn({
    ...base,
    id: "turn-0002",
    status: "running",
    startedAt: "2026-10-05T00:00:02.000Z",
  });
  assert.equal((await records.latestTurn(a.id))?.id, "turn-0002");
  assert.equal(await records.latestTurn(b.id), null);
  assert.equal((await records.memory(a.id)).length, 0);
});
