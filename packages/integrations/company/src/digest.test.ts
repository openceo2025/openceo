import assert from "node:assert/strict";
import test from "node:test";

import {
  digestLines,
  digestTitle,
  isDigest,
  latestSlot,
  type DigestInput,
} from "./digest.ts";

/**
 * The morning and evening report (ADR 0153): three lines from the company's
 * own records, at 8:00 and 21:00 on the owner's clock.
 */

const TOKYO = "Asia/Tokyo";
const NOTHING: DigestInput = {
  requests: [],
  work: [],
  progress: [],
  defaulted: [],
  stopped: [],
  decisions: [],
  approvals: [],
  ownerWaits: [],
};

test("three lines: what moved, what stopped with why and when back, and what needs the owner", () => {
  const said = digestLines({
    requests: [{ name: "ソラ", said: "記事を書いて" }],
    work: [
      { name: "リク", said: "テストを直して" },
      { name: "リク", said: "一覧のページを作って、見出しも付けてください" },
    ],
    progress: [{ name: "ソラ", line: "下書きを1本進めました" }],
    defaulted: [],
    stopped: [
      { name: "ナオ", why: "利用枠", back: "12/07 18:00" },
      { name: "ミオ", why: "ログイン切れ", back: "" },
    ],
    decisions: [{ name: "ソラ", question: "X の投稿を再開しますか？" }],
    approvals: ["リク"],
    ownerWaits: [{ name: "ナオ", what: "ログインし直してください" }],
  });
  assert.deepEqual(said.lines, [
    "進んだこと: 依頼1件・作業2件・自律1件（ソラ「記事を書いて」、リク「テストを直して」、リク「一覧のページを作って、見出しも付…」 ほか）",
    "止まっていること: ナオ（利用枠・12/07 18:00に戻る）、ミオ（ログイン切れ）",
    "社長に要ること: 判断1件（ソラ「X の投稿を再開しますか？」）・許可1件（リク）・社長の操作1件（ナオ「ログインし直してください」）",
  ]);
  assert.deepEqual(said.counts, [4, 2, 3]);
});

test("a decision that went on with its default is said first among what moved (ADR 0175)", () => {
  const said = digestLines({
    ...NOTHING,
    defaulted: [{ name: "ソラ", question: "題はAとB？", answer: "A" }],
  });
  assert.equal(
    said.lines[0],
    "進んだこと: 既定で進めた判断1件（ソラ「題はAとB？」は既定の「A」）",
  );
  assert.deepEqual(said.counts, [1, 0, 0]);
});

test("a quiet half day says so in each line, with nothing to count", () => {
  assert.deepEqual(digestLines(NOTHING), {
    lines: [
      "進んだこと: なし",
      "止まっていること: なし",
      "社長に要ること: なし",
    ],
    counts: [0, 0, 0],
  });
});

test("each line stays short enough for a notification, however much happened", () => {
  const many = digestLines({
    ...NOTHING,
    stopped: Array.from({ length: 30 }, (_, index) => ({
      name: `社員${String(index)}`,
      why: "利用枠",
      back: "12/07 18:00",
    })),
  });
  assert.equal(many.lines[1].length, 160);
  assert.ok(many.lines[1].endsWith("…"));
  assert.equal(many.counts[1], 30);
});

test("the report's time is the newest 8:00 or 21:00 that has come on the owner's clock", () => {
  const slot = (clock: string) => {
    const found = latestSlot(new Date(`${clock}:00+09:00`), TOKYO);
    return `${found.time} ${found.at.toISOString()}`;
  };
  assert.equal(slot("2026-12-07T07:59"), "21:00 2026-12-06T12:00:00.000Z");
  assert.equal(slot("2026-12-07T08:00"), "08:00 2026-12-06T23:00:00.000Z");
  assert.equal(slot("2026-12-07T12:00"), "08:00 2026-12-06T23:00:00.000Z");
  assert.equal(slot("2026-12-07T21:00"), "21:00 2026-12-07T12:00:00.000Z");
  assert.equal(slot("2026-12-07T23:59"), "21:00 2026-12-07T12:00:00.000Z");
  // Another clock: the same moment is another report.
  const utc = latestSlot(new Date("2026-12-07T09:00:00.000Z"), "UTC");
  assert.equal(utc.time, "08:00");
  assert.equal(utc.at.toISOString(), "2026-12-07T08:00:00.000Z");
});

test("the title says morning or evening, and when, as the owner reads the clock", () => {
  assert.equal(
    digestTitle("08:00", new Date("2026-12-06T23:00:00.000Z"), TOKYO),
    "朝の報告（12/07 08:00）",
  );
  assert.equal(
    digestTitle("21:00", new Date("2026-12-07T12:00:00.000Z"), TOKYO),
    "夜の報告（12/07 21:00）",
  );
});

test("only a whole report is read back from what was kept", () => {
  assert.ok(
    isDigest({
      id: "20261206T230000000Z",
      at: "2026-12-06T23:00:10.000Z",
      title: "朝の報告（12/07 08:00）",
      lines: ["a", "b", "c"],
      counts: [1, 0, 0],
    }),
  );
  assert.equal(isDigest({ id: "x", at: "y", title: "z", lines: ["a"] }), false);
  assert.equal(isDigest(null), false);
});
