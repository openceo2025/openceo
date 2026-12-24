import assert from "node:assert/strict";
import test from "node:test";
import {
  activityRows,
  screenStatus,
  guidePresentation,
  windowSummary,
  windowLabel,
  deskFeedback,
  observationHeading,
  cents,
  usage,
  futureCandidate,
} from "./conversation-desk.ts";
test("owner parses just the Duet credit line and never assumes a date or amount", () => {
  assert.deepEqual(
    usage(
      "Claude Duet クレジット\n11:00にリセットされます\n$12.34 / $500 USD 使用済み",
    ),
    { used: 1234, limit: 50000, reset: "11:00" },
  );
  assert.equal(cents("1,000.05"), 100005);
  assert.equal(cents("0"), 0);
  for (const s of ["", "0.001", "-2", "1e2", "1,2"])
    assert.throws(() => cents(s));
  assert.throws(() => usage("$10 / $20 USD 使用済み"));
});
test("owner activity paste retains unknown models, stopped rows and exact IDs", () => {
  assert.equal(activityRows(""), null);
  assert.deepEqual(activityRows("0"), []);
  assert.deepEqual(activityRows("稼働中｜設計｜不明\n完了|確認|model|id"), [
    { state: "running", theme: "設計", model: null, requestId: null },
    { state: "completed", theme: "確認", model: "model", requestId: "id" },
  ]);
  assert.throws(() => activityRows("社長が承認"));
});

test("only future confirmed weekly and offer dates are local-time candidates", () => {
  const now = Date.parse("2026-01-01T00:00:00Z");
  for (const value of [
    undefined,
    "invalid",
    "2026-01-01T00:00:00Z",
    "2025-01-01T00:00:00Z",
  ])
    assert.equal(futureCandidate(value, now), "");
  const later = "2026-01-02T01:00:00Z";
  assert.equal(Date.parse(futureCandidate(later, now)), Date.parse(later));
});

test("read recovery clears only the transient error, leaving the action warning intact", () => {
  const transient = { textContent: "" },
    note = { textContent: "" };
  const feedback = deskFeedback(transient, note);
  feedback.action("送信結果不明・再送禁止");
  feedback.read("OpenCEO のサーバーに届きません。");
  assert.match(transient.textContent, /届きません/u);
  feedback.read();
  assert.equal(transient.textContent, "");
  assert.equal(note.textContent, "送信結果不明・再送禁止");
});
test("previous observations are explicit after restart, expiry, clock skew or missing data", () => {
  const at = "2026-01-01T00:00:00Z",
    now = Date.parse(at);
  const last = observationHeading(at, true, now + 59999);
  assert.equal(last.current, true);
  assert.equal(last.delay, 1);
  for (const stale of [
    observationHeading(at, false, now),
    observationHeading(at, true, now + 60000),
    observationHeading(at, true, now - 1),
  ]) {
    assert.equal(stale.current, false);
    assert.match(stale.text, /^前回確認 .*:.*更新が必要/u);
  }
  assert.match(
    observationHeading(undefined, false, now).text,
    /^未確認.*更新が必要/u,
  );
});

test("CO-224 R10 button explains each real prerequisite and keeps the previous outcome separate", () => {
  const cases = [
    ["unregistered", /登録してください/u],
    ["expired", /許可期限切れ/u],
    ["paused", /停止中/u],
    ["disconnected", /復帰/u],
    ["no-request", /新しい依頼はありません/u],
    ["reconcile", /同じID/u],
    ["running", /既に開いて/u],
    ["setup", /R10本体.*Python/u],
  ] as const;
  for (const [state, expected] of cases) {
    const guide = guidePresentation({ state, last: "held-daily" });
    assert.ok(guide?.disabled);
    assert.match(guide.hint, expected);
    assert.equal(guide.hint.includes("Python"), state === "setup");
    assert.match(guide.outcome, /24時間.*保留/u);
  }
  const ready = guidePresentation({ state: "ready", last: "held-no-gmail" });
  assert.equal(ready?.disabled, false);
  assert.match(ready?.outcome ?? "", /認可.*未取得/u);
  const refused = guidePresentation({ state: "no-request", last: "refused" });
  assert.match(refused?.outcome ?? "", /該当ID.*理由/u);
  const failed = guidePresentation({ state: "ready", last: "unavailable" });
  assert.match(failed?.outcome ?? "", /完了できませんでした/u);
  assert.doesNotMatch(failed?.hint ?? "", /Python/u);
  assert.equal(guidePresentation(undefined), null);
});
test("CO-225 can show a ready display action alongside an unavailable per-request action", () => {
  const display = guidePresentation(
    { state: "ready", last: "display-only" },
    true,
  );
  assert.equal(display?.disabled, false);
  assert.match(display?.hint ?? "", /依頼は不要/u);
  assert.match(display?.outcome ?? "", /表示用.*依頼は変更していません/u);
  assert.equal(
    guidePresentation({ state: "no-request", last: null })?.disabled,
    true,
  );
  const waiting = guidePresentation(
    { state: "busy-work", last: "display-busy" },
    true,
  );
  assert.equal(waiting?.disabled, true);
  assert.match(waiting?.hint ?? "", /確認・受け渡し・照合/u);
  assert.match(waiting?.outcome ?? "", /更新していません/u);
  assert.equal(
    guidePresentation({ state: "disconnected", last: null }, true)?.disabled,
    true,
  );
});
test("screen relay distinguishes disconnected and expired registration", () => {
  assert.match(screenStatus(null, []), /未接続/u);
  assert.match(
    screenStatus(
      {
        live: true,
        usage: null,
        expires: "2026-01-01T00:00:00Z",
        paused: false,
      },
      [],
      Date.parse("2026-01-02T00:00:00Z"),
    ),
    /期限切れ/u,
  );
});

test("Duet screen summary uses only operator amounts, ages independently and preserves zero", () => {
  const now = Date.parse("2031-02-01T00:00:00Z");
  const screen = {
    live: true,
    paused: false,
    expires: "2031-02-03T00:00:00Z",
    usage: {
      at: new Date(now).toISOString(),
      used: 123,
      remaining: 277,
      limit: 400,
      displayOnly: false as const,
      day: "none" as const,
      resetsAt: "2031-02-02T00:00:00Z",
      expiresAt: "2031-02-04T00:00:00Z",
    },
  };
  const created = {
    state: "claimed",
    visual: "created",
    screenEligible: true,
  } as const;
  const current = windowSummary(screen, [created], true, now);
  const resetsAt = new Date(now + 5000).toISOString();
  for (const [day, label] of [
    ["unknown", "未確認"],
    ["none", "適用なし"],
    ["not-shown", "表示なし"],
    [{ remaining: 0, resetsAt }, "$0.00"],
  ] as const) {
    const usage = {
      ...screen.usage,
      displayOnly: true as const,
      expiresAt: screen.expires,
      resetsAt,
      day,
    };
    const result = windowSummary({ ...screen, usage }, [], true, now);
    assert.match(result.heading, /表示専用/u);
    assert.ok(result.display.includes(label));
    assert.equal(result.delay, 5000);
    assert.equal(
      windowSummary({ ...screen, usage }, [], true, now + 5000).current,
      false,
    );
  }
  assert.match(current.heading, /接続担当の前回確認.*1分以内/u);
  assert.equal(current.balance, "週次枠　残り $2.77　使用 $1.23 / $4.00");
  assert.match(
    current.action,
    /依頼下書き作成済み・返信照合待ち.*着手は未確認.*再送せず/u,
  );
  assert.doesNotMatch(JSON.stringify(current), /貼り付け|送信権|最新の状況/u);
  for (const stale of [
    windowSummary(screen, [created], true, now + 60000),
    windowSummary(screen, [created], false, now),
  ]) {
    assert.match(stale.heading, /更新が必要/u);
    assert.equal(stale.balance, current.balance);
  }
  assert.match(
    windowSummary(
      { ...screen, usage: { ...screen.usage, remaining: 0, used: 400 } },
      [],
      true,
      now,
    ).balance,
    /残り \$0\.00/u,
  );
  assert.equal(
    windowSummary({ ...screen, usage: null }, [], true, now).balance,
    "",
  );
});
test("CO-219 owner can distinguish request-specific daily exhaustion, reset and stale status", () => {
  const now = Date.parse("2032-03-01T00:00:00Z"),
    after = (ms: number) => new Date(now + ms).toISOString();
  const screen = {
    live: true,
    paused: false,
    expires: after(100000),
    usage: {
      at: after(0),
      used: 125,
      remaining: 875,
      limit: 1000,
      resetsAt: after(45000),
      expiresAt: after(90000),
      day: { remaining: 0, resetsAt: after(5000) },
      displayOnly: false as const,
    },
  };
  const noItems: never[] = [];
  const result = windowSummary(screen, noItems, true, now);
  assert.match(result.heading, /依頼別/u);
  assert.match(result.balance, /週次.*残り \$8\.75/u);
  assert.match(result.display, /24時間.*残り \$0\.00/u);
  assert.match(result.display, /24時間.*リセット/u);
  assert.match(result.display, /週次リセット/u);
  assert.match(result.display, /特典期限/u);
  assert.match(result.action, /24時間枠.*残り0/u);
  assert.doesNotMatch(result.action, /待機中|着手済み/u);
  assert.equal(result.delay, 5000);
  const old = windowSummary(screen, noItems, true, now + 5001);
  assert.equal(old.current, false);
  assert.match(old.heading, /更新が必要/u);
  assert.doesNotMatch(old.action, /今は受付できません/u);
  const displayOnly = windowSummary(
    { ...screen, usage: { ...screen.usage, displayOnly: true } },
    noItems,
    true,
    now,
  );
  assert.match(displayOnly.action, /表示専用/u);
  assert.doesNotMatch(displayOnly.action, /この依頼を拒否/u);
  const weekly = {
    ...screen,
    usage: {
      ...screen.usage,
      remaining: 0,
      used: 1000,
      day: { remaining: 250, resetsAt: after(5000) },
    },
  };
  const w = windowSummary(weekly, noItems, true, now);
  assert.match(w.action, /週次枠.*残り0/u);
  assert.doesNotMatch(w.action, /24時間枠.*残り0/u);
  assert.match(w.display, /24時間.*\$2\.50/u);
  for (const patch of [
    { resetsAt: after(0) },
    { expiresAt: after(-1000) },
    { at: after(1000) },
  ]) {
    assert.equal(
      windowSummary(
        { ...screen, usage: { ...screen.usage, ...patch } },
        noItems,
        true,
        now,
      ).current,
      false,
    );
  }
  const oldServer = windowSummary(
    {
      ...screen,
      usage: { at: after(0), used: 125, remaining: 875, limit: 1000 },
    },
    noItems,
    true,
    now,
  );
  assert.equal(oldServer.current, false);
  assert.match(oldServer.heading, /区分未確認.*更新が必要/u);
  assert.match(
    oldServer.display,
    /24時間枠は未確認.*週次リセット 未確認.*特典期限 未確認/u,
  );
  const rejected = {
    state: "refused",
    visual: null,
    screenEligible: true,
    error: "Duet の専用24時間枠は残り0です。",
  };
  assert.match(windowLabel(rejected, screen), /24時間枠.*残り0/u);
  assert.doesNotMatch(
    windowLabel({ ...rejected, error: "社長が取り消しました。" }, screen),
    /24時間枠/u,
  );
});

test("Duet handoffs stay distinct from manual copying and completed replies", () => {
  const screen = {
    live: true,
    paused: false,
    expires: "2031-02-03T00:00:00Z",
    usage: null,
  };
  const draft = { state: "draft", visual: null, screenEligible: true } as const;
  assert.match(windowLabel(draft, screen), /受付対象・受取待ち/u);
  assert.match(
    windowLabel({ ...draft, screenEligible: false }, screen),
    /対象外/u,
  );
  assert.match(
    windowLabel({ ...draft, state: "unknown", visual: "created" }, screen),
    /作成済み/u,
  );
  assert.match(
    windowLabel({ ...draft, state: "claimed", visual: "reserved" }, null),
    /再発行禁止/u,
  );
  assert.match(
    windowLabel({ ...draft, state: "answered", visual: "created" }, screen),
    /回答あり（未検証）/u,
  );
  assert.match(windowLabel({ ...draft, state: "claimed" }, null), /送信権/u);
  assert.match(
    screenStatus(screen, [], Date.parse("2031-02-01T00:00:00Z")),
    /操作が必要/u,
  );
});
