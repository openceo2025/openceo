import { postingLearningBatch } from "./posting-learning.ts";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import type { BridgePort, RunEvent, StartRunRequest } from "./bridge.ts";
import { PublicationReviews, fingerprint } from "./publication-review.ts";
import {
  postRecordFrom,
  latestDream,
  latestPostingPass,
} from "./posting-memory.ts";
import type {
  PublisherActor,
  PublisherPort,
  PublisherRequest,
} from "./publisher.ts";
import { CompanyService } from "./service.ts";
import { CompanyStore } from "./store.ts";

class HeldBridge implements BridgePort {
  readonly started: StartRunRequest[] = [];
  private readonly held = new Map<string, () => void>();
  private released = false;
  async capabilities() {
    return [
      {
        provider: "codex",
        route: "codex-app-server",
        available: true,
        reason: "",
      },
    ];
  }
  async startRun(request: StartRunRequest) {
    this.started.push(request);
    return { runId: `run-${String(this.started.length)}` };
  }
  async follow(
    runId: string,
    onEvent: (event: RunEvent) => Promise<void> | void,
  ) {
    if (!this.released)
      await new Promise<void>((resolve) => this.held.set(runId, resolve));
    await onEvent({ kind: "lifecycle", status: "completed", sequence: 2 });
  }
  async describe(runId: string) {
    return {
      runId,
      status: "completed",
      route: "codex-app-server",
      text: "",
      error: "",
      session: null,
    };
  }
  async resolveApproval() {}
  async answerQuestion() {}
  async interrupt() {}
  finish() {
    this.released = true;
    for (const end of this.held.values()) end();
  }
}

class Desk implements PublisherPort {
  async call(
    action: string,
    _actor: PublisherActor,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    if (action === "publish")
      return {
        status: "succeeded",
        published_count: 1,
        url: "https://x.com/synthetic/status/123456789",
      };
    if (action === "review") {
      const content = { title: "合成題名", text: "合成本文" };
      const bytes = Buffer.from("合成本文");
      const id = String(args["request_id"] ?? "post-01");
      return {
        schema_version: "openceo.publisher_review.v1",
        request_id: id,
        count: 1,
        targets: [
          {
            request_id: id,
            revision: 1,
            draft_sha256: createHash("sha256").update(bytes).digest("hex"),
            draft_bytes_base64: bytes.toString("base64"),
            title: content.title,
            body: content.text,
            sources: [],
            route: {
              persona: "nicchi",
              platform: "x",
              account_ref: "synthetic-x",
              expected_handle: "synthetic",
              chrome_profile: "Profile 99",
            },
            mode: "execute_now",
            content,
            content_fingerprint: fingerprint({ content, media: [] }),
          },
        ],
      };
    }
    if (action === "cycle") return { requests: [] as PublisherRequest[] };
    return { ok: true };
  }
}

async function fixture(options: { publisher?: boolean; child?: boolean } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "posting-company-"));
  const store = new CompanyStore(dir);
  const profile = await store.hire({
    name: "にっち担当",
    look: "look-a",
    agency: "openai-plan",
    tool: "codex",
    model: "synthetic-model",
    effort: "high",
  });
  const bridge = new HeldBridge();
  const service = new CompanyService({
    store,
    bridge,
    publisher: options.publisher ? new Desk() : null,
    ...(options.publisher
      ? {
          publicationReviews: new PublicationReviews(
            join(dir, "reviews"),
            "default",
          ),
        }
      : {}),
    constitution: null,
    child: options.child === true,
    settleMs: 0,
  });
  const token = await store.toolToken(profile.id);
  return {
    dir,
    store,
    profile,
    bridge,
    service,
    token,
    cleanup: async () => {
      bridge.finish();
      await service.idle();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

async function rest(f: Awaited<ReturnType<typeof fixture>>) {
  f.bridge.finish();
  await f.service.idle();
}

async function post(
  f: Awaited<ReturnType<typeof fixture>>,
  seq: number,
): Promise<void> {
  await f.store.addPostingRecord(
    f.profile.id,
    postRecordFrom({
      id: `post-${String(seq)}`,
      at: new Date(
        Date.parse("2026-11-08T00:00:00.000Z") + seq * 60_000,
      ).toISOString(),
      account: "にっち",
      destination: "x",
      requestId: `req-${String(seq)}`,
      title: `投稿${String(seq)}`,
      body: `本文${String(seq)}`,
      url: "",
    }),
  );
}

test("a post Publisher sent is recorded by itself, with its text and destination", async () => {
  const f = await fixture({ publisher: true });
  try {
    await f.service.setPermission(
      { employeeId: f.profile.id, permission: "posting", value: "free" },
      "PC",
    );
    const project = await f.store.addProject({
      name: "r10",
      folder: f.store.roomOf(f.profile.id),
      atlasCard: "R10",
    });
    await f.store.setProjectShared(project.id, true);
    await f.store.setProjectOneAtATime(project.id, true);
    await f.service.talk(f.profile.id, { text: "投稿する" });
    await f.service.useTool(f.token, {
      tool: "note_posting_kpi",
      args: {
        account: "にっち",
        kpi: "impressions",
        goal: "インプレッションを稼ぐ",
      },
    });
    assert.equal(
      (await f.service.reserveFoundation(f.token, { project: "r10" })).granted,
      true,
    );
    await f.service.useTool(f.token, {
      tool: "publisher_publish",
      args: { request_id: "post-01", destination: "x" },
    });
    const posts = (await f.store.postingRecords(f.profile.id)).filter(
      (one) => one.kind === "post",
    );
    assert.equal(posts.length, 1);
    assert.equal(posts[0]?.kind, "post");
    if (posts[0]?.kind === "post") {
      assert.equal(posts[0].title, "合成題名");
      assert.equal(posts[0].body, "合成本文");
      assert.equal(posts[0].destination, "x");
      assert.equal(posts[0].account, "にっち");
      assert.equal(posts[0].requestId, "post-01");
    }
    // The employee notes how it was made, and later what it did.
    const noted = (await f.service.useTool(f.token, {
      tool: "note_post_experience",
      args: {
        form: "箇条書き",
        topic: "AI",
        gist: "短くまとめた",
        template: "記事テンプレA v3",
      },
    })) as { noted: boolean };
    assert.equal(noted.noted, true);
    const measured = (await f.service.useTool(f.token, {
      tool: "record_post_result",
      args: {
        impressions: 1200,
        likes: 30,
        reposts: 4,
        followers: 2,
        note: "箇条書きが効いた",
        evidence: "X analytics 2026-11-09",
      },
    })) as { recorded: boolean };
    assert.equal(measured.recorded, true);
    const view = (await f.service.useTool(f.token, {
      tool: "read_posting_experience",
      args: {},
    })) as {
      counts: { posts: number; unmeasured: number };
      posts: {
        form?: string;
        template?: string;
        result?: { impressions?: number };
      }[];
      templates: { template: string; impressions?: number }[];
    };
    assert.equal(view.counts.posts, 1);
    assert.equal(view.counts.unmeasured, 0);
    assert.equal(view.posts[0]?.form, "箇条書き");
    // Which template it came from, and how that template did (ADR 0202).
    assert.equal(view.posts[0]?.template, "記事テンプレA v3");
    assert.equal(view.templates[0]?.template, "記事テンプレA v3");
    assert.equal(view.templates[0]?.impressions, 1200);
    assert.equal(view.posts[0]?.result?.impressions, 1200);
  } finally {
    await f.cleanup();
  }
});

test("five posts make a pass due, and the principles are in the next turn's words", async () => {
  const f = await fixture();
  try {
    await f.service.talk(f.profile.id, { text: "発信を始める" });
    await f.service.useTool(f.token, {
      tool: "note_posting_kpi",
      args: { account: "にっち", kpi: "impressions", goal: "まず見てもらう" },
    });
    await rest(f);
    for (let seq = 1; seq <= 5; seq += 1) await post(f, seq);

    await f.service.talk(f.profile.id, { text: "次の投稿を作る" });
    const prompt = f.bridge.started.at(-1)?.prompt ?? "";
    assert.match(prompt, /アカウント: にっち／KPI: インプレッション/u);
    assert.match(prompt, /整理の時期/u);
    const written = (await f.service.useTool(f.token, {
      tool: "write_posting_principles",
      args: {
        principles: ["短い導入が効く", "数字は最初の行に置く"],
        try_next: ["同じ型を3回試す"],
      },
    })) as { written: boolean; version: number };
    assert.equal(written.written, true);
    assert.equal(written.version, 1);
    const records = await f.store.postingRecords(f.profile.id);
    const dreams = records.filter((one) => one.kind === "dream");
    assert.equal(dreams.length, 1);
    if (dreams[0]?.kind === "dream") {
      assert.equal(dreams[0].through, 5);
      assert.equal(dreams[0].basedOn, 5);
    }
    await rest(f);

    await f.service.talk(f.profile.id, { text: "続ける" });
    const next = f.bridge.started.at(-1)?.prompt ?? "";
    assert.match(next, /短い導入が効く/u);
    assert.match(next, /同じ型を3回試す/u);
    assert.match(next, /v1/u);
  } finally {
    await f.cleanup();
  }
});

test("a failed pass is refused kindly, and posting still goes out", async () => {
  const f = await fixture({ publisher: true });
  try {
    await f.service.setPermission(
      { employeeId: f.profile.id, permission: "posting", value: "free" },
      "PC",
    );
    const project = await f.store.addProject({
      name: "r10",
      folder: f.store.roomOf(f.profile.id),
      atlasCard: "R10",
    });
    await f.store.setProjectShared(project.id, true);
    await f.store.setProjectOneAtATime(project.id, true);
    await f.service.talk(f.profile.id, { text: "投稿する" });
    for (let seq = 1; seq <= 5; seq += 1) await post(f, seq);
    // An empty principles list fails the pass; the employee keeps going.
    const refused = (await f.service.useTool(f.token, {
      tool: "write_posting_principles",
      args: { principles: [] },
    })) as { written: boolean; reason: string };
    assert.equal(refused.written, false);
    assert.match(refused.reason, /principles/u);
    assert.equal(
      (await f.service.reserveFoundation(f.token, { project: "r10" })).granted,
      true,
    );
    await f.service.useTool(f.token, {
      tool: "publisher_publish",
      args: { request_id: "post-01", destination: "x" },
    });
    const posts = (await f.store.postingRecords(f.profile.id)).filter(
      (one) => one.kind === "post",
    );
    assert.equal(posts.length, 6, "the published post is recorded too");
  } finally {
    await f.cleanup();
  }
});

test("one pass a local day: a second pass is refused, and the brief says so", async () => {
  const f = await fixture();
  try {
    await f.service.talk(f.profile.id, { text: "始める" });
    for (let seq = 1; seq <= 5; seq += 1) await post(f, seq);
    assert.equal(
      (
        (await f.service.useTool(f.token, {
          tool: "write_posting_principles",
          args: { principles: ["今日の原則"] },
        })) as { written: boolean }
      ).written,
      true,
    );
    for (let seq = 6; seq <= 10; seq += 1) await post(f, seq);
    const second = (await f.service.useTool(f.token, {
      tool: "write_posting_principles",
      args: { principles: ["もう一度"] },
    })) as { written: boolean; reason: string };
    assert.equal(second.written, false);
    assert.match(second.reason, /今日はもう整理しました/u);
    const view = (await f.service.useTool(f.token, {
      tool: "read_posting_experience",
      args: {},
    })) as {
      dreamedToday: boolean;
      due: boolean;
      counts: { sinceDreamPosts: number };
    };
    assert.equal(view.dreamedToday, true);
    assert.equal(view.due, false);
    assert.equal(view.counts.sinceDreamPosts, 5);
    // Every record is still there, older ones too.
    const all = await f.store.postingRecords(f.profile.id);
    assert.equal(all.filter((one) => one.kind === "post").length, 10);
    assert.equal(all.filter((one) => one.kind === "dream").length, 1);
  } finally {
    await f.cleanup();
  }
});

test("each employee's KPI and records stay their own", async () => {
  const f = await fixture();
  const other = await f.store.hire({
    name: "もるすこ担当",
    look: "look-b",
    agency: "openai-plan",
    tool: "codex",
    model: "synthetic-model",
    effort: "medium",
  });
  const otherToken = await f.store.toolToken(other.id);
  try {
    await f.service.talk(f.profile.id, { text: "始める" });
    await f.service.useTool(f.token, {
      tool: "note_posting_kpi",
      args: { account: "にっち", kpi: "impressions" },
    });
    await rest(f);
    await f.service.talk(other.id, { text: "始める" });
    await f.service.useTool(otherToken, {
      tool: "note_posting_kpi",
      args: { account: "もるすこ", kpi: "engagement" },
    });
    await rest(f);
    for (let seq = 1; seq <= 3; seq += 1) await post(f, seq);

    const view = await f.service.dreamingView();
    const nicchi = view.employees.find((one) => one.id === f.profile.id);
    const morusko = view.employees.find((one) => one.id === other.id);
    assert.equal(nicchi?.kpi, "impressions");
    assert.equal(nicchi?.counts.posts, 3);
    assert.equal(morusko?.kpi, "engagement");
    assert.equal(morusko?.counts.posts, 0);
    const mine = (await f.service.useTool(f.token, {
      tool: "read_posting_experience",
      args: {},
    })) as { profile: { account: string } | null; counts: { posts: number } };
    assert.equal(mine.profile?.account, "にっち");
    assert.equal(mine.counts.posts, 3);
    const theirs = (await f.service.useTool(otherToken, {
      tool: "read_posting_experience",
      args: {},
    })) as { profile: { account: string } | null; counts: { posts: number } };
    assert.equal(theirs.profile?.account, "もるすこ");
    assert.equal(theirs.counts.posts, 0);
  } finally {
    await f.cleanup();
  }
});

test("the child's room has no posting experience", async () => {
  const f = await fixture({ child: true });
  try {
    await assert.rejects(
      f.service.useTool(f.token, {
        tool: "read_posting_experience",
        args: {},
      }),
      /この部屋では/u,
    );
    await assert.rejects(f.service.dreamingView(), /この部屋では/u);
  } finally {
    await f.cleanup();
  }
});

test("CO-117 account readers see performer records and conflicting KPIs without changing them", async () => {
  const f = await fixture();
  try {
    const worker = await f.store.hire({
      name: "実行担当",
      look: "look-b",
      agency: "openai-plan",
      tool: "codex",
      model: "fixture",
      effort: "high",
    });
    await f.service.setSecretary({ employeeId: f.profile.id });
    await f.store.savePostingProfile(f.profile.id, {
      account: "same-account",
      kpi: "followers",
      goal: "fixture goal",
      setAt: "2026-11-10T00:00:00Z",
      setBy: f.profile.id,
      ownerTurnId: "fixture-owner-one",
    });
    await f.store.savePostingProfile(worker.id, {
      account: "same-account",
      kpi: "engagement",
      goal: "different fixture goal",
      setAt: "2026-11-10T00:00:00Z",
      setBy: worker.id,
      ownerTurnId: "fixture-owner-two",
    });
    await f.store.addPostingRecord(
      worker.id,
      postRecordFrom({
        id: "performer-post",
        at: "2026-11-10T00:00:00Z",
        account: "same-account",
        destination: "x",
        requestId: "fixture-request",
        title: "",
        body: "synthetic",
        url: "https://x.com/synthetic/status/123",
      }),
    );
    const shared = (await f.service.useTool(f.token, {
      tool: "read_account_posting_experience",
      args: { account: "same-account" },
    })) as { view: { kpiConflict: boolean; posts: { performer: string }[] } };
    assert.equal(shared.view.kpiConflict, true);
    assert.equal(shared.view.posts[0]?.performer, worker.id);
    assert.equal((await f.store.postingRecords(f.profile.id)).length, 0);
    const own = (await f.service.useTool(f.token, {
      tool: "read_posting_experience",
      args: { performer: worker.name },
    })) as { counts: { posts: number } };
    assert.equal(own.counts.posts, 1);
    const peer = await f.store.hire({
      name: "同僚",
      look: "look-c",
      agency: "openai-plan",
      tool: "codex",
      model: "fixture",
      effort: "high",
    });
    await assert.rejects(
      f.service.useTool(await f.store.toolToken(peer.id), {
        tool: "read_posting_experience",
        args: { performer: worker.id },
      }),
    );
    assert.equal(
      (await f.store.postingProfiles())[f.profile.id]?.kpi,
      "followers",
    );
  } finally {
    await f.cleanup();
  }
});

test("CO-117 KPI writes retain owner-turn provenance and monotonic versions; no owner means no strategy change", async () => {
  const f = await fixture();
  try {
    const turn = await f.service.talk(f.profile.id, {
      text: "フォロワーを伸ばす方針を記録して",
    });
    const args = {
      account: "same-account",
      kpi: "followers",
      goal: "fixture goal",
    };
    await f.service.useTool(f.token, { tool: "note_posting_kpi", args });
    const first = (await f.store.postingProfiles())[f.profile.id]!;
    assert.equal(first.version, 1);
    assert.equal(first.ownerTurnId, turn.turn.id);
    await f.service.useTool(f.token, { tool: "note_posting_kpi", args });
    assert.equal((await f.store.postingProfileVersions()).length, 1);
    await rest(f);
    const refused = (await f.service.useTool(f.token, {
      tool: "note_posting_kpi",
      args: { ...args, kpi: "engagement" },
    })) as { noted: boolean };
    assert.equal(refused.noted, false);
    await f.service.talk(f.profile.id, {
      text: "反応を伸ばす方針に変えて記録して",
    });
    await f.service.useTool(f.token, {
      tool: "note_posting_kpi",
      args: { ...args, kpi: "engagement" },
    });
    const restarted = new CompanyStore(f.dir);
    assert.equal((await restarted.postingProfiles())[f.profile.id]?.version, 2);
    assert.equal(
      (await restarted.postingProfileVersions())[0]?.profile?.kpi,
      "followers",
    );
  } finally {
    await f.cleanup();
  }
});

test("CO-118 large posting histories require an explicit oldest batch and never consume unseen records", async () => {
  const f = await fixture();
  try {
    await f.service.talk(f.profile.id, { text: "経験を整理して" });
    for (let n = 1; n <= 30; n += 1) await post(f, n);
    const refused = (await f.service.useTool(f.token, {
      tool: "write_posting_principles",
      args: { principles: ["fixture reference"] },
    })) as { written: boolean };
    assert.equal(refused.written, false);
    const batch = (await f.service.useTool(f.token, {
      tool: "read_posting_learning_batch",
    })) as ReturnType<typeof postingLearningBatch>;
    assert.equal(batch.records[0]?.id, "post-1");
    assert.ok(batch.remaining > 0);
    assert.ok(batch.records.length <= 12);
    const stale = (await f.service.useTool(f.token, {
      tool: "write_posting_principles",
      args: {
        principles: ["fixture reference"],
        read_after: batch.after,
        read_through: batch.through,
        source_ids: ["wrong"],
      },
    })) as { written: boolean };
    assert.equal(stale.written, false);
    const args = {
      principles: ["fixture reference"],
      read_after: batch.after,
      read_through: batch.through,
      source_ids: batch.source_ids,
    };
    const results = (await Promise.all([
      f.service.useTool(f.token, { tool: "write_posting_principles", args }),
      f.service.useTool(f.token, { tool: "write_posting_principles", args }),
    ])) as { written: boolean }[];
    assert.equal(results.filter((one) => one.written).length, 1);
    let records = await f.store.postingRecords(f.profile.id);
    assert.equal(latestPostingPass(records)?.through, batch.through);
    assert.equal(
      postingLearningBatch(records).remaining +
        postingLearningBatch(records).records.length,
      batch.remaining,
    );
    await f.service.useTool(f.token, {
      tool: "retire_posting_principles",
      args: { version: 1, reason: "fixture reference invalidated" },
    });
    records = await f.store.postingRecords(f.profile.id);
    assert.equal(latestDream(records), null);
    assert.equal(postingLearningBatch(records).after, batch.through);
    assert.equal(records.filter((one) => one.kind === "post").length, 30);
  } finally {
    await f.cleanup();
  }
});
