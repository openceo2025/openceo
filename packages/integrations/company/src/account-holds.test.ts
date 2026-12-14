import assert from "node:assert/strict";
import test from "node:test";

import {
  HOLD_LIMIT,
  HOLD_MARK,
  accountName,
  heldIn,
  holdFromTool,
  holdLead,
  holdMarks,
  holdOn,
  holdOnTargets,
  holdsFrom,
  mentionsAccount,
  withHold,
  withoutHold,
  type AccountHold,
} from "./account-holds.ts";

const hold: AccountHold = {
  account: "x/example",
  reason: "Xの人間確認の画面が出た",
  since: "2026-12-07T14:31:40.000Z",
  by: "openceo",
};

test("an account has one name, as Publisher's destination; R10's name for it is taken too", () => {
  assert.equal(accountName("x/example"), "x/example");
  assert.equal(accountName(" X/Example "), "x/example");
  assert.equal(accountName("x-example"), "x/example");
  assert.equal(accountName("note-some.one"), "note/some.one");
  for (const bad of ["", "x", "x/", "/example", "x/a/b", "x example", 3, null])
    assert.equal(accountName(bad), null, String(bad));
});

test("a hold line is the mark and an object naming an account, alone on its line", () => {
  const printed = [
    "ok     20261202-1300-a",
    `${HOLD_MARK} {"account":"x/example","reason":"Xの人間確認の画面（x.com/account/access）が出た","evidence":"tool 20261202"}`,
    "Xの人間確認の画面に当たったので、ここで全体を止めました",
  ].join("\r\n");
  assert.deepEqual(holdMarks(printed), [
    {
      account: "x/example",
      reason: "Xの人間確認の画面（x.com/account/access）が出た",
      evidence: "tool 20261202",
    },
  ]);
  // R10's name, a reason left out, and the same account twice.
  assert.deepEqual(
    holdMarks(
      `${HOLD_MARK} {"account":"x-example"}\n  ${HOLD_MARK} {"account":"x/example","reason":"again"}`,
    ),
    [{ account: "x/example", reason: "人の確認が要る画面が出ました" }],
  );
});

test("the tool's source, a quoted mark or a broken line is no hold", () => {
  const source = [
    `HOLD_MARK = "${HOLD_MARK}"`,
    `    print(f"{HOLD_MARK} " + json.dumps({`,
    `> ${HOLD_MARK} {"account":"x/example"}`,
    `${HOLD_MARK} {"account":"x/example"`,
    `${HOLD_MARK} ["x/example"]`,
    `${HOLD_MARK} {"account":"nothing"}`,
    `${HOLD_MARK}{"account":"x/example"}`,
  ].join("\n");
  assert.deepEqual(holdMarks(source), []);
});

test("a hold stays as first seen; only the owner's lifting takes it off", () => {
  const once = withHold([], hold);
  assert.equal(once.added, true);
  const twice = withHold(once.holds, {
    ...hold,
    since: "2026-12-08T00:00:00.000Z",
    reason: "later",
  });
  assert.equal(twice.added, false);
  assert.equal(twice.holds[0]?.since, hold.since);
  const lifted = withoutHold(twice.holds, "x/example");
  assert.deepEqual(lifted.holds, []);
  assert.equal(lifted.lifted?.account, "x/example");
  assert.equal(withoutHold([], "x/example").lifted, null);
  // A runaway list is not grown.
  const many = Array.from({ length: HOLD_LIMIT }, (_, i) => ({
    ...hold,
    account: `x/a${String(i)}`,
  }));
  assert.equal(withHold(many, hold).added, false);
});

test("a destination is held when its account is", () => {
  assert.equal(holdOn([hold], "x/example")?.reason, hold.reason);
  assert.equal(holdOn([hold], "X/Example")?.account, "x/example");
  assert.equal(holdOn([hold], "note/example"), null);
  assert.equal(holdOn([hold], undefined), null);
});

test("what is kept reads back, and nothing unreadable comes with it", () => {
  assert.deepEqual(
    holdsFrom({
      holds: [
        hold,
        { ...hold, account: "nothing" },
        { ...hold, since: "x" },
        3,
      ],
    }),
    [hold],
  );
  assert.deepEqual(holdsFrom(null), []);
  assert.deepEqual(holdsFrom({ holds: "x" }), []);
});

test("every run is told what is held, and nothing when nothing is", () => {
  assert.equal(holdLead([]), "");
  const lead = holdLead([hold]);
  assert.match(
    lead,
    /^【止めてあるアカウント】x\/example（Xの人間確認の画面が出た）/u,
  );
  assert.match(lead, /開く・測る・投稿する仕事はしません/u);
  assert.match(lead, /回避もしません/u);
  assert.ok(lead.endsWith("\n\n"));
});

test("an employee's hold names the account and what was seen", () => {
  assert.deepEqual(
    holdFromTool({ account: "x-example", reason: "  人間確認が\n出た " }),
    { account: "x/example", reason: "人間確認が 出た" },
  );
  assert.match(String(holdFromTool({ reason: "x" })), /account/u);
  assert.match(String(holdFromTool({ account: "x/example" })), /reason/u);
});

test("a request's destination is held when the account its review names is", () => {
  const review = {
    targets: [
      { route: { platform: "note", account_ref: "note-example" } },
      { route: { platform: "x", account_ref: "x-example" } },
    ],
  };
  assert.equal(holdOnTargets([hold], review, "x")?.account, "x/example");
  assert.equal(holdOnTargets([hold], review, "note"), null);
  assert.equal(holdOnTargets([], review, "x"), null);
  assert.equal(holdOnTargets([hold], null, "x"), null);
  assert.equal(holdOnTargets([hold], { targets: "x" }, "x"), null);
  // A destination that already names the account.
  assert.equal(holdOnTargets([hold], null, "x/example")?.account, "x/example");
});

test("words name an account by its route, its @name, R10's name, or a long enough name alone (ADR 0166)", () => {
  assert.ok(
    mentionsAccount("もるすこ X @morusukochan の告知", "x/morusukochan"),
  );
  assert.ok(mentionsAccount("x/morusukochan を測る", "x/morusukochan"));
  assert.ok(mentionsAccount("R10 の x-morusukochan で", "x/morusukochan"));
  assert.ok(mentionsAccount("MORUSUKOCHAN の計測", "x/morusukochan"));
  // Part of a longer name is not the account.
  assert.ok(!mentionsAccount("@morusukochan2 の告知", "x/morusukochan"));
  assert.ok(!mentionsAccount("note/morusukochanx", "x/morusukochan"));
  // A short name only with its route or @.
  assert.ok(!mentionsAccount("abc の話", "x/abc"));
  assert.ok(mentionsAccount("@abc の話", "x/abc"));
  assert.equal(heldIn("@example の人間確認を", [hold])?.account, "x/example");
  assert.equal(heldIn("note の公開", [hold]), null);
});
