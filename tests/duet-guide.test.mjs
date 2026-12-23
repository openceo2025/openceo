import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { guided } from "../scripts/lib/duet-guide.mjs";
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
    if (r.action === "usage") return { ok: true, state: "display-only" };
    if (
      r.action === "observe" &&
      (r.payload?.day?.remaining === 0 || r.payload?.used === r.payload?.limit)
    )
      return { ok: true, state: "refused", id };
    throw Error("unexpected");
  };
  return {
    calls,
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
  },
);
