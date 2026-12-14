import assert from "node:assert/strict";
import { test } from "node:test";

import {
  NO_TEAMS,
  TEAM_LIMITS,
  keptTeams,
  leadsTeamOf,
  teamsBrief,
  teamsFrom,
  teamsOf,
  type Teams,
} from "./teams.ts";

const PEOPLE = ["nao", "mitsuki", "ren", "tsumugi"];
const NAMES = [
  { id: "nao", name: "ナオ" },
  { id: "mitsuki", name: "ミツキ" },
  { id: "ren", name: "レン" },
  { id: "tsumugi", name: "ツムギ" },
];
let made = 0;
const newId = () => `team-${String((made += 1))}`;
const AT = "2026-11-05T06:00:00.000Z";

function checked(value: unknown): Teams {
  const teams = teamsFrom(value, PEOPLE, AT, newId);
  assert.notEqual(typeof teams, "string", String(teams));
  return teams as Teams;
}

test("a team is free words with members and leaders; many teams and many leaders are fine", () => {
  const teams = checked({
    teams: [
      {
        name: "  発信 　チーム ",
        about: "note と X に出す。\r\n止まらないように回す。",
        members: ["mitsuki", "ren"],
        leaders: ["nao", "mitsuki"],
      },
      { name: "にっち", members: ["nao", "tsumugi"], leaders: [] },
    ],
  });
  assert.equal(teams.updatedAt, AT);
  const [first, second] = teams.teams;
  assert.equal(first?.name, "発信 チーム");
  assert.equal(first?.about, "note と X に出す。\n止まらないように回す。");
  assert.deepEqual(first?.leaders, ["nao", "mitsuki"]);
  // A leader not named as a member is one.
  assert.deepEqual(first?.members, ["mitsuki", "ren", "nao"]);
  assert.deepEqual(second?.leaders, [], "a team may have no leader");
  // One person in two teams.
  assert.deepEqual(
    teamsOf(teams, "nao").map((one) => one.name),
    ["発信 チーム", "にっち"],
  );
  assert.ok(first?.id && second?.id && first.id !== second.id);
});

test("a team keeps its id when renamed, and a copied id is not shared", () => {
  const teams = checked([
    { id: "keep-me", name: "新しい名前", members: [] },
    { id: "keep-me", name: "写し", members: [] },
  ]);
  assert.equal(teams.teams[0]?.id, "keep-me");
  assert.notEqual(teams.teams[1]?.id, "keep-me");
});

test("teams that cannot be kept are refused with the reason", () => {
  const refused = (value: unknown, reason: RegExp) => {
    const result = teamsFrom(value, PEOPLE, AT, newId);
    assert.equal(typeof result, "string");
    assert.match(result as string, reason);
  };
  refused("nope", /形が読めません/u);
  refused([{ name: " " }], /名前のない/u);
  refused([{ name: "a" }, { name: "a" }], /2つあります/u);
  refused([{ name: "x".repeat(TEAM_LIMITS.name + 1) }], /文字までです/u);
  refused([{ name: "a", about: 3 }], /説明が読めません/u);
  refused([{ name: "a", about: "x".repeat(TEAM_LIMITS.about + 1) }], /説明は/u);
  refused([{ name: "a", members: ["stranger"] }], /メンバーに、会社にいない/u);
  refused([{ name: "a", leaders: ["stranger"] }], /リーダーに、会社にいない/u);
  refused([{ name: "a", leaders: "nao" }], /リーダーが読めません/u);
  refused(
    Array.from({ length: TEAM_LIMITS.teams + 1 }, (_, i) => ({
      name: `t${String(i)}`,
    })),
    /までです/u,
  );
});

test("teams read back leave out anybody who has left", () => {
  const kept = keptTeams(
    {
      version: 1,
      updatedAt: AT,
      teams: [
        {
          id: "a",
          name: "発信",
          about: "",
          members: ["ren", "gone"],
          leaders: ["gone", "nao"],
        },
        { name: "no id" },
      ],
    },
    PEOPLE,
  );
  assert.equal(kept.teams.length, 1);
  assert.deepEqual(kept.teams[0]?.leaders, ["nao"]);
  assert.deepEqual(kept.teams[0]?.members, ["ren", "nao"]);
  assert.equal(kept.updatedAt, AT);
  assert.deepEqual(keptTeams(null, PEOPLE), NO_TEAMS);
});

test("a leader may hand work to the members of their own team only", () => {
  const teams = checked([
    { name: "発信", members: ["mitsuki", "ren"], leaders: ["nao"] },
    { name: "にっち", members: ["tsumugi", "nao"], leaders: ["tsumugi"] },
  ]);
  assert.equal(leadsTeamOf(teams, "nao", "mitsuki"), true);
  assert.equal(leadsTeamOf(teams, "nao", "ren"), true);
  assert.equal(
    leadsTeamOf(teams, "nao", "tsumugi"),
    false,
    "nao is only a member of にっち",
  );
  assert.equal(
    leadsTeamOf(teams, "mitsuki", "ren"),
    false,
    "a member is not a leader",
  );
  assert.equal(leadsTeamOf(teams, "tsumugi", "nao"), true);
  assert.equal(leadsTeamOf(NO_TEAMS, "nao", "ren"), false);
});

test("the brief says one's teams, who leads each, and what a leader does", () => {
  const teams = checked([
    {
      name: "発信",
      about: "OpenCEO の発信を回す。",
      members: ["mitsuki", "ren"],
      leaders: ["nao"],
    },
    { name: "にっち", members: ["tsumugi", "nao"], leaders: ["tsumugi"] },
  ]);
  const lead = teamsBrief(teams, NAMES, "nao").join("\n");
  assert.match(lead, /^# チーム$/mu);
  assert.match(
    lead,
    /あなたは「発信」（リーダー）、「にっち」に入っています。/u,
  );
  assert.match(lead, /^## 発信（あなたのチーム）$/mu);
  assert.match(lead, /^> OpenCEO の発信を回す。$/mu);
  assert.match(lead, /- リーダー: ナオ\n- メンバー: ミツキ、レン/u);
  assert.match(lead, /^## チームリーダーとして$/mu);
  assert.match(lead, /assign_work で仕事を回せます/u);
  assert.match(lead, /コードを書いても/u);
  assert.match(lead, /社長の承認の決まりは変わりません/u);

  const member = teamsBrief(teams, NAMES, "ren").join("\n");
  assert.doesNotMatch(member, /チームリーダーとして/u);
  assert.match(member, /リーダーの言葉は、社長の承認にはなりません/u);
  // Other teams: one line with whom to ask, not what they are for (CO-139).
  assert.match(member, /^- にっち: ツムギ$/mu, "other teams are named");
  assert.doesNotMatch(member, /^## にっち/mu);
  const outside = teamsBrief(teams, NAMES, "tsumugi").join("\n");
  assert.match(outside, /^- 発信: ナオ$/mu);
  assert.doesNotMatch(
    outside,
    /OpenCEO の発信を回す/u,
    "not another team's words",
  );

  const nobody = teamsBrief(checked([]), NAMES, "ren");
  assert.deepEqual(nobody, [], "no teams, nothing said");
});
