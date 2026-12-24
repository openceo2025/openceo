import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { guideInvocation, guided } from "../scripts/lib/duet-guide.mjs";
import { accountCode } from "../scripts/lib/duet-gmail-api.mjs";
import { offlineOcr } from "../scripts/lib/duet-r10.mjs";
const n = Date.parse("2031-06-01T00:00:00Z"),
  now = () => n,
  at = (dt) => new Date(n + dt).toISOString();
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/ZisAAAAASUVORK5CYII=";
const id = randomUUID(),
  principal = "fixture" + "@" + "example.invalid",
  account = accountCode(principal);
const input = () => ({
  png,
  source: "https://claude.ai/settings/usage",
  principal,
  identity: true,
  independent: true,
  expanded: true,
  used: "12.34",
  limit: "500",
  capturedAt: at(-1000),
  checkedAt: at(0),
  resetsAt: at(86400000),
  expiresAt: at(172800000),
  day: { remaining: "1.23", resetsAt: at(5400000) },
});
function setup({
  form = async () => input(),
  ocr = () => ({ used: 1234, limit: 50000 }),
  change = false,
  real = false,
  displayState = "display-only",
} = {}) {
  const calls = [];
  let iter = 0;
  const open = async () => async (r) => {
    calls.push(r);
    if (r.action === "peek" || r.action === "apiPeek") {
      iter++;
      return {
        ok: true,
        state: "pending",
        id: change && iter > 1 ? randomUUID() : id,
      };
    }
    if (r.action === "usage")
      return { ok: displayState === "display-only", state: displayState };
    if (
      r.action === "observe" &&
      (r.payload?.day?.remaining === 0 || r.payload?.used === r.payload?.limit)
    )
      return { ok: true, state: "refused", id };
    throw Error("unexpected");
  };
  return {
    calls,
    display: (extra = {}) =>
      guided(
        { account, mode: "display" },
        { open, form, clock: now, ...(real ? {} : { ocr }), ...extra },
      ),
    run: (extra = {}) =>
      guided(
        { account, id },
        { open, form, clock: now, ...(real ? {} : { ocr }), ...extra },
      ),
  };
}
test("one offline form fills ID, timestamps and image binding internally; without Gmail no reserve or body", async () => {
  const f = setup();
  assert.equal(await f.run(), "held-no-gmail");
  const visible = f.calls.find((x) => x.action === "usage");
  assert.equal(visible.payload.used, 1234);
  assert.equal(visible.payload.day.remaining, 123);
  assert.deepEqual(
    f.calls.map((x) => x.action),
    ["peek", "peek", "peek", "peek", "usage"],
  );
  const encoded = JSON.stringify(f.calls);
  for (const material of [png, principal, "imageSha256", "accessToken"])
    assert.ok(!encoded.includes(material));
});
test("verified daily and weekly zero refuse only same job; missing and not-shown daily cannot arm a claim", async () => {
  for (const day of ["unknown", "not-shown"]) {
    const f = setup({ form: async () => ({ ...input(), day }) });
    assert.equal(await f.run(), "held-daily");
    assert.equal(f.calls.at(-1).action, "usage");
  }
  const daily = setup({
    form: async () => ({
      ...input(),
      day: { remaining: "0", resetsAt: at(30000) },
    }),
  });
  assert.equal(await daily.run(), "refused");
  assert.equal(daily.calls.at(-1).id, id);
  const weekly = setup({
    form: async () => ({ ...input(), used: "500.00" }),
    ocr: () => ({ used: 50000, limit: 50000 }),
  });
  assert.equal(await weekly.run(), "refused");
});
test("source, account, age, target, cancellation and amount mismatches never release", async () => {
  for (const patch of [
    { principal: "other" + "@" + "example.invalid" },
    { identity: false },
    { independent: false },
    { expanded: false },
    { source: "https://example.invalid" },
    { capturedAt: at(-60000) },
    { checkedAt: at(20) },
    { limit: "" },
    { day: "none" },
  ]) {
    const f = setup({ form: async () => ({ ...input(), ...patch }) });
    assert.equal(await f.run(), "incomplete");
    assert.ok(f.calls.every((x) => x.action === "peek"));
  }
  const changed = setup({ change: true });
  assert.equal(await changed.run(), "changed");
  assert.ok(changed.calls.every((x) => x.action === "peek"));
  const cancelled = setup({ form: async () => null });
  assert.equal(await cancelled.run(), "cancelled");
  const bad = setup({ ocr: () => ({ used: 1, limit: 50000 }) });
  assert.equal(await bad.run(), "mismatch");
  assert.ok(bad.calls.every((x) => x.action === "peek"));
});
test("separately authorized invocation still cannot take with a different Gmail identity", async () => {
  let used = false;
  const f = setup();
  const r = await f.run({
    authorizedToken: "synthetic-input",
    makeMail: () => ({
      profile: async () => {
        used = true;
        return false;
      },
    }),
  });
  assert.equal(used, true);
  assert.equal(r, "incomplete");
  assert.ok(f.calls.every((x) => ["peek", "apiPeek"].includes(x.action)));
});

test("CO-225 process input cannot combine the display binding with an ID or Gmail authorization", () => {
  const display = {
    folder: "fixture",
    account,
    mode: "display",
    binding: "a".repeat(64),
  };
  assert.deepEqual(guideInvocation(display, false), display);
  for (const x of [
    { ...display, id },
    { ...display, accessToken: "synthetic-input" },
    { ...display, binding: id },
    { ...display, mode: "other" },
  ])
    assert.throws(() => guideInvocation(x, false));
  assert.throws(() => guideInvocation(display, true));
  assert.deepEqual(guideInvocation({ folder: "fixture", account, id }, false), {
    folder: "fixture",
    account,
    id,
  });
});

test("CO-225 standalone R10 records even zero without a request, Gmail or a coding check", async () => {
  const f = setup({
    form: async (labels) => {
      assert.deepEqual(labels, {
        gmail: false,
        authorized: false,
        displayOnly: true,
      });
      return {
        ...input(),
        principal: "",
        used: "500",
        day: { remaining: "0", resetsAt: at(30000) },
      };
    },
    ocr: () => ({ used: 50000, limit: 50000 }),
  });
  assert.equal(await f.display(), "display-only");
  assert.deepEqual(
    f.calls.map((row) => row.action),
    ["usage"],
  );
  const [update] = f.calls;
  assert.equal(update.id, undefined);
  assert.equal(update.payload.used, update.payload.limit);
  assert.equal(update.payload.day.remaining, 0);
  for (const field of [
    "id",
    "duet",
    "nativeCodingOnly",
    "principal",
    "imageSha256",
    "png",
  ])
    assert.equal(Object.hasOwn(update.payload, field), false);
});

test("CO-225 standalone read holds on a new busy state, old evidence or unverified identity", async () => {
  const independent = () => ({ ...input(), principal: "", day: "not-shown" });
  const blocked = setup({
    form: async () => independent(),
    displayState: "busy",
  });
  assert.equal(await blocked.display(), "display-busy");
  assert.deepEqual(
    blocked.calls.map((x) => x.action),
    ["usage"],
  );
  assert.equal(blocked.calls[0].payload.day, "not-shown");
  for (const patch of [
    { identity: false },
    { independent: false },
    { capturedAt: at(-60000) },
    { principal },
    { source: "https://example.invalid" },
    { expiresAt: at(-1000) },
  ]) {
    const f = setup({ form: async () => ({ ...independent(), ...patch }) });
    assert.equal(await f.display(), "incomplete");
    assert.deepEqual(f.calls, []);
  }
  const invalid = setup({
    form: async () => independent(),
    ocr: () => ({ used: 0, limit: 50000 }),
  });
  assert.equal(await invalid.display(), "mismatch");
  assert.deepEqual(invalid.calls, []);
  const noProvider = setup({
    form: async () => {
      throw Error("must not open");
    },
  });
  assert.equal(
    await noProvider.display({
      authorizedToken: "synthetic-input",
      makeMail: () => {
        throw Error("must not connect");
      },
    }),
    "incomplete",
  );
  assert.deepEqual(noProvider.calls, []);
});
test(
  "installed R10 offline form image reaches only display record, never Gmail",
  { skip: process.env.OPENCEO_TEST_R10_SYNTHETIC !== "1" },
  async () => {
    const fixture = offlineOcr(undefined, "fixture-inline");
    assert.ok(fixture.png);
    const f = setup({
      real: true,
      form: async () => ({ ...input(), png: fixture.png }),
    });
    assert.equal(await f.run(), "held-no-gmail");
    assert.ok(
      f.calls.every((x) => x.action === "peek" || x.action === "usage"),
    );
    const standalone = setup({
      real: true,
      form: async () => ({ ...input(), principal: "", png: fixture.png }),
    });
    assert.equal(await standalone.display(), "display-only");
    assert.deepEqual(
      standalone.calls.map((row) => row.action),
      ["usage"],
    );
  },
);
