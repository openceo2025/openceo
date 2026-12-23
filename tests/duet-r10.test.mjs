import test from "node:test";
import { Buffer } from "node:buffer";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { duplexPair } from "node:stream";
import { runEvidence, pngBytes } from "../scripts/lib/duet-r10.mjs";
import {
  bindDot,
  openDuetSession,
  serveOne,
} from "../packages/integrations/company/src/dot-relay.ts";
import {
  duetUrl,
  usageUrl,
} from "../packages/integrations/company/src/duet-drafts.ts";
import { duetCommand } from "../packages/integrations/company/src/duet-window.ts";
import { CompanyService } from "../packages/integrations/company/src/service.ts";
import { CompanyStore } from "../packages/integrations/company/src/store.ts";
import { RecordedBridge } from "../packages/integrations/company/src/recorded.ts";
import { BUILT_IN_RECORDINGS } from "../packages/integrations/company/src/recordings.ts";
import { OutsideFolder } from "../packages/integrations/company/src/outside-folder.ts";

const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/ZisAAAAASUVORK5CYII=";
const tick = Date.parse("2030-03-03T02:03:04Z");
const clock = () => tick;
const iso = (delta) => new Date(tick + delta).toISOString();
const account = "example";
const id = randomUUID();
const amounts = { used: 1234, limit: 50000 };
const ocr = () => amounts;
const metadata = (rid = id, extra = {}) => ({
  account,
  id: rid,
  source: usageUrl,
  duet: rid ? duetUrl : null,
  accountMatched: true,
  nativeCodingOnly: rid ? true : null,
  capturedAt: iso(0),
  checkedAt: iso(0),
  imageSha256: createHash("sha256")
    .update(Buffer.from(png, "base64"))
    .digest("hex"),
  ...amounts,
  resetsAt: iso(3600000),
  expiresAt: iso(86400000),
  expanded: true,
  day: { remaining: 1000, resetsAt: iso(1800000) },
  ...extra,
});
const perform = (mode, check, options = {}) =>
  runEvidence(
    { mode, account, id: mode === "prepare" ? check.id : null },
    { png, check },
    { ocr, clock, ...options },
  );

test("candidate needs no folder; arbitrary files, alternate inputs and broken encodings do not enter", async () => {
  assert.deepEqual(await runEvidence({ mode: "read" }, { png }, { ocr }), {
    ok: true,
    state: "candidate-only",
    ...amounts,
  });
  for (const x of [
    "file:///local",
    png + "\n",
    "a==",
    "".padStart(1100000, "A"),
    null,
  ])
    assert.equal(pngBytes(x), null);
  for (const input of [
    { png, path: "other" },
    { png, check: metadata() },
    { file: png },
  ])
    assert.equal(
      (await runEvidence({ mode: "read" }, input, { ocr })).ok,
      false,
    );
});
test("bad proof, replay, wrong origin/alias, guessed day and invalid numbers do not open the relay", async () => {
  for (const change of [
    { account: "other" },
    { accountMatched: false },
    { nativeCodingOnly: false },
    { source: "https://claude.ai/other" },
    { duet: "other" },
    { id: "other" },
    { checkedAt: iso(1) },
    { capturedAt: iso(-60000) },
    { checkedAt: iso(-1) },
    { expiresAt: "2030-02-30T02:03:04Z" },
    { day: "none" },
    { day: { remaining: -1, resetsAt: iso(1234) } },
    { expanded: false },
    { imageSha256: "0".repeat(64) },
    { used: 0.4 },
    { limit: 20 },
    { used: "1234" },
    { guess: true },
  ]) {
    let opens = 0;
    assert.equal(
      (
        await perform("prepare", metadata(id, change), {
          open: () => {
            opens++;
            throw Error();
          },
        })
      ).ok,
      false,
    );
    assert.equal(opens, 0);
  }
  let opens = 0;
  assert.equal(
    (
      await runEvidence(
        { mode: "prepare", id: randomUUID(), account },
        { png, check: metadata() },
        {
          open: () => {
            opens++;
          },
          ocr,
          clock,
        },
      )
    ).ok,
    false,
  );
  assert.equal(opens, 0);
});
test("OCR disagreement, stale after recognition, missing day or non-pending ID never observes", async () => {
  for (const [change, reader, later] of [
    [{}, () => ({ ...amounts, used: 1235 }), 0],
    [{}, () => ({ error: "ocr-unavailable" }), 0],
    [{}, ocr, 60000],
    [{ day: "not-shown" }, ocr, 0],
    [{ day: "unknown" }, ocr, 0],
  ]) {
    const calls = [];
    let now = tick;
    const r = await perform("prepare", metadata(id, change), {
      ocr: () => {
        now += later;
        return reader();
      },
      clock: () => now,
      open: () => async (p) => {
        calls.push(p.action);
        return { ok: true, state: "pending", id };
      },
    });
    assert.equal(r.ok, false);
    assert.deepEqual(calls, ["peek"]);
  }
  for (const [state, rid] of [
    ["unknown", id],
    ["waiting", id],
    ["pending", randomUUID()],
    ["empty", null],
  ]) {
    let scans = 0;
    const r = await perform("prepare", metadata(), {
      ocr: () => {
        scans++;
        return amounts;
      },
      open: () => async () => ({ ok: true, state, id: rid }),
    });
    assert.equal(scans, 0);
    assert.equal(r.ok, state === "empty");
  }
});
test("exhaustion/expiry cannot release, and take timeout cannot cause a retry", async () => {
  for (const change of [
    { ...amounts, used: amounts.limit },
    { day: { remaining: 0, resetsAt: iso(90000) } },
    { expiresAt: iso(-1) },
  ]) {
    const calls = [];
    const r = await perform("prepare", metadata(id, change), {
      ocr: () => ({ used: change.used ?? amounts.used, limit: amounts.limit }),
      open: () => async (p) => {
        calls.push(p.action);
        return {
          ok: true,
          state: p.action === "peek" ? "pending" : "refused",
          id,
        };
      },
    });
    assert.equal(r.state, "refused");
    assert.deepEqual(calls, ["peek", "observe"]);
  }
  for (const completion of ["timeout", "wrong-id", "recipients", "stale"]) {
    const calls = [];
    const r = await perform("prepare", metadata(), {
      open: () => async (p) => {
        calls.push(p.action);
        if (p.action === "take") {
          if (completion === "timeout") throw Error();
          const nonce = randomUUID();
          return {
            ok: true,
            state: "reserved",
            id: completion === "wrong-id" ? randomUUID() : id,
            validUntil: completion === "stale" ? tick : tick + 1000,
            draft: {
              subject: "OpenCEO Duet " + id + " " + nonce,
              text: "OpenCEO Duet Reply " + id + " " + nonce,
              to: completion === "recipients" ? ["not-empty"] : [],
              cc: [],
              bcc: [],
              attachments: [],
            },
          };
        }
        return {
          ok: true,
          state: p.action === "peek" ? "pending" : "observed",
          id,
        };
      },
    });
    assert.equal(r.state, "check-id-no-reissue");
    assert.deepEqual(calls, ["peek", "observe", "take"]);
  }
});
test("the local sender is pinned to one Duet generation; an old invocation cannot follow a restart", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "r10-generation-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  let handle;
  const listen = async (_, h) => {
    handle = h;
    return () => {};
  };
  const fake = () => {
    const [a, b] = duplexPair();
    serveOne(b, handle);
    return a;
  };
  const close = await bindDot(
    folder,
    async () => ({ ok: true }),
    listen,
    1,
    "duet",
  );
  const old = await openDuetSession(folder, fake);
  assert.equal((await old({})).ok, true);
  close();
  const close2 = await bindDot(
    folder,
    async () => ({ ok: true }),
    listen,
    2,
    "duet",
  );
  await assert.rejects(old({}));
  assert.equal((await (await openDuetSession(folder, fake))({})).ok, true);
  close2();
});
test("fake company, actual private protocol: display never authorizes, one exact draft, one verified return to coworker", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "r10-company-"));
  let time = tick;
  let handler;
  const folder = join(root, "dedicated"),
    mailbox = join(root, "legacy");
  await mkdir(folder);
  await mkdir(mailbox);
  const store = new CompanyStore(join(root, "data"));
  const service = new CompanyService({
    store,
    bridge: new RecordedBridge({ recordings: BUILT_IN_RECORDINGS, pace: 0 }),
    constitution: "合成",
    manualConversations: true,
    now: () => new Date(time),
    outsideFolder: new OutsideFolder(root),
    settleMs: 1,
    dotListener: async (_, h) => {
      handler = h;
      return () => {};
    },
    verifyDotDirectory: async () => "owner",
  });
  t.after(async () => {
    await service.idle();
    await rm(root, { recursive: true, force: true });
  });
  const worker = await service.hire({
    name: "デュエット",
    look: "look-a",
    agency: "claude-duet",
    tool: "outside",
    mailbox,
  });
  const asker = await service.hire({
    name: "ソラ",
    look: "look-b",
    agency: "anthropic-plan",
    tool: "claude-code",
  });
  const request = "公開用の加算例を実装";
  await service.setConversations({ on: true });
  await service.ownerConversation({
    employeeId: worker.id,
    room: "main",
    agency: "claude-duet",
    action: "duetOpen",
    confirmed: true,
    folder,
    account,
    expires: iso(86400000),
    requests: [request],
  });
  const connect = () => {
    const [a, b] = duplexPair();
    serveOne(b, handler);
    return a;
  };
  const open = () => openDuetSession(folder, connect);
  const direct = async (action, rid, data) =>
    (await open())(
      duetCommand(
        [account, action, ...(rid ? [rid] : [])],
        data ? JSON.stringify(data) : "",
      ),
    );
  await service.askColleague(await store.toolToken(asker.id), {
    name: worker.name,
    message: request,
  });
  await service.idle();
  const peek = await direct("peek");
  assert.equal(peek.state, "pending");
  const rid = peek.id;
  assert.equal(
    (
      await perform(
        "display",
        metadata(null, {
          day: "not-shown",
          capturedAt: iso(-1),
          checkedAt: iso(-1),
        }),
        { open },
      )
    ).state,
    "display-only",
  );
  assert.equal((await direct("take", rid)).ok, false);
  assert.equal(
    (await perform("prepare", metadata(rid, { day: "not-shown" }), { open }))
      .state,
    "day-unconfirmed",
  );
  const reserved = await perform("prepare", metadata(rid), { open });
  assert.equal(reserved.state, "reserved");
  assert.ok(reserved.draft.text.includes(request));
  assert.equal(
    (await perform("prepare", metadata(rid), { open })).state,
    "check-id",
  );
  time += 2;
  assert.equal(
    (
      await perform(
        "display",
        metadata(null, { capturedAt: iso(2), checkedAt: iso(2) }),
        { open, clock: () => time },
      )
    ).state,
    "busy",
  );
  const original = { ...reserved.draft, state: "draft", count: 1 };
  assert.equal(
    (await direct("created", rid, { request: original })).state,
    "waiting",
  );
  const reply = {
    ...original,
    subject: (await direct("peek")).reply,
    text: "OpenCEO claude-duet " + rid + " 回答\n合成の正答",
  };
  const evidence = {
    request: original,
    reply,
    conversation: { url: duetUrl, subject: reply.subject, text: reply.text },
  };
  assert.equal(
    (
      await direct("reply", rid, {
        ...evidence,
        reply: { ...reply, to: ["other"] },
      })
    ).ok,
    false,
  );
  assert.equal((await direct("reply", rid, evidence)).state, "answered");
  assert.equal((await direct("reply", rid, evidence)).ok, false);
  await service.idle();
  assert.equal(
    (await store.turnsOf(asker.id)).filter(
      (t) => t.noticeId === "outside-" + rid,
    ).length,
    1,
  );
});
