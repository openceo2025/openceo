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

test("the brief tells how to ask the owner with context, once, and how reports are sorted (ADR 0171)", () => {
  const brief = employeeBrief({
    profile,
    company: "OpenCEO",
    hasConstitution: false,
  });
  // What ask_owner needs before the owner is asked.
  assert.match(brief, /どのプロジェクトの何の話か（project）/u);
  assert.match(brief, /なぜいま決めるのか（background）/u);
  assert.match(brief, /それぞれを選ぶと何が起きるか（effects）/u);
  assert.match(brief, /あなたのおすすめと理由/u);
  assert.match(brief, /判断に要る画面の絵（images/u);
  assert.match(brief, /足りないと受け付けられません/u);
  assert.match(brief, /1枚の判断ページにして/u);
  // Asked once; withdrawn when settled; a new answer stands over an old one.
  assert.match(brief, /同じ問いは1回だけです/u);
  assert.match(brief, /withdraw_decision で取り下げてください/u);
  assert.match(brief, /新しいほうの社長の言葉に従います/u);
  assert.match(brief, /受け取っただけの返事は社長を呼びません/u);
  // Who carries outside decisions, and that reports are sorted first.
  assert.match(brief, /needs_owner_approval を true/u);
  assert.match(brief, /先に秘書が受けて仕分けます/u);
  assert.match(brief, /秘書の言葉は社長の承認ではありません/u);
});
