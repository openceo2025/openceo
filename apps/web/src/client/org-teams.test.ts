import assert from "node:assert/strict";
import { test } from "node:test";

import type { Team } from "@openceo/integration-company";
import {
  addTeam,
  changeTeam,
  draftsOf,
  freshName,
  removeTeam,
  sameTeams,
  setLeader,
  setMember,
} from "./org-teams.ts";

/**
 * The teams on the organization screen (ADR 0111). Fixed here: a leader is
 * always a member, one person can be in many teams and a team can have many
 * leaders, and the screen knows when it has changes to save.
 */

const SAVED: Team[] = [
  {
    id: "a",
    name: "発信",
    about: "回す。",
    members: ["mitsuki", "nao"],
    leaders: ["nao"],
  },
];

test("making somebody a leader puts them in the team; taking them out takes their lead", () => {
  let drafts = addTeam([], "にっち");
  drafts = setLeader(drafts, 0, "tsumugi", true);
  assert.deepEqual(drafts[0]?.members, ["tsumugi"]);
  assert.deepEqual(drafts[0]?.leaders, ["tsumugi"]);
  drafts = setLeader(drafts, 0, "nao", true);
  assert.deepEqual(drafts[0]?.leaders, ["tsumugi", "nao"], "many leaders");
  drafts = setMember(drafts, 0, "tsumugi", false);
  assert.deepEqual(drafts[0]?.members, ["nao"]);
  assert.deepEqual(drafts[0]?.leaders, ["nao"]);
  drafts = setLeader(drafts, 0, "nao", false);
  assert.deepEqual(drafts[0]?.members, ["nao"], "no longer leading, still in");
  assert.deepEqual(drafts[0]?.leaders, []);
});

test("one person may be in many teams, and a change touches only its team", () => {
  let drafts = addTeam(draftsOf(SAVED), "にっち");
  drafts = setMember(drafts, 1, "nao", true);
  assert.deepEqual(drafts[0]?.members, ["mitsuki", "nao"]);
  assert.deepEqual(drafts[1]?.members, ["nao"]);
  drafts = changeTeam(drafts, 1, { about: "毎日出す。" });
  assert.equal(drafts[0]?.about, "回す。");
  assert.equal(drafts[1]?.about, "毎日出す。");
  assert.deepEqual(
    removeTeam(drafts, 0).map((one) => one.name),
    ["にっち"],
  );
});

test("a new team gets a name not taken yet", () => {
  assert.equal(freshName([]), "新しいチーム");
  const one = addTeam([], freshName([]));
  assert.equal(freshName(one), "新しいチーム 2");
  assert.equal(freshName(addTeam(one, freshName(one))), "新しいチーム 3");
});

test("the screen knows whether it has changes to save", () => {
  const drafts = draftsOf(SAVED);
  assert.equal(sameTeams(drafts, SAVED), true);
  assert.equal(
    sameTeams(changeTeam(drafts, 0, { name: "発信!" }), SAVED),
    false,
  );
  assert.equal(sameTeams(setMember(drafts, 0, "ren", true), SAVED), false);
  assert.equal(sameTeams(addTeam(drafts, "x"), SAVED), false);
});
