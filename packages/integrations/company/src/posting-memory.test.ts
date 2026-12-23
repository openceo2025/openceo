import assert from "node:assert/strict";
import test from "node:test";

import {
  POSTING_MEMORY_LIMITS,
  dreamDue,
  latestDream,
  postingMemoryBrief,
  postingMemoryView,
  postingProfileFrom,
  type PostingProfile,
  type PostingRecord,
} from "./posting-memory.ts";

const NOW = new Date("2026-11-08T12:00:00.000Z");
const ZONE = "Asia/Tokyo";

const PROFILE: PostingProfile = {
  account: "にっち",
  kpi: "impressions",
  goal: "とにかくインプレッションを稼ぐ",
  setAt: "2026-11-01T00:00:00.000Z",
  setBy: "employee-1",
};

function post(seq: number, at: string): PostingRecord {
  return {
    kind: "post",
    id: `post-${String(seq)}`,
    seq,
    at,
    account: "にっち",
    destination: "x",
    requestId: `req-${String(seq)}`,
    title: `投稿${String(seq)}`,
    body: `本文${String(seq)}`,
    url: "",
  };
}

function dream(
  seq: number,
  at: string,
  through: number,
  principles: string[],
): PostingRecord {
  return {
    kind: "dream",
    id: `dream-${String(seq)}`,
    seq,
    at,
    by: "employee-1",
    version: 1,
    through,
    basedOn: through,
    principles,
    tryNext: ["次は短くする"],
    note: "",
  };
}

function postsFrom(
  start: number,
  count: number,
  fromHour = 0,
): PostingRecord[] {
  return Array.from({ length: count }, (_, index) =>
    post(
      start + index,
      new Date(
        Date.parse("2026-11-08T00:00:00.000Z") + (fromHour + index) * 3_600_000,
      ).toISOString(),
    ),
  );
}

function series(count: number, fromHour = 0): PostingRecord[] {
  return postsFrom(1, count, fromHour);
}

test("a consolidation is due after five new posts, and after a day with one new post", () => {
  const four = dreamDue({ records: series(4), now: NOW, timeZone: ZONE });
  assert.equal(four.due, false);
  assert.equal(four.sinceDreamPosts, 4);

  const five = dreamDue({ records: series(5), now: NOW, timeZone: ZONE });
  assert.equal(five.due, true);

  // One post, more than a day old: the daily pass catches it.
  const old = [post(1, new Date(NOW.getTime() - 25 * 3_600_000).toISOString())];
  assert.equal(dreamDue({ records: old, now: NOW, timeZone: ZONE }).due, true);

  // One post, an hour old: wait for more or for the day.
  const young = [post(1, new Date(NOW.getTime() - 3_600_000).toISOString())];
  assert.equal(
    dreamDue({ records: young, now: NOW, timeZone: ZONE }).due,
    false,
  );
});

test("a pass covers the posts it read, and only one pass is written a day", () => {
  const records = [
    ...series(5),
    dream(6, NOW.toISOString(), 5, ["短い文が効く"]),
  ];
  const after = dreamDue({ records, now: NOW, timeZone: ZONE });
  assert.equal(after.due, false);
  assert.equal(after.sinceDreamPosts, 0);
  // A pass this morning already happened: the day's one pass is used up.
  const today = [
    ...series(3),
    dream(4, "2026-11-07T12:00:00.000Z", 3, ["短い文が効く"]),
    ...postsFrom(5, 5, 1),
    dream(10, "2026-11-08T06:00:00.000Z", 9, ["長い文も効く"]),
    ...postsFrom(11, 5, 7),
  ];
  const afterToday = dreamDue({ records: today, now: NOW, timeZone: ZONE });
  assert.equal(afterToday.dreamedToday, true);
  assert.equal(afterToday.due, false);
});

test("a reading is bounded to a dozen posts, and older ones stay reachable", () => {
  const records = series(20);
  const view = postingMemoryView({
    profile: PROFILE,
    records,
    now: NOW,
    timeZone: ZONE,
  });
  assert.equal(view.posts.length, POSTING_MEMORY_LIMITS.readPosts);
  assert.equal(view.posts[0]?.id, "post-20");
  assert.equal(view.more, 8);
  const older = postingMemoryView({
    profile: PROFILE,
    records,
    now: NOW,
    timeZone: ZONE,
    before: view.posts.at(-1)!.seq,
  });
  assert.equal(older.posts[0]?.id, `post-${String(20 - 12)}`);
  assert.equal(older.more, 0);
});

test("the newest note and the newest reading of a post are the ones shown", () => {
  const records: PostingRecord[] = [
    post(1, "2026-11-08T01:00:00.000Z"),
    {
      kind: "note",
      id: "note-1",
      seq: 2,
      at: "2026-11-08T01:05:00.000Z",
      postId: "post-1",
      form: "箇条書き",
      topic: "AI",
      gist: "最初のメモ",
    },
    {
      kind: "note",
      id: "note-2",
      seq: 3,
      at: "2026-11-08T01:10:00.000Z",
      postId: "post-1",
      form: "体験談",
      topic: "働き方",
      gist: "あとから直したメモ",
    },
    {
      kind: "result",
      id: "result-1",
      seq: 4,
      at: "2026-11-08T02:00:00.000Z",
      postId: "post-1",
      observedAt: "2026-11-08T02:00:00.000Z",
      impressions: 100,
      note: "最初",
      evidence: "analytics",
    },
    {
      kind: "result",
      id: "result-2",
      seq: 5,
      at: "2026-11-08T03:00:00.000Z",
      postId: "post-1",
      observedAt: "2026-11-08T03:00:00.000Z",
      impressions: 400,
      likes: 12,
      note: "あとから",
      evidence: "analytics",
    },
  ];
  const view = postingMemoryView({
    profile: PROFILE,
    records,
    now: NOW,
    timeZone: ZONE,
  });
  assert.equal(view.counts.unmeasured, 0);
  assert.equal(view.posts[0]?.form, "体験談");
  assert.equal(view.posts[0]?.note, "あとから直したメモ");
  assert.equal(view.posts[0]?.result?.impressions, 400);
  assert.equal(view.posts[0]?.result?.likes, 12);
});

test("the brief carries the KPI and the principles, and says when a pass is due", () => {
  const records = [
    ...postsFrom(1, 5, -24),
    dream(6, "2026-11-07T14:00:00.000Z", 5, ["短い文が効く"]),
  ];
  const lines = postingMemoryBrief({
    profile: PROFILE,
    records,
    now: NOW,
    timeZone: ZONE,
  });
  const text = lines.join("\n");
  assert.match(text, /アカウント: にっち／KPI: インプレッション/u);
  assert.match(text, /KPI の狙い（社長の言葉）: とにかく/u);
  assert.match(text, /短い文が効く/u);
  assert.match(text, /次に試すこと/u);
  assert.doesNotMatch(text, /整理の時期/u);

  // Five new posts since that pass: now it says to consolidate first.
  const due = postingMemoryBrief({
    profile: PROFILE,
    records: [...records, ...postsFrom(7, 5, -12)],
    now: NOW,
    timeZone: ZONE,
  }).join("\n");
  assert.match(due, /整理の時期/u);
  assert.match(due, /read_posting_learning_batch/u);

  // Nothing to say for an employee who keeps no posting experience.
  assert.deepEqual(
    postingMemoryBrief({
      profile: null,
      records: [],
      now: NOW,
      timeZone: ZONE,
    }),
    [],
  );
});

test("the brief says not to consolidate twice in a day", () => {
  const records = [
    ...series(5),
    dream(6, "2026-11-08T06:00:00.000Z", 5, ["短い文が効く"]),
    ...postsFrom(7, 6, 6),
  ];
  const text = postingMemoryBrief({
    profile: PROFILE,
    records,
    now: NOW,
    timeZone: ZONE,
  }).join("\n");
  assert.match(text, /今日はもう整理しました/u);
  assert.doesNotMatch(text, /整理の時期です/u);
});

test("the KPI is one of the three, and the account is required", () => {
  const missing = postingProfileFrom(
    { account: "", kpi: "followers" },
    NOW.toISOString(),
    "employee-1",
  );
  assert.equal(missing.ok, false);
  const wrong = postingProfileFrom(
    { account: "もるすこ", kpi: "sales" },
    NOW.toISOString(),
    "employee-1",
  );
  assert.equal(wrong.ok, false);
  const good = postingProfileFrom(
    {
      account: "もるすこ",
      kpi: "engagement",
      goal: "既存の followers が反応する",
    },
    NOW.toISOString(),
    "employee-1",
  );
  assert.equal(good.ok, true);
  if (good.ok) {
    assert.equal(good.profile.kpi, "engagement");
    assert.equal(good.profile.setBy, "employee-1");
  }
});

test("the last pass is the one the reading reports", () => {
  const records = [
    ...series(1),
    dream(2, "2026-11-01T00:00:00.000Z", 1, ["古い"]),
    dream(3, "2026-11-07T00:00:00.000Z", 2, ["新しい"]),
  ];
  assert.deepEqual(latestDream(records)?.principles, ["新しい"]);
});

// ------------------------------------------------- templates (ADR 0202)

function note(
  seq: number,
  postId: string,
  template: string | undefined,
): PostingRecord {
  return {
    kind: "note",
    id: `note-${String(seq)}`,
    seq,
    at: "2026-11-08T01:00:00.000Z",
    postId,
    form: "箇条書き",
    topic: "AI",
    gist: "",
    ...(template ? { template } : {}),
  };
}

function result(
  seq: number,
  postId: string,
  figures: { impressions?: number; likes?: number; reposts?: number },
): PostingRecord {
  return {
    kind: "result",
    id: `result-${String(seq)}`,
    seq,
    at: "2026-11-08T02:00:00.000Z",
    postId,
    observedAt: "2026-11-08T02:00:00.000Z",
    ...figures,
    note: "",
    evidence: "X analytics",
  };
}

test("a reading compares the templates the posts were made from", () => {
  const records: PostingRecord[] = [
    post(1, "2026-11-08T00:01:00.000Z"),
    post(2, "2026-11-08T00:02:00.000Z"),
    post(3, "2026-11-08T00:03:00.000Z"),
    post(4, "2026-11-08T00:04:00.000Z"),
    note(5, "post-1", "記事テンプレA v3"),
    note(6, "post-2", "記事テンプレA v3"),
    note(7, "post-3", "記事テンプレB v1"),
    note(8, "post-4", undefined),
    result(9, "post-1", { impressions: 1000, likes: 10 }),
    result(10, "post-2", { impressions: 2000, likes: 20, reposts: 4 }),
  ];
  const view = postingMemoryView({
    profile: PROFILE,
    records,
    now: NOW,
    timeZone: ZONE,
  });
  assert.deepEqual(view.templates, [
    {
      template: "記事テンプレA v3",
      posts: 2,
      measured: 2,
      impressions: 1500,
      engagement: 17,
    },
    { template: "記事テンプレB v1", posts: 1, measured: 0 },
  ]);
  assert.equal(
    view.posts.find((one) => one.id === "post-1")?.template,
    "記事テンプレA v3",
  );
  assert.equal(
    view.posts.find((one) => one.id === "post-4")?.template,
    undefined,
  );
  const brief = postingMemoryBrief({
    profile: PROFILE,
    records,
    now: NOW,
    timeZone: ZONE,
  }).join("\n");
  assert.match(
    brief,
    /テンプレートごと（計測した投稿の平均）: 記事テンプレA v3 2件（インプ1500・反応17）／記事テンプレB v1 1件（未計測）/u,
  );
});

test("records without a template read as before, with no template line", () => {
  const records: PostingRecord[] = [
    post(1, "2026-11-08T00:01:00.000Z"),
    note(2, "post-1", undefined),
  ];
  const view = postingMemoryView({
    profile: PROFILE,
    records,
    now: NOW,
    timeZone: ZONE,
  });
  assert.deepEqual(view.templates, []);
  assert.doesNotMatch(
    postingMemoryBrief({
      profile: PROFILE,
      records,
      now: NOW,
      timeZone: ZONE,
    }).join("\n"),
    /テンプレートごと/u,
  );
});
