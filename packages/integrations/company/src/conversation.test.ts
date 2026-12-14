import assert from "node:assert/strict";
import test from "node:test";

import { logForRoom, type LogEntry } from "./conversation.ts";

/**
 * The company's conversation as each room reads it (ADR 0167): a
 * schedule's words are told apart from the owner speaking, and what was
 * asked is never cut.
 */

const names = new Map([
  ["sora", "ソラ"],
  ["riku", "リク"],
]);

const at = "2026-12-14T04:00:00.000Z";

test("a schedule's words say 予定, the owner's say 社長, each with the turn they began (ADR 0167)", () => {
  const entries: LogEntry[] = [
    {
      at,
      from: "owner",
      to: "sora",
      text: "（予約していたこと）（毎日 03:00）定期の確認をして",
      turnId: "aaaaaaaa-1111-2222-3333-444444444444",
      via: "schedule",
    },
    // Kept before the mark existed: told by its words.
    { at, from: "owner", to: "riku", text: "（予約していたこと）古い予定" },
    {
      at,
      from: "owner",
      to: "sora",
      text: "おはよう",
      turnId: "bbbbbbbb-1111-2222-3333-444444444444",
    },
  ];
  const room = logForRoom(entries, names, "sora");
  assert.match(
    room,
    /予定 → ソラ（あなた）: （予約していたこと）（毎日 03:00）定期の確認をして（turn aaaaaaaa）/u,
  );
  assert.match(room, /予定 → リク: （予約していたこと）古い予定/u);
  assert.match(room, /社長 → ソラ（あなた）: おはよう（turn bbbbbbbb）/u);
  assert.match(room, /「予定 →」は、予約（定期予定）/u);
});

test("what the owner or a schedule asked is kept whole; other long words are cut (ADR 0167)", () => {
  const long = `${"あ".repeat(1500)}最後の指示`;
  const room = logForRoom(
    [
      { at, from: "owner", to: "riku", text: long },
      {
        at,
        from: "owner",
        to: "riku",
        text: `（予約していたこと）${long}`,
        via: "schedule",
      },
      { at, from: "riku", to: "owner", text: long },
    ],
    names,
    "sora",
  );
  const lines = room.split("\n").filter((one) => one.startsWith("- "));
  assert.equal(lines.length, 3);
  assert.ok(lines[0]!.endsWith("最後の指示"));
  assert.ok(lines[1]!.endsWith("最後の指示"));
  assert.ok(lines[2]!.endsWith("…"));
});
