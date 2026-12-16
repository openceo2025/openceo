import assert from "node:assert/strict";
import test from "node:test";

import {
  MAX_PEOPLE_ASKED,
  NARROWEST_ACCESS,
  asksToHire,
  freeName,
  hireRecordsFrom,
  peopleAsked,
} from "./hiring.ts";

test("the people the owner's words name are added up", () => {
  assert.equal(peopleAsked("改善チームに2人追加して"), 2);
  assert.equal(
    peopleAsked(
      "改善チームに2人追加して。そのあと秘書チームにさらに4人追加して",
    ),
    6,
  );
  // Either width of digit, 名 as well as 人, a space between.
  assert.equal(peopleAsked("３名 採用して"), 3);
  assert.equal(peopleAsked("あと 2 人ほしい"), 2);
  // Written out, and said aloud.
  assert.equal(peopleAsked("二人迎えて"), 2);
  assert.equal(peopleAsked("十二人ふやして"), 12);
  assert.equal(peopleAsked("二十人"), 20);
  assert.equal(peopleAsked("Fableをふたり、Opusをひとり"), 3);
});

test("what is not a count of people is not counted, and no number is nobody", () => {
  assert.equal(peopleAsked("社員を追加して"), 0);
  assert.equal(peopleAsked("何人か迎えて"), 0);
  assert.equal(peopleAsked("3人目の名前を変えて"), 0);
  assert.equal(peopleAsked("2名前のところ"), 0);
  assert.equal(peopleAsked("Opus 5.5 の high で"), 0);
  assert.equal(peopleAsked(""), 0);
  // A misheard number hires no more than the room could ever hold.
  assert.equal(peopleAsked("999人追加して"), MAX_PEOPLE_ASKED);
});

test("asking for somebody to join is told from other talk of people", () => {
  for (const words of [
    "2人追加して",
    "もうひとり迎えて",
    "3人採用して",
    "あと2人ほしい",
    "チームに2人入れて",
    "hire two more",
  ])
    assert.equal(asksToHire(words), true, words);
  for (const words of ["3人で分担して", "再起動していいよ", "2人に聞いて"])
    assert.equal(asksToHire(words), false, words);
});

test("a free name is the first candidate nobody has, or none", () => {
  assert.equal(freeName([]), "ソラ");
  assert.equal(freeName(["ソラ", "ユイ"]), "カイ");
  const taken: string[] = [];
  for (let next = freeName(taken); next !== null; next = freeName(taken))
    taken.push(next);
  assert.equal(new Set(taken).size, taken.length);
  assert.equal(freeName(taken), null);
});

test("hire records are read back whole or not at all, and the access is the least", () => {
  const one = {
    turnId: "t1",
    employeeId: "e1",
    name: "ユイ",
    by: "e0",
    at: "2026-12-16T00:00:00.000Z",
  };
  assert.deepEqual(hireRecordsFrom({ hires: [one, { turnId: "t2" }, 3] }), [
    one,
  ]);
  assert.deepEqual(hireRecordsFrom(null), []);
  assert.deepEqual(hireRecordsFrom({ hires: "x" }), []);
  assert.equal(NARROWEST_ACCESS, "careful");
});
