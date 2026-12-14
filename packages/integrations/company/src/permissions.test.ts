import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  DEFAULT_POSTING_LEVEL,
  PERMISSIONS,
  POSTING_LEVELS,
  POSTING_LEVEL_LABELS,
  isPostingLevel,
  isPostingLevelRecord,
  permissionsBrief,
  postingDecision,
  postingLevelFrom,
  postingLevelsFromLegacy,
  type PostingLevelRecord,
} from "./permissions.ts";
import { CompanyStore } from "./store.ts";

test("permissions are one list of definitions the panel draws from (ADR 0130)", () => {
  assert.deepEqual(
    PERMISSIONS.map((one) => [one.id, one.kind]),
    [
      ["access", "level"],
      ["posting", "level"],
      ["artifact", "level"],
    ],
  );
  assert.deepEqual(
    PERMISSIONS[0]?.options?.map((one) => one.value),
    ["careful", "standard", "trusted"],
  );
  assert.deepEqual(
    PERMISSIONS[1]?.options?.map((one) => [one.value, one.label]),
    [
      ["forbidden", "禁止"],
      ["ask", "承認が必要"],
      ["free", "確認なしで発信できる"],
    ],
  );
});

test("a posting level is one of three, and the default is forbidden", () => {
  assert.deepEqual([...POSTING_LEVELS], ["forbidden", "ask", "free"]);
  assert.deepEqual(POSTING_LEVEL_LABELS, {
    forbidden: "禁止",
    ask: "承認が必要",
    free: "確認なしで発信できる",
  });
  assert.equal(DEFAULT_POSTING_LEVEL, "forbidden");
  for (const one of POSTING_LEVELS) assert.equal(isPostingLevel(one), true);
  for (const bad of ["", "allow", "yes", 1, null, undefined])
    assert.equal(isPostingLevel(bad), false, String(bad));
});

test("the owner's level is checked, and keeps when and where it was set", () => {
  const kept = postingLevelFrom("free", "2026-11-08T11:50:00.000Z", "PC");
  assert.ok(!("problem" in kept));
  assert.equal(kept.level, "free");
  assert.equal(kept.setAt, "2026-11-08T11:50:00.000Z");
  const refused = postingLevelFrom("all", "", "PC");
  assert.ok("problem" in refused);
  assert.match(
    refused.problem,
    /「禁止」「承認が必要」「確認なしで発信できる」/u,
  );
  assert.equal(
    isPostingLevelRecord({
      level: "ask",
      setAt: "2026-11-08T11:50:00.000Z",
      setFrom: "PC",
    }),
    true,
  );
  assert.equal(isPostingLevelRecord({ level: "ask" }), false);
  assert.equal(
    isPostingLevelRecord({ level: "all", setAt: "", setFrom: "" }),
    false,
  );
});

test("the one posting rule: forbidden never, owner words strongest, ask needs them, free does not", () => {
  const forbidden = postingDecision("forbidden", false);
  assert.equal(forbidden.action, "refuse");
  // Even the owner's words cannot open a forbidden employee.
  const forbiddenWithOwner = postingDecision("forbidden", true);
  assert.equal(forbiddenWithOwner.action, "refuse");
  assert.ok("problem" in forbiddenWithOwner);
  assert.match(forbiddenWithOwner.problem, /禁止/u);

  assert.deepEqual(postingDecision("ask", true), { action: "owner" });
  assert.deepEqual(postingDecision("free", true), { action: "owner" });

  const ask = postingDecision("ask", false);
  assert.equal(ask.action, "refuse");
  assert.ok("problem" in ask);
  assert.match(ask.problem, /承認が必要/u);

  assert.deepEqual(postingDecision("free", false), { action: "level" });
});

test("the old grants migrate once to 承認が必要, and malformed ones do not", () => {
  const migrated = postingLevelsFromLegacy({
    "employee-one": {
      destinations: [{ destination: "note/nicchi", perDay: 20 }],
      words: "note/nicchi に1日20本まで",
      setAt: "2026-11-05T01:00:00.000Z",
      setFrom: "PC",
    },
    "employee-two": { destinations: [], setAt: "2026-11-05T01:00:00.000Z" },
    "employee-three": "junk",
  });
  assert.deepEqual(migrated, {
    "employee-one": {
      level: "ask",
      setAt: "2026-11-05T01:00:00.000Z",
      setFrom: "PC",
    },
  });
  // Nobody is ever moved to 確認なし by migration.
  assert.equal(Object.values(migrated)[0]?.level, "ask");
});

test("the old posting.json is read once: after migration the levels stand on their own", async () => {
  const dir = await mkdtemp(join(tmpdir(), "openceo-posting-levels-"));
  try {
    const root = join(dir, "companies", "default");
    await mkdir(root, { recursive: true });
    const legacy = join(root, "posting.json");
    await writeFile(
      legacy,
      JSON.stringify({
        grants: {
          "employee-one": {
            destinations: [{ destination: "note/nicchi", perDay: 20 }],
            words: "note/nicchi に1日20本まで",
            setAt: "2026-11-05T01:00:00.000Z",
            setFrom: "PC",
          },
        },
      }),
      "utf8",
    );
    const store = new CompanyStore(dir);
    const migrated = await store.postingLevels();
    assert.equal(migrated["employee-one"]?.level, "ask");
    assert.deepEqual(
      JSON.parse(await readFile(join(root, "posting-levels.json"), "utf8")),
      { levels: migrated },
    );

    // The owner changes it to 確認なし and the old file is gone.
    const free: PostingLevelRecord = {
      level: "free",
      setAt: "2026-11-08T11:50:00.000Z",
      setFrom: "PC",
    };
    await store.savePostingLevel("employee-one", free);
    await rm(legacy);
    assert.deepEqual((await store.postingLevels())["employee-one"], free);

    // Clearing it falls back to the default (禁止), not to the old grant.
    await store.savePostingLevel("employee-one", null);
    assert.equal((await store.postingLevels())["employee-one"], undefined);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("no old grant, no record: the default is 禁止", async () => {
  const dir = await mkdtemp(join(tmpdir(), "openceo-posting-none-"));
  try {
    const store = new CompanyStore(dir);
    assert.deepEqual(await store.postingLevels(), {});
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the brief says the level in one of three ways, and never to change it", () => {
  const base = {
    access: "standard",
    schedules: [],
  } as const;
  const forbidden = permissionsBrief({
    ...base,
    postingLevel: null,
  }).join("\n");
  assert.match(forbidden, /作業中の確認: 標準/u);
  assert.match(forbidden, /外への発信: 禁止です/u);
  assert.match(forbidden, /publisher_publish を呼ばないでください/u);
  assert.match(forbidden, /自分や同僚の権限を変えようとしないでください/u);
  assert.match(forbidden, /（まだありません）/u);
  assert.doesNotMatch(forbidden, /待ちメモ/u, "no wait, no line (CO-108)");

  const ask = permissionsBrief({
    ...base,
    postingLevel: {
      level: "ask",
      setAt: "2026-11-08T11:50:00.000Z",
      setFrom: "PC",
    },
  }).join("\n");
  assert.match(ask, /外への発信: 社長の承認が必要です/u);
  assert.match(ask, /社長の言葉がなければ、出さずに社長に聞いてください/u);

  // Their own wait, to carry on or clear (CO-108).
  const waiting = permissionsBrief({
    ...base,
    postingLevel: null,
    wait: {
      what: "社長の OpenCEO 再起動",
      ownerAction: true,
      at: "2026-11-07T11:33:53.000Z",
    },
  }).join("\n");
  assert.match(
    waiting,
    /あなたの待ちメモ（2026-11-07 11:33 UTC に書いたもの・社長の操作待ち）: 社長の OpenCEO 再起動/u,
  );
  assert.match(waiting, /note_my_wait で書き直し/u);
  assert.match(waiting, /clear_my_wait で消して/u);

  const free = permissionsBrief({
    ...base,
    access: "trusted",
    postingLevel: {
      level: "free",
      setAt: "2026-11-08T11:50:00.000Z",
      setFrom: "PC",
    },
    schedules: [
      {
        when: "毎日 21:00（次は 11/05 21:00）",
        text: "にっちの note を出す",
        by: "owner",
        project: "publisher",
      },
    ],
  }).join("\n");
  assert.match(free, /外への発信: 社長の確認なしで発信できます/u);
  assert.match(free, /publisher_review_request で固定/u);
  assert.match(free, /Publisher の1日の上限は別に効きます/u);
  assert.match(
    free,
    /毎日 21:00（次は 11\/05 21:00）（publisher で作業）: にっちの note を出す（社長が作った予定）/u,
  );
});
