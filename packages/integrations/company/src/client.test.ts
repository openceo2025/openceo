import assert from "node:assert/strict";
import test from "node:test";
import { CompanyClient } from "./client.ts";

/** A fetch whose answers are let go by hand, in the order the test says. */
function heldFetch() {
  const calls: Array<{
    url: string;
    method: string;
    answer: (body: unknown) => void;
  }> = [];
  const original = globalThis.fetch;
  globalThis.fetch = ((url: string, init?: { method?: string }) =>
    new Promise((resolve) => {
      calls.push({
        url: String(url),
        method: init?.method ?? "GET",
        answer: (body) =>
          resolve(
            new Response(JSON.stringify(body), {
              status: 200,
              headers: { "content-type": "application/json" },
            }),
          ),
      });
    })) as typeof fetch;
  return { calls, restore: () => (globalThis.fetch = original) };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const officeWith = (state: string, extra: Record<string, unknown> = {}) => ({
  employees: [{ id: "employee-one", state, ...extra }],
});

test("a look asked before words were sent is not shown, and the office asks again at once (11/07)", async () => {
  const fetches = heldFetch();
  const timers: Array<{ run: () => void; ms: number }> = [];
  const shown: string[] = [];
  try {
    const client = new CompanyClient("/api/company");
    const stop = client.watch(
      (view) =>
        shown.push((view.employees[0] as { state: string } | undefined)!.state),
      () => undefined,
      {
        set: (run, ms) => {
          const one = { run, ms };
          timers.push(one);
          return one;
        },
        clear: (handle) => {
          const at = timers.indexOf(handle as (typeof timers)[number]);
          if (at >= 0) timers.splice(at, 1);
        },
      },
    );
    await settle();
    // The first look is on its way when the owner sends words.
    const stale = fetches.calls[0]!;
    const talking = client.talk("employee-one", "やって");
    await settle();
    const talk = fetches.calls[1]!;
    assert.equal(talk.method, "POST");
    talk.answer({ id: "turn-one", status: "starting" });
    await talking;
    // The look from before the words comes back saying they are free.
    stale.answer(officeWith("idle"));
    await settle();
    await settle();
    assert.deepEqual(shown, [], "the stale look is not shown");
    // It is asked again at once, not after five seconds.
    assert.equal(timers.at(-1)?.ms, 0);
    timers.pop()!.run();
    await settle();
    fetches.calls[2]!.answer(officeWith("thinking"));
    await settle();
    await settle();
    assert.deepEqual(shown, ["thinking"]);
    // Busy: the next look comes soon.
    assert.equal(timers.at(-1)?.ms, 1200);
    stop();
  } finally {
    fetches.restore();
  }
});

test("words sent while nobody is being asked ask at once; work about to start is asked about soon (11/07)", async () => {
  const fetches = heldFetch();
  const timers: Array<{ run: () => void; ms: number }> = [];
  const shown: unknown[] = [];
  try {
    const client = new CompanyClient("/api/company");
    const stop = client.watch(
      (view) => shown.push(view.employees[0]),
      () => undefined,
      {
        set: (run, ms) => {
          const one = { run, ms };
          timers.push(one);
          return one;
        },
        clear: (handle) => {
          const at = timers.indexOf(handle as (typeof timers)[number]);
          if (at >= 0) timers.splice(at, 1);
        },
      },
    );
    await settle();
    fetches.calls[0]!.answer(
      officeWith("idle", { startingWork: { what: "記事を書く" } }),
    );
    await settle();
    await settle();
    assert.equal(shown.length, 1);
    // About to start work: soon, not in five seconds.
    assert.equal(timers.length, 1);
    assert.equal(timers[0]!.ms, 1200);
    const talking = client.talk("employee-one", "これも");
    await settle();
    fetches.calls[1]!.answer({ id: "turn-two", status: "starting" });
    await talking;
    await settle();
    // The waiting timer is dropped and a look goes out now.
    assert.equal(timers.length, 0);
    assert.equal(fetches.calls.length, 3);
    assert.equal(fetches.calls[2]!.method, "GET");
    stop();
  } finally {
    fetches.restore();
  }
});

test("a look asked before a room was changed does not put the rooms back (CO-180)", async () => {
  const fetches = heldFetch();
  const timers: Array<{ run: () => void; ms: number }> = [];
  let shown = 0;
  try {
    const client = new CompanyClient("/api/company");
    const stop = client.watch(
      () => (shown += 1),
      () => undefined,
      {
        set: (run, ms) => {
          const one = { run, ms };
          timers.push(one);
          return one;
        },
        clear: () => undefined,
      },
    );
    const changes: (readonly [() => Promise<unknown>, string])[] = [
      [() => client.makeRoom("工房"), "/rooms"],
      [() => client.renameRoom("room-1", "木工"), "/rooms/room-1"],
      [() => client.removeRoom("room-1"), "/rooms/room-1/remove"],
      [() => client.moveToRoom("e1", "main"), "/employees/e1/room"],
    ];
    for (const [change, path] of changes) {
      await settle();
      const look = fetches.calls.at(-1)!;
      assert.equal(look.method, "GET");
      const changing = change();
      await settle();
      const asked = fetches.calls.at(-1)!;
      assert.deepEqual(
        [asked.method, asked.url],
        ["POST", `/api/company${path}`],
      );
      asked.answer({ rooms: [] });
      await changing;
      look.answer(officeWith("idle"));
      await settle();
      await settle();
      assert.equal(shown, 0);
      assert.equal(timers.at(-1)?.ms, 0);
      timers.pop()!.run();
    }
    stop();
  } finally {
    fetches.restore();
  }
});
