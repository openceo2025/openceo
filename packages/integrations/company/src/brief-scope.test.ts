import assert from "node:assert/strict";
import test from "node:test";

import type { HiredEmployee } from "@openceo/domain";

import { employeeBrief } from "./brief.ts";
import {
  COMPANY_SHAPE_TOOLS,
  PUBLISHER_TOOLS,
  practiceReaches,
  reachOf,
  toolsOff,
  topicsOf,
  type ReachSource,
} from "./brief-scope.ts";
import {
  NO_IMPROVEMENTS,
  practicesBrief,
  type Practice,
} from "./improvement.ts";

/** What of the company reaches whom (CO-139, ADR 0153). */

const STANDING =
  "公開・送信・支払いには社長の具体的な依頼が必要。R10/PC操作はP2とreserve_foundation/release_foundationを守る。";

const SOURCE: ReachSource = {
  organization: {
    secretary: "aoi",
    roles: {
      aoi: { title: "秘書", mission: "" },
      kai: { title: "秘書", mission: "" },
      hayate: {
        title: "毎日開発リーダー",
        mission: `なんでも毎日開発チーム：開発テーマを小さな成果物にする。\n${STANDING}`,
      },
      asahi: { title: "毎日開発 Codex担当", mission: STANDING },
      towa: { title: "ロブロックス担当", mission: "" },
      riku: { title: "にっち発信リーダー", mission: "" },
      yui: { title: "冠 Codex担当", mission: "" },
    },
  },
  teams: [
    {
      name: "なんでも毎日開発チーム",
      about: `社長が選んだ開発テーマを小さな成果物にする。テーマや投稿、繰り返し予定を勝手に作らない。\n${STANDING}`,
      members: ["hayate", "asahi"],
      leaders: ["hayate"],
    },
    {
      name: "Robloxチーム",
      about: `既存のRoblox制作・検証・発信を引き継いで進める。\n${STANDING}`,
      members: ["towa"],
      leaders: [],
    },
    {
      name: "にっち発信チーム",
      about: `にっちの調査・記事・発信を担当する。\n${STANDING}`,
      members: ["riku", "asahi-not"],
      leaders: ["riku"],
    },
    {
      name: "冠チーム",
      about: `クライアントの制作・発信を引き継ぐ。\n${STANDING}`,
      members: ["yui"],
      leaders: [],
    },
  ],
  postingLevels: { riku: "free", yui: "forbidden" },
  duties: {
    kai: [
      { duty: "KPI を聞いて報告", project: "openceo-publisher", where: "" },
    ],
  },
  schedules: [
    { employeeId: "riku", text: "にっちの見出し画像を作る", project: "r10" },
  ],
};

const practice = (id: string, text: string): Practice => ({
  id,
  text,
  reason: "",
  by: "社長",
  adoptedAt: "2026-12-01T00:00:00.000Z",
  ownerDecided: false,
  retiredAt: null,
  retiredReason: "",
});

const PRACTICES = [
  practice("P1", "R10 で X の投稿ページを待つときは「View」を入れる。"),
  practice("P2", "note のバッチを出す前に RSS で本数を数える。"),
  practice("P3", "Roblox の place を公開するときは毎回この順で行う。"),
  practice("P4", "GPUを使う仕事は reserve_foundation で順番を取る。"),
  practice("P5", "tools/upload_shorts_next.py は -X utf8 で実行する。"),
  practice("P6", "Zombies の公開は publish-place.mjs merged を使う。"),
  practice(
    "P7",
    "record_schedule_result のキー名を current と daily で揃える。",
  ),
  practice("P8", "YouTube Studio のタブが白いときは開き直す。"),
];

test("a practice is about the topics its words name, and one naming none is everybody's", () => {
  assert.deepEqual([...topicsOf("R10 で X の投稿ページ")].sort(), ["r10", "x"]);
  assert.deepEqual([...topicsOf("Excel と Codex と note_my_duty")], []);
  assert.deepEqual([...topicsOf("にっちの note 記事")], ["note"]);
  assert.deepEqual([...topicsOf(".rbxlx を Studio で開く")], ["roblox"]);
  assert.deepEqual([...topicsOf("ComfyUI へ POST /free")], ["gpu"]);
  // "投稿" alone is not posting: rules say not to post, too.
  assert.deepEqual([...topicsOf("テーマや投稿を勝手に作らない")], []);
  const nobody = reachOf(SOURCE, "asahi");
  assert.equal(practiceReaches(PRACTICES[6]!.text, nobody), true);
  assert.equal(practiceReaches(PRACTICES[0]!.text, nobody), false);
});

test("the company's standing rules in every team say nothing about one person's work", () => {
  const asahi = reachOf(SOURCE, "asahi");
  assert.deepEqual([...asahi.topics], [], "R10 in the shared line is not read");
  assert.equal(asahi.secretary, false);
  assert.equal(asahi.leader, false);
});

test("reach comes from role, teams, duties, schedules and posting level", () => {
  assert.deepEqual([...reachOf(SOURCE, "towa").topics], ["roblox"]);
  const riku = reachOf(SOURCE, "riku");
  for (const t of ["publisher", "r10", "x", "note", "youtube", "gpu"] as const)
    assert.ok(riku.topics.has(t), t);
  assert.ok(reachOf(SOURCE, "kai").topics.has("publisher"), "a duty there");
  // Forbidden to post: no posting from the level, and 発信 in a team's words
  // is not Publisher work.
  assert.equal(reachOf(SOURCE, "yui").topics.has("publisher"), false);
});

test("the secretary has every topic; a leader is not given their members' topics", () => {
  const aoi = reachOf(SOURCE, "aoi");
  assert.equal(aoi.secretary, true);
  assert.equal(aoi.topics.size, 7);
  assert.equal(reachOf(SOURCE, "kai").secretary, true, "by the title");
  const hayate = reachOf(SOURCE, "hayate");
  assert.equal(hayate.leader, true);
  assert.deepEqual([...hayate.topics], []);
});

test("a work run adds what its project and its words are about", () => {
  const run = reachOf(SOURCE, "asahi", {
    project: "r10",
    folder: "C:/work/r10",
    said: "にっちの X 告知を投稿して",
  });
  for (const t of ["r10", "x", "publisher"] as const)
    assert.ok(run.topics.has(t), t);
  const asked = reachOf(SOURCE, "yui", {
    project: "",
    folder: "",
    said: "",
    publisher: true,
  });
  assert.ok(asked.topics.has("publisher"), "Publisher's own ask");
});

test("the brief carries only the practices of their work and says where the rest are", () => {
  const improvements = { ...NO_IMPROVEMENTS, practices: PRACTICES };
  const all = practicesBrief(improvements).join("\n");
  for (const one of PRACTICES)
    assert.match(all, new RegExp(`\\[${one.id}\\]`, "u"));

  const dev = practicesBrief(improvements, reachOf(SOURCE, "asahi")).join("\n");
  assert.match(dev, /\[P7\]/u);
  for (const id of ["P1", "P2", "P3", "P4", "P5", "P6", "P8"])
    assert.doesNotMatch(dev, new RegExp(`\\[${id}\\]`, "u"), id);
  assert.match(dev, /ほかの 7 件/u);
  assert.match(dev, /list_practices で全部を読んで/u);

  const towa = practicesBrief(improvements, reachOf(SOURCE, "towa")).join("\n");
  for (const id of ["P3", "P6", "P7"])
    assert.match(towa, new RegExp(`\\[${id}\\]`, "u"));
  assert.doesNotMatch(towa, /\[P1\]/u);

  const riku = practicesBrief(improvements, reachOf(SOURCE, "riku")).join("\n");
  for (const id of ["P1", "P2", "P4", "P5", "P7", "P8"])
    assert.match(riku, new RegExp(`\\[${id}\\]`, "u"), id);
  assert.doesNotMatch(riku, /\[P3\]/u);

  const aoi = practicesBrief(improvements, reachOf(SOURCE, "aoi")).join("\n");
  assert.doesNotMatch(aoi, /ほかの/u, "the secretary reads them all");
});

test("the tools that change the company go to the secretary and leaders; Publisher's to posting", () => {
  const off = (id: string) => new Set(toolsOff(reachOf(SOURCE, id)));
  for (const tool of COMPANY_SHAPE_TOOLS) {
    assert.ok(off("asahi").has(tool), tool);
    assert.ok(!off("hayate").has(tool), `leader ${tool}`);
    assert.ok(!off("aoi").has(tool), `secretary ${tool}`);
  }
  for (const tool of PUBLISHER_TOOLS) {
    assert.ok(off("asahi").has(tool), tool);
    assert.ok(!off("riku").has(tool), `posting ${tool}`);
  }
  for (const always of [
    "assign_work",
    "talk_to_colleague",
    "hold_account",
    "list_practices",
  ]) {
    assert.ok(!off("asahi").has(always), always);
  }
});

const profile = {
  id: "asahi",
  name: "アサヒ",
  agency: "openai-plan",
  tool: "codex",
  hiredAt: "2026-10-14T00:00:00.000Z",
} as unknown as HiredEmployee;

test("the Publisher paragraph and the company-shaping lines follow the reach", () => {
  const member = employeeBrief({
    profile,
    company: "OpenCEO",
    hasConstitution: false,
    reach: reachOf(SOURCE, "asahi"),
  });
  assert.doesNotMatch(member, /# Publisher/u);
  assert.doesNotMatch(member, /add_project で足して/u);
  assert.match(member, /秘書かリーダーに talk_to_colleague で回して/u);

  const posting = employeeBrief({
    profile,
    company: "OpenCEO",
    hasConstitution: false,
    reach: reachOf(SOURCE, "riku"),
  });
  assert.match(posting, /# Publisher/u);
  assert.match(posting, /add_project で足して/u, "a leader");

  const unscoped = employeeBrief({
    profile,
    company: "OpenCEO",
    hasConstitution: false,
  });
  assert.match(unscoped, /# Publisher/u, "without a reach, all of it");
});
