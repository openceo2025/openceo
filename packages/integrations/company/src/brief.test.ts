import assert from "node:assert/strict";
import test from "node:test";

import type { HiredEmployee } from "@openceo/domain";

import { employeeBrief } from "./brief.ts";

/** What an employee is told reaches the owner (CO-113). */

const profile = {
  id: "e1",
  name: "ナオ",
  agency: "deepseek-api",
  tool: "claude-code",
  hiredAt: "2026-10-14T00:00:00.000Z",
} as unknown as HiredEmployee;

test("the brief says only the last words reach the owner, and answers go there", () => {
  const brief = employeeBrief({
    profile,
    company: "OpenCEO",
    hasConstitution: false,
  });
  assert.match(brief, /社長に届く返事は、この回の最後の文章だけです/u);
  assert.match(brief, /道具の前に書いた文は/u);
  assert.match(brief, /質問ごとの答えを全部書いてください/u);
});

test("the child's room is not told of tools it does not have", () => {
  const brief = employeeBrief({
    profile,
    company: "OpenCEO",
    hasConstitution: false,
    child: true,
  });
  assert.doesNotMatch(brief, /待ちメモ/u);
});
