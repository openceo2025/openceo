import assert from "node:assert/strict";
import test from "node:test";
import { sharedSeen } from "./seen-sync.ts";

test("a failed read survives reload and retries only its own ID, idempotently", async () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => {
      values.set(k, v);
    },
    removeItem: (k: string) => {
      values.delete(k);
    },
  };
  const local = new Set<string>();
  const localPort = {
    has: (id: string) => local.has(id),
    add: (id: string) => {
      local.add(id);
    },
  };
  const failed: string[] = [];
  const first = sharedSeen(localPort, storage, async (id) => {
    failed.push(id);
    throw Error("offline");
  });
  first.add("schedule-only");
  await first.flush();
  assert.deepEqual(first.pending(), ["schedule-only"]);
  assert.equal(first.has("answer"), false);
  const accepted = new Set<string>();
  const calls: string[] = [];
  const reloaded = sharedSeen(localPort, storage, async (id) => {
    calls.push(id);
    accepted.add(id);
  });
  await reloaded.flush();
  await reloaded.flush();
  assert.deepEqual(calls, ["schedule-only"]);
  assert.deepEqual(reloaded.pending(), []);
  assert.deepEqual([...accepted], ["schedule-only"]);
  reloaded.add("answer");
  await reloaded.flush();
  assert.deepEqual([...accepted], ["schedule-only", "answer"]);
});
