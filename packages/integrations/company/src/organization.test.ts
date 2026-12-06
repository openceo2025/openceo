import assert from "node:assert/strict";
import test from "node:test";

import {
  chartOf,
  organizationBrief,
  reportingProblem,
  roleFromText,
  withSecretary,
  type Organization,
} from "./organization.ts";

/**
 * The organization (ADR 0062). Fixed here: a role is a title and a mission
 * as the owner writes them; reporting lines cannot loop; the chart runs from
 * the owner down; and a brief names the employee's own role, says only the
 * owner changes it, and lists everybody else's.
 */

const people = [
  { id: "kei", name: "ケイ" },
  { id: "aoi", name: "アオイ" },
  { id: "hayate", name: "ハヤテ" },
];

const org: Organization = {
  roles: {
    kei: {
      title: "開発リーダー",
      mission: "開発を率いる。設計を決める。",
      reportsTo: "owner",
    },
    aoi: {
      title: "リサーチ担当",
      mission: "調べものをする。",
      reportsTo: "kei",
    },
  },
};

test("a role is a title on the first line and a mission below", () => {
  assert.deepEqual(
    roleFromText("開発リーダー\n開発を率いる。\n設計を決める。", "owner"),
    {
      title: "開発リーダー",
      mission: "開発を率いる。\n設計を決める。",
      reportsTo: "owner",
    },
  );
  assert.equal(roleFromText("\n本文だけ", "owner"), null);
  assert.equal(roleFromText(42, "owner"), null);
});

test("a reporting line cannot loop, point at oneself, or at nobody", () => {
  const ids = people.map((one) => one.id);
  assert.equal(reportingProblem(org, "kei", "owner", ids), null);
  assert.equal(reportingProblem(org, "hayate", "aoi", ids), null);
  assert.match(reportingProblem(org, "kei", "kei", ids) ?? "", /自分自身/u);
  assert.match(reportingProblem(org, "kei", "aoi", ids) ?? "", /下にいる/u);
  assert.match(reportingProblem(org, "kei", "ghost", ids) ?? "", /いません/u);
});

test("the chart runs from the owner down", () => {
  assert.deepEqual(
    chartOf(org, people).map((one) => `${one.depth}:${one.id}`),
    ["1:kei", "2:aoi", "1:hayate"],
  );
});

test("a brief names one's own name tag, who changes it, and leaves the rest to the table", () => {
  const brief = organizationBrief(org, people, "aoi").join("\n");
  assert.match(brief, /役職: リサーチ担当/u);
  assert.match(brief, /上司: ケイ/u);
  assert.match(brief, /社長か、社長にそう頼まれた社員だけ/u);
  assert.match(brief, /「組織表」に社長が書いています/u);
  // The role tree no longer describes the company (CO-084, ADR 0108).
  assert.doesNotMatch(brief, /^# 組織$/mu);
  assert.doesNotMatch(brief, /ケイ: 開発リーダー/u);
  assert.match(
    organizationBrief(org, people, "hayate").join("\n"),
    /まだ決まっていません/u,
  );
});

test("a brief says 秘書 is a title, not the post, until the owner appoints them", () => {
  const titled: Organization = {
    roles: {
      ...org.roles,
      hayate: { title: "秘書", mission: "", reportsTo: "owner" },
      aoi: { title: "秘書", mission: "", reportsTo: "owner" },
    },
    secretary: "aoi",
  };
  const unappointed = organizationBrief(titled, people, "hayate").join("\n");
  assert.match(unappointed, /メニューから秘書を任命して/u);
  assert.match(unappointed, /役職: 秘書/u);
  const appointed = organizationBrief(
    withSecretary(titled),
    people,
    "aoi",
  ).join("\n");
  assert.doesNotMatch(appointed, /メニューから秘書を任命して/u);
  assert.match(appointed, /役職: 秘書/u);
});
