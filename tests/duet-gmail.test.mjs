import { Buffer } from "node:buffer";
import assert from "node:assert/strict";
import test from "node:test";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { duplexPair } from "node:stream";
import { offlineOcr } from "../scripts/lib/duet-r10.mjs";
import {
  accountCode,
  gmailDrafts,
  toSurface,
} from "../scripts/lib/duet-gmail-api.mjs";
import { handoff } from "../scripts/lib/duet-gmail.mjs";
import {
  openDuetSession,
  serveOne,
} from "../packages/integrations/company/src/dot-relay.ts";
import { duetCommand } from "../packages/integrations/company/src/duet-window.ts";
import {
  usageUrl,
  duetUrl,
} from "../packages/integrations/company/src/duet-drafts.ts";
import { CompanyService } from "../packages/integrations/company/src/service.ts";
import { CompanyStore } from "../packages/integrations/company/src/store.ts";
import { RecordedBridge } from "../packages/integrations/company/src/recorded.ts";
import { BUILT_IN_RECORDINGS } from "../packages/integrations/company/src/recordings.ts";
import { OutsideFolder } from "../packages/integrations/company/src/outside-folder.ts";

const now = Date.parse("2030-06-18T00:00:00Z"),
  clock = () => now,
  iso = (d = 0) => new Date(now + d).toISOString();
const address = "worker" + "@" + "example.invalid",
  account = accountCode(address),
  accessToken = "synthetic-authorization";
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/ZisAAAAASUVORK5CYII=";
const ocr = () => ({ used: 1234, limit: 50000 });
const evidence = (id) => ({
  png,
  check: {
    id,
    account,
    source: usageUrl,
    duet: duetUrl,
    accountMatched: true,
    nativeCodingOnly: true,
    capturedAt: iso(),
    checkedAt: iso(),
    used: 1234,
    limit: 50000,
    imageSha256: createHash("sha256")
      .update(Buffer.from(png, "base64"))
      .digest("hex"),
    expanded: true,
    day: { remaining: 50, resetsAt: iso(3600000) },
    resetsAt: iso(86400000),
    expiresAt: iso(172800000),
  },
});
const b64 = (text) => Buffer.from(text, "utf8").toString("base64url");
const entity = (subject, text, n = 1) => ({
  id: "draft-" + n,
  message: {
    id: "message-" + n,
    labelIds: ["DRAFT"],
    payload: {
      mimeType: "text/plain",
      headers: [
        { name: "Subject", value: subject },
        { name: "Content-Type", value: "text/plain; charset=UTF-8" },
      ],
      body: { data: b64(text), size: Buffer.byteLength(text) },
    },
  },
});
const rootSubject = (id, nonce) => "OpenCEO Duet " + id + " " + nonce;
const subjectOf = (d) =>
  d.message.payload.headers.find((h) => h.name === "Subject").value;
function fakeGoogle() {
  const drafts = [],
    calls = [];
  const g = { drafts, calls, address, loseCreate: false, more: false };
  g.fetch = async (url, o) => {
    const u = new URL(url);
    const path = u.pathname.replace("/gmail/v1/users/me/", "");
    assert.equal(u.origin, "https://gmail.googleapis.com");
    assert.equal(o.redirect, "error");
    assert.equal(o.credentials, "omit");
    assert.equal(o.headers.Authorization, "Bearer " + accessToken);
    assert.ok(!u.href.includes(accessToken));
    calls.push([o.method, path, u.searchParams.get("format")]);
    if (o.method === "GET" && path === "profile")
      return globalThis.Response.json({ emailAddress: g.address });
    if (o.method === "POST" && path === "drafts") {
      const raw = Buffer.from(
        JSON.parse(o.body).message.raw,
        "base64url",
      ).toString("ascii");
      const [head, body] = raw.split("\r\n\r\n");
      assert.ok(
        !/^(To|Cc|Bcc|From|Content-Disposition|Reply-To):/imu.test(head),
      );
      const subject = head.split("\r\n")[0].slice(9);
      const d = entity(
        subject,
        Buffer.from(body.replaceAll("\r\n", ""), "base64").toString("utf8"),
        drafts.length + 1,
      );
      drafts.push(d);
      if (g.loseCreate) throw Error("ambiguous");
      if (g.partial) return globalThis.Response.json({ id: d.id });
      return globalThis.Response.json({
        id: d.id,
        message: { id: d.message.id },
      });
    }
    if (o.method === "GET" && path === "drafts") {
      const q = u.searchParams.get("q");
      assert.equal(u.searchParams.get("maxResults"), "2");
      const subject = /^in:drafts -in:sent subject:"(OpenCEO Duet .+)"$/u.exec(
        q,
      )?.[1];
      assert.ok(subject);
      const found = drafts
        .filter((d) => subjectOf(d) === subject)
        .map((d) => ({ id: d.id, message: { id: d.message.id } }));
      return globalThis.Response.json({
        drafts: found,
        ...(g.more ? { nextPageToken: "other" } : {}),
      });
    }
    if (o.method === "GET" && /^drafts\/[\w-]+$/u.test(path)) {
      const d = drafts.find((d) => "drafts/" + d.id === path);
      assert.ok(d);
      if (u.searchParams.get("format") === "metadata")
        return globalThis.Response.json({
          id: d.id,
          message: {
            id: d.message.id,
            labelIds: d.message.labelIds,
            payload: { headers: d.message.payload.headers },
          },
        });
      assert.equal(u.searchParams.get("format"), "full");
      if (u.searchParams.get("fields").includes("body(attachmentId)")) {
        const skeleton = globalThis.structuredClone(d);
        const strip = (p) => {
          delete p.body?.data;
          for (const child of p.parts ?? []) strip(child);
        };
        strip(skeleton.message.payload);
        calls.at(-1)[2] = "structure";
        return globalThis.Response.json(skeleton);
      }
      return globalThis.Response.json(d);
    }
    throw Error("unexpected route");
  };
  return g;
}
const makeMail = (g) => (token) => gmailDrafts(token, g.fetch, clock);
async function company(t, g) {
  const root = await mkdtemp(join(tmpdir(), "gmail-handoff-"));
  const folder = join(root, "dedicated"),
    mailbox = join(root, "legacy");
  await mkdir(folder);
  await mkdir(mailbox);
  let handler;
  const store = new CompanyStore(join(root, "company"));
  const bridge = new RecordedBridge({
    recordings: BUILT_IN_RECORDINGS,
    pace: 0,
  });
  const boot = () =>
    new CompanyService({
      store,
      bridge,
      constitution: "合成",
      manualConversations: true,
      now: () => new Date(now),
      outsideFolder: new OutsideFolder(root),
      settleMs: 1,
      dotListener: async (_, h) => {
        handler = h;
        return () => {};
      },
      verifyDotDirectory: async () => "owner",
    });
  let service = boot();
  const replaceStoppedService = () => {
    service = boot();
    return service;
  };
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
  const desk = (action, extras = {}) =>
    service.ownerConversation({
      employeeId: worker.id,
      room: "main",
      agency: "claude-duet",
      action,
      ...extras,
    });
  await desk("duetOpen", {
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
  const call = async (action, id, data) =>
    (await open())(
      duetCommand(
        [account, action, ...(id ? [id] : [])],
        data ? JSON.stringify(data) : "",
      ),
    );
  await service.askColleague(await store.toolToken(asker.id), {
    name: worker.name,
    message: request,
  });
  await service.idle();
  const id = (await call("peek")).id;
  const opts = { open, ocr, clock, makeMail: makeMail(g) };
  const start = (patch = {}) =>
    handoff(
      { mode: "start", account, id },
      {
        accessToken,
        evidence: { png, check: { ...evidence(id).check, ...patch } },
      },
      opts,
    );
  const reconcile = (conversation) =>
    handoff(
      { mode: "reconcile", account, id },
      { accessToken, conversation },
      opts,
    );
  return {
    id,
    store,
    asker,
    request,
    start,
    reconcile,
    call,
    desk,
    opts,
    async restart() {
      await service.idle();
      await replaceStoppedService().restoreDuet();
    },
    idle: () => service.idle(),
  };
}
test("local account alias, fixed HTTP calls and exact eligible MIME only", async () => {
  assert.equal(accountCode(address), account);
  assert.notEqual(accountCode("other" + "@" + "example.invalid"), account);
  assert.throws(() => accountCode(address + "\nBcc: bad"));
  const s = rootSubject(randomUUID(), randomUUID()),
    g = fakeGoogle(),
    mail = makeMail(g)(accessToken);
  await assert.rejects(mail.one(s));
  assert.equal(g.calls.length, 0);
  assert.equal(await mail.profile(account), true);
  assert.equal(await mail.one(s), null);
  const original = entity(s, "答え\n<&>");
  g.drafts.push(original);
  assert.equal((await mail.one(s)).screen.text, "答え\n<&>");
  g.more = true;
  const old = g.calls.length;
  await assert.rejects(mail.one(s));
  assert.equal(g.calls.length, old + 1);
  g.more = false;
  for (const mutate of [
    (x) => x.message.labelIds.push("SENT"),
    (x) => x.message.payload.headers.push({ name: "Bcc", value: address }),
    (x) => x.message.payload.headers.push({ name: "Subject", value: s }),
  ]) {
    const d = globalThis.structuredClone(original);
    mutate(d);
    g.drafts[0] = d;
    const k = g.calls.length;
    await assert.rejects(mail.one(s));
    assert.deepEqual(
      g.calls.slice(k).map((z) => z[2]),
      [null, "metadata"],
    );
  }
  const p = globalThis.structuredClone(original);
  p.message.payload.filename = "other";
  assert.throws(() => toSurface(p, s));
  g.drafts[0] = p;
  const before = g.calls.length;
  await assert.rejects(mail.one(s));
  assert.deepEqual(
    g.calls.slice(before).map((z) => z[2]),
    [null, "metadata", "structure"],
  );
  const mixed = globalThis.structuredClone(original);
  mixed.message.payload.mimeType = "multipart/mixed";
  assert.throws(() => toSurface(mixed, s));
  const html = globalThis.structuredClone(original),
    v = '<div dir="ltr">答え<br>&lt;&amp;&gt;</div>';
  html.message.payload.mimeType = "text/html";
  html.message.payload.headers[1].value = "text/html; charset=UTF-8";
  html.message.payload.body = { data: b64(v), size: Buffer.byteLength(v) };
  assert.equal(toSurface(html, s).screen.text, "答え\n<&>");
  const dangerous = "<img src=x>";
  html.message.payload.body = {
    data: b64(dangerous),
    size: Buffer.byteLength(dangerous),
  };
  assert.throws(() => toSurface(html, s));
});
test("no validated window or wrong account does not open the work; stale, wrong daily and OCR do not take", async (t) => {
  const g = fakeGoogle(),
    f = await company(t, g);
  let scans = 0;
  const tracked = {
    ...f.opts,
    ocr: () => {
      scans++;
      return ocr();
    },
  };
  g.address = "other" + "@" + "example.invalid";
  const r = await handoff(
    { mode: "start", id: f.id, account },
    { accessToken, evidence: evidence(f.id) },
    tracked,
  );
  assert.equal(r.state, "wrong-gmail-account");
  assert.equal(scans, 0);
  assert.deepEqual(
    g.calls.map((x) => x[1]),
    ["profile"],
  );
  g.address = address;
  for (const patch of [
    { day: "unknown" },
    { day: "not-shown" },
    { used: 1 },
    { accountMatched: false },
    { capturedAt: iso(-60000) },
  ]) {
    assert.equal((await f.start(patch)).ok, false);
    assert.equal((await f.call("peek")).state, "pending");
  }
  assert.equal(
    (await f.start({ day: { remaining: 0, resetsAt: iso(30000) } })).state,
    "refused",
  );
  // CO-219: the same owner-only evidence and exact refusal survive the API adapter.
  const same = (await f.desk("view")).panel;
  assert.deepEqual(same.screen.usage, {
    displayOnly: false,
    at: iso(),
    used: 1234,
    limit: 50000,
    remaining: 48766,
    resetsAt: iso(86400000),
    expiresAt: iso(172800000),
    day: { remaining: 0, resetsAt: iso(30000) },
  });
  assert.equal(same.items.find((j) => j.id === f.id)?.state, "refused");
  assert.match(
    same.items.find((j) => j.id === f.id)?.error ?? "",
    /24時間枠.*残り0/u,
  );
  assert.equal(g.drafts.length, 0);
  await f.desk("duetStop", { confirmed: true });
  const n = g.calls.length;
  assert.equal((await f.start()).ok, false);
  assert.equal(g.calls.length, n);
});
test("one API reservation through a synthetic company, moved identities refuse, correct native result is recorded once", async (t) => {
  const g = fakeGoogle(),
    f = await company(t, g);
  const started = await Promise.all([f.start(), f.start()]);
  assert.equal(
    started.filter((x) => x.state === "waiting-native-confirmation").length,
    1,
  );
  assert.equal(g.calls.filter((x) => x[0] === "POST").length, 1);
  assert.equal(g.drafts.length, 1);
  let current = await f.call("peek");
  assert.equal(current.gmailApi, true);
  const d = g.drafts[0],
    s = toSurface(d, current.request);
  assert.equal(
    (await f.call("created", f.id, { request: s.screen })).ok,
    false,
  );
  const n = g.calls.length;
  assert.equal((await f.reconcile(null)).state, "waiting-native-confirmation");
  assert.equal(g.calls.length, n);
  await f.restart();
  current = await f.call("peek");
  const text = "OpenCEO claude-duet " + f.id + " 回答\n合成の正答";
  const reply = entity(current.reply, text, 2);
  g.drafts.push(reply);
  const proof = {
    account,
    id: f.id,
    at: iso(),
    url: duetUrl,
    subject: current.reply,
    text,
  };
  assert.equal(
    (await f.reconcile({ ...proof, at: iso(-60000) })).state,
    "native-confirmation-invalid",
  );
  assert.equal(
    (await f.reconcile({ ...proof, text: text + "別" })).state,
    "native-reply-mismatch",
  );
  const orig = g.drafts[0];
  g.drafts[0] = { ...orig, id: "different" };
  assert.equal((await f.reconcile(proof)).ok, false);
  g.drafts[0] = orig;
  assert.deepEqual(await f.reconcile(proof), {
    ok: true,
    state: "answered",
    id: f.id,
  });
  assert.equal((await f.reconcile(proof)).state, "empty");
  await f.idle();
  assert.equal(
    (await f.store.turnsOf(f.asker.id)).filter(
      (z) => z.noticeId === "outside-" + f.id,
    ).length,
    1,
  );
  assert.deepEqual(g.calls.filter((x) => x[0] === "POST").length, 1);
});
test(
  "installed R10 synthetic pixels through private relay, fake Gmail draft and native confirmation",
  {
    skip:
      process.env.OPENCEO_TEST_R10_SYNTHETIC !== "1"
        ? "opt in to the installed standalone R10 synthetic smoke"
        : false,
  },
  async (t) => {
    const g = fakeGoogle(),
      f = await company(t, g),
      opts = { ...f.opts };
    delete opts.ocr; // Deliberately execute CO-217's production R10 reader.
    const submitted = async (kind) => {
      const img = offlineOcr(undefined, "fixture-" + kind);
      assert.ok(typeof img.png === "string");
      const proof = evidence(f.id);
      proof.png = img.png;
      proof.check.imageSha256 = createHash("sha256")
        .update(Buffer.from(img.png, "base64"))
        .digest("hex");
      return handoff(
        { mode: "start", account, id: f.id },
        { accessToken, evidence: proof },
        opts,
      );
    };
    assert.equal((await submitted("mixed")).state, "ocr-unreadable");
    assert.equal(g.drafts.length, 0);
    assert.equal(
      (await submitted("inline")).state,
      "waiting-native-confirmation",
    );
    const h = await f.call("peek"),
      text = "OpenCEO claude-duet " + f.id + " 回答\n合成の正答";
    g.drafts.push(entity(h.reply, text, 2));
    assert.equal(
      (
        await f.reconcile({
          account,
          id: f.id,
          at: iso(),
          url: duetUrl,
          subject: h.reply,
          text,
        })
      ).state,
      "answered",
    );
    await f.idle();
    assert.equal(
      (await f.store.turnsOf(f.asker.id)).filter(
        (z) => z.noticeId === "outside-" + f.id,
      ).length,
      1,
    );
  },
);
test("CO-221 known create result is not replaced on restart after indexing delay", async (t) => {
  const g = fakeGoogle(),
    f = await company(t, g);
  g.more = true;
  assert.equal((await f.start()).ok, false);
  assert.equal(g.drafts.length, 1);
  const first = g.drafts[0];
  g.more = false;
  await f.restart();
  g.drafts[0] = {
    ...first,
    id: "other-draft",
    message: { ...first.message, id: "other-revision" },
  };
  const before = g.calls.length;
  assert.equal(
    (await f.reconcile(null)).ok,
    false,
    "different IDs must not be adopted",
  );
  assert.ok(!g.calls.slice(before).some((x) => x[1] === "drafts/other-draft"));
  g.drafts[0] = {
    ...first,
    message: { ...first.message, id: "other-revision" },
  };
  assert.equal(
    (await f.reconcile(null)).ok,
    false,
    "an equal-content edit is still a different revision",
  );
  g.drafts[0] = first;
  assert.equal((await f.reconcile(null)).state, "waiting-native-confirmation");
  assert.equal(g.calls.filter((x) => x[0] === "POST").length, 1);
});

test("CO-221 exact response pair is pinned before list; only matching duplicates are idempotent", async (t) => {
  const g = fakeGoogle();
  g.more = true;
  const f = await company(t, g),
    pins = [];
  const lowOpen = f.opts.open;
  f.opts.open = async () => {
    const local = await lowOpen();
    return async (p) => {
      const r = await local(p);
      if (p.action === "apiPostReceipt") {
        assert.equal(
          g.calls.filter((x) => x[0] === "GET" && x[1] === "drafts").length,
          0,
        );
        pins.push(r.state);
      }
      return r;
    };
  };
  await f.start();
  assert.deepEqual(pins, ["pinned"]);
  assert.equal((await f.call("apiPeek")).post, "known");
  assert.equal(Object.hasOwn(await f.call("peek"), "post"), false);
  await f.restart();
  const original = {
    draftId: g.drafts[0].id,
    messageId: g.drafts[0].message.id,
  };
  const [repeat, other, downgrade, partial] = await Promise.all([
    f.call("apiPostReceipt", f.id, original),
    f.call("apiPostReceipt", f.id, { ...original, messageId: "changed" }),
    f.call("apiPostUnknown", f.id, { noResponse: true }),
    f.call("apiPostReceipt", f.id, { draftId: original.draftId }),
  ]);
  assert.deepEqual(
    [repeat.state, other.ok, downgrade.ok, partial.ok],
    ["pinned", false, false, false],
  );
  assert.equal((await f.call("apiPeek")).state, "unknown");
  assert.equal(g.calls.filter((x) => x[0] === "POST").length, 1);
});
test("CO-221 interruption while recording a returned receipt fails closed and never creates on recovery", async (t) => {
  for (const persisted of [false, true]) {
    const g = fakeGoogle(),
      f = await company(t, g),
      lowOpen = f.opts.open;
    f.opts.open = async () => {
      const local = await lowOpen();
      return async (p) => {
        if (p.action === "apiPostReceipt") {
          if (persisted) await local(p);
          throw Error("synthetic interruption");
        }
        return local(p);
      };
    };
    assert.equal(
      (await f.start()).state,
      "post-receipt-unconfirmed-no-reissue",
    );
    f.opts.open = lowOpen;
    await f.restart();
    assert.equal(
      (await f.call("apiPeek")).post,
      persisted ? "known" : "prepared",
    );
    assert.equal((await f.start()).state, "reconcile-only");
    assert.equal(
      (await f.reconcile(null)).state,
      persisted
        ? "waiting-native-confirmation"
        : "post-receipt-unconfirmed-no-reissue",
    );
    if (!persisted) {
      assert.ok(!g.calls.some((x) => x[0] === "GET" && x[1] === "drafts"));
      assert.equal(
        (await f.call("apiPostUnknown", f.id, { noResponse: true })).ok,
        false,
      );
      assert.equal(
        (
          await f.call("apiPostReceipt", f.id, {
            draftId: "draft-1",
            messageId: "message-1",
          })
        ).ok,
        false,
      );
    }
    assert.equal(g.calls.filter((x) => x[0] === "POST").length, 1);
  }
});
test("CO-221 body changed under otherwise matching IDs never confirms the original", async (t) => {
  const g = fakeGoogle(),
    f = await company(t, g);
  g.more = true;
  await f.start();
  g.more = false;
  const original = g.drafts[0],
    wrong = entity(subjectOf(original), "different");
  g.drafts[0] = wrong;
  await f.restart();
  assert.equal((await f.reconcile(null)).ok, false);
  assert.equal((await f.call("apiPeek")).state, "unknown");
  g.drafts[0] = original;
  assert.equal((await f.reconcile(null)).state, "waiting-native-confirmation");
  assert.equal(g.calls.filter((x) => x[0] === "POST").length, 1);
});

test("CO-221 incomplete returned response is not reclassified as no-response after restart", async (t) => {
  const g = fakeGoogle(),
    f = await company(t, g);
  g.partial = true;
  await f.start();
  await f.restart();
  assert.equal((await f.call("apiPeek")).post, "prepared");
  assert.equal(
    (await f.reconcile(null)).state,
    "post-receipt-unconfirmed-no-reissue",
  );
  assert.equal(g.calls.filter((x) => x[0] === "POST").length, 1);
});
test("post timeout after Google's creation is never retried; restart searches exact original only", async (t) => {
  const g = fakeGoogle(),
    f = await company(t, g);
  g.loseCreate = true;
  assert.equal((await f.start()).state, "reconcile-only");
  assert.equal((await f.call("apiPeek")).post, "no-response");
  assert.equal(g.drafts.length, 1);
  assert.equal((await f.start()).state, "reconcile-only");
  await f.restart();
  assert.equal((await f.call("apiPeek")).post, "no-response");
  const draft = g.drafts.pop();
  assert.equal(
    (await f.reconcile(null)).state,
    "original-not-confirmed-no-reissue",
  );
  g.drafts.push(draft);
  assert.equal((await f.reconcile(null)).state, "waiting-native-confirmation");
  assert.equal(g.calls.filter((x) => x[0] === "POST").length, 1);
});
