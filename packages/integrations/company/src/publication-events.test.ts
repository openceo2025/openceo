import assert from "node:assert/strict";
import test from "node:test";
import { MemoryRecords } from "./records.ts";
import {
  publicationId,
  PublicationProjector,
  publicationEvent,
} from "./publication-events.ts";
import { postRecordFrom, postingMemoryView } from "./posting-memory.ts";
import type { PublisherPort } from "./publisher.ts";

async function rig(legacy = false) {
  const store = new MemoryRecords();
  const employee = await store.hire({
    name: "synthetic performer",
    look: "look-a",
    agency: "openai-plan",
    tool: "codex",
    model: "fixture",
    effort: "high",
  });
  const sha = "a".repeat(64),
    id = publicationId("request-one", "x", 1, sha);
  const event = {
    schema_version: 1,
    event_id: `${id}-confirmed-v1`,
    publication_id: id,
    request_id: "request-one",
    destination: "x",
    revision: 1,
    draft_sha256: sha,
    account: "nicchi",
    worker: { id: employee.id },
    status: "succeeded",
    url: "https://x.com/synthetic/status/123",
    title: "synthetic",
    body: "fixture body",
    at: "2026-11-10T00:00:00Z",
    verification: {
      basis: "reviewed_image_observation",
      independently_verified: false,
    },
  };
  const calls: string[] = [];
  let loseAck = true;
  const publisher: PublisherPort = {
    call: async (action) => {
      calls.push(action);
      if (action === "publication_events") return { events: [event] };
      if (loseAck) {
        loseAck = false;
        throw new Error("lost acknowledgement");
      }
      return { acknowledged: 1 };
    },
  };
  if (legacy)
    await store.addPostingRecord(
      employee.id,
      postRecordFrom({
        id: "legacy-post",
        at: event.at,
        account: "old label",
        destination: "x",
        requestId: "request-one",
        title: "synthetic",
        body: "fixture body",
        url: "",
      }),
    );
  return {
    store,
    employee,
    event,
    calls,
    publisher,
    projector: new PublicationProjector(store, publisher),
  };
}
test("lost event acknowledgements replay the same experience, never a send", async () => {
  const r = await rig();
  await assert.rejects(r.projector.sync());
  await r.projector.sync();
  const records = await r.store.postingRecords(r.employee.id);
  assert.equal(records.filter((one) => one.kind === "post").length, 1);
  assert.equal(records.filter((one) => one.kind === "confirmation").length, 1);
  assert.ok(
    r.calls.every((action) =>
      ["publication_events", "ack_publication_events"].includes(action),
    ),
  );
});
test("delayed confirmation enriches the read view without replacing or duplicating the legacy post", async () => {
  const r = await rig(true);
  await assert.rejects(r.projector.sync());
  await r.projector.sync();
  const records = await r.store.postingRecords(r.employee.id);
  assert.equal(records.filter((one) => one.kind === "post").length, 1);
  const post = records.find((one) => one.kind === "post");
  assert.equal(post?.id, "legacy-post");
  assert.equal(post?.kind === "post" ? post.url : undefined, "");
  const view = postingMemoryView({
    profile: null,
    records,
    now: new Date(r.event.at),
    timeZone: "UTC",
  });
  assert.equal(view.posts[0]?.url, r.event.url);
});
test("projection failure is retried before acknowledgement and unknown performers remain pending", async () => {
  const r = await rig();
  const original = r.store.addPostingRecord.bind(r.store);
  let fail = true;
  r.store.addPostingRecord = async (id, draft) => {
    if (fail && draft.kind === "confirmation") {
      fail = false;
      throw new Error("disk");
    }
    return original(id, draft);
  };
  await assert.rejects(r.projector.sync());
  assert.deepEqual(r.calls, ["publication_events"]);
  await assert.rejects(r.projector.sync());
  await r.projector.sync();
  assert.equal(
    (await r.store.postingRecords(r.employee.id)).filter(
      (one) => one.kind === "post",
    ).length,
    1,
  );
  const other = await rig();
  other.event.worker.id = "missing-employee";
  assert.equal((await other.projector.sync()).pending, 1);
  assert.deepEqual(other.calls, ["publication_events"]);
});
test("unconfirmed, malformed or identity-mismatched events cannot enter the projection", async () => {
  const r = await rig();
  for (const change of [
    { status: "outcome_unknown" },
    { url: "https://example.invalid/" },
    { revision: 2 },
    { event_id: "another-id" },
  ])
    assert.throws(() => publicationEvent({ ...r.event, ...change }));
});

test("a malformed publication remains pending without blocking independent valid events", async () => {
  const r = await rig();
  const acks: string[] = [];
  const publisher: PublisherPort = {
    call: async (action, _actor, args) => {
      if (action === "publication_events")
        return { events: [{ ...r.event, event_id: "bad" }, r.event] };
      acks.push(...(args["event_ids"] as string[]));
      return { acknowledged: acks.length };
    },
  };
  const result = await new PublicationProjector(r.store, publisher).sync();
  assert.equal(result.projected, 1);
  assert.equal(result.pending, 1);
  assert.deepEqual(acks, [r.event.event_id]);
  const records = await r.store.postingRecords(r.employee.id);
  const view = postingMemoryView({
    profile: null,
    records,
    now: new Date(r.event.at),
    timeZone: "UTC",
  });
  assert.equal(
    view.posts[0]?.verification?.basis,
    "reviewed_image_observation",
  );
  assert.equal(view.posts[0]?.verification?.independentlyVerified, false);
});
