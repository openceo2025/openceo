import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { HOLD_MARK } from "./account-holds.ts";
import type { BridgePort, RunEvent, StartRunRequest } from "./bridge.ts";
import { PublicationReviews, fingerprint } from "./publication-review.ts";
import type {
  PublisherActor,
  PublisherPort,
  PublisherRequest,
} from "./publisher.ts";
import { CompanyService } from "./service.ts";
import { CompanyStore } from "./store.ts";

/** Each run says what it is given in `printed`, then ends. */
class PrintingBridge implements BridgePort {
  readonly started: StartRunRequest[] = [];
  printed: { readonly kind: string; readonly [key: string]: unknown }[] = [];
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
    _runId: string,
    onEvent: (event: RunEvent) => Promise<void> | void,
  ) {
    let sequence = 0;
    for (const event of this.printed)
      await onEvent({ ...event, sequence: (sequence += 1) });
    await onEvent({
      kind: "message_completed",
      text: "終わりました。",
      sequence: (sequence += 1),
    });
    await onEvent({
      kind: "lifecycle",
      status: "completed",
      sequence: sequence + 1,
    });
  }
  async describe(runId: string) {
    return {
      runId,
      status: "completed",
      route: "codex-app-server",
      text: "終わりました。",
      error: "",
      session: null,
    };
  }
  async resolveApproval() {}
  async answerQuestion() {}
  async interrupt() {}
}

/** Publisher, with one request that goes to the account's X and its note. */
class Desk implements PublisherPort {
  readonly calls: string[] = [];
  requests: PublisherRequest[] = [];
  /** What publish answers; Publisher sends only R10's hold lines back. */
  publishResult: unknown = {
    status: "succeeded",
    published_count: 1,
    url: "https://x.com/example/status/123456789",
  };
  async call(
    action: string,
    _actor: PublisherActor,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    this.calls.push(
      action === "publish" ? `publish:${String(args["destination"])}` : action,
    );
    if (action === "publish") return this.publishResult;
    if (action === "review") {
      const id = String(args["request_id"] ?? "post-01");
      const target = (platform: string) => {
        const content = { title: "合成題名", text: `${platform}の合成本文` };
        const bytes = Buffer.from(content.text);
        return {
          request_id: id,
          revision: 1,
          draft_sha256: createHash("sha256").update(bytes).digest("hex"),
          draft_bytes_base64: bytes.toString("base64"),
          title: content.title,
          body: content.text,
          sources: [],
          route: {
            persona: "example",
            platform,
            account_ref: `${platform}-example`,
            expected_handle: "example",
            chrome_profile: "Profile 99",
          },
          mode: "execute_now",
          content,
          content_fingerprint: fingerprint({ content, media: [] }),
        };
      };
      return {
        schema_version: "openceo.publisher_review.v1",
        request_id: id,
        count: 2,
        targets: [target("note"), target("x")],
      };
    }
    if (action === "cycle") return { requests: this.requests };
    return { ok: true };
  }
}

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), "holds-company-"));
  const store = new CompanyStore(dir);
  const profile = await store.hire({
    name: "シノ",
    look: "look-a",
    agency: "openai-plan",
    tool: "codex",
    model: "synthetic-model",
    effort: "high",
  });
  const bridge = new PrintingBridge();
  const desk = new Desk();
  const service = new CompanyService({
    store,
    bridge,
    publisher: desk,
    publicationReviews: new PublicationReviews(join(dir, "reviews"), "default"),
    constitution: null,
    settleMs: 0,
  });
  const token = await store.toolToken(profile.id);
  return {
    dir,
    store,
    profile,
    bridge,
    desk,
    service,
    token,
    cleanup: async () => {
      await service.idle();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

async function log(
  dir: string,
): Promise<{ from: string; to: string; text: string }[]> {
  const text = await readFile(
    join(dir, "companies", "default", "company-log.jsonl"),
    "utf8",
  ).catch(() => "");
  return text
    .split("\n")
    .filter(Boolean)
    .map(
      (line) => JSON.parse(line) as { from: string; to: string; text: string },
    );
}

test("a tool's hold line holds the account at once, tells the owner, and every next run hears it first (ADR 0154)", async () => {
  const f = await fixture();
  try {
    f.bridge.printed = [
      {
        kind: "command_completed",
        exitCode: 3,
        output: [
          "ok     20261202-1300-a",
          `${HOLD_MARK} {"account":"x/example","reason":"Xの人間確認の画面（x.com/account/access）が出た","evidence":"r10 x_ab_measure 20261202"}`,
          "Xの人間確認の画面に当たったので、ここで全体を止めました",
        ].join("\n"),
      },
    ];
    const first = await f.service.talk(f.profile.id, {
      text: "12/2 の分を測って",
    });
    await first.done;
    const holds = (await f.service.view()).accountHolds ?? [];
    assert.deepEqual(
      holds.map(({ account, reason, employeeId, name }) => ({
        account,
        reason,
        employeeId,
        name,
      })),
      [
        {
          account: "x/example",
          reason: "Xの人間確認の画面（x.com/account/access）が出た",
          employeeId: f.profile.id,
          name: "シノ",
        },
      ],
    );
    const said = await log(f.dir);
    assert.ok(
      said.some(
        (one) =>
          one.from === "openceo" &&
          one.to === "owner" &&
          /x\/example を止めました。シノの仕事で/u.test(one.text),
      ),
    );
    // The same line again changes nothing and says nothing again.
    const second = await f.service.talk(f.profile.id, { text: "もう一度" });
    await second.done;
    assert.equal((await f.service.view()).accountHolds?.length, 1);
    // Once to the owner, once to who saw it (ADR 0166); not again.
    assert.deepEqual(
      (await log(f.dir))
        .filter((one) => /を止めました/u.test(one.text))
        .map((one) => one.to),
      ["owner", f.profile.id],
    );
    // The run after it was told first.
    assert.match(
      f.bridge.started.at(-1)?.prompt ?? "",
      /【止めてあるアカウント】x\/example（Xの人間確認の画面/u,
    );
    assert.doesNotMatch(
      f.bridge.started[0]?.prompt ?? "",
      /止めてあるアカウント/u,
    );
  } finally {
    await f.cleanup();
  }
});

test("a quoted hold line, or one inside other text, holds nothing", async () => {
  const f = await fixture();
  try {
    f.bridge.printed = [
      {
        kind: "command_completed",
        exitCode: 0,
        output: `HOLD_MARK = "${HOLD_MARK}"\n> ${HOLD_MARK} {"account":"x/example"}\n12→${HOLD_MARK} {"account":"x/example"}`,
      },
    ];
    await (
      await f.service.talk(f.profile.id, { text: "ソースを見せて" })
    ).done;
    assert.deepEqual((await f.service.view()).accountHolds, []);
  } finally {
    await f.cleanup();
  }
});

test("an employee holds what they saw; posting to it is refused before anything is sent, and the request stays open (ADR 0154)", async () => {
  const f = await fixture();
  f.bridge.printed = [];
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
    // A run that is still going, as when an employee calls a tool.
    let release = (): void => undefined;
    const holding = new Promise<void>((resolve) => {
      release = resolve;
    });
    const follow = f.bridge.follow.bind(f.bridge);
    f.bridge.follow = async (runId, onEvent) => {
      await holding;
      await follow(runId, onEvent);
    };
    const talk = await f.service.talk(f.profile.id, { text: "投稿して" });
    for (let i = 0; i < 200 && f.bridge.started.length === 0; i += 1)
      await new Promise((resolve) => setTimeout(resolve, 5));

    const refused = (await f.service.useTool(f.token, {
      tool: "hold_account",
      args: { account: "x/example" },
    })) as { held: boolean; reply: string };
    assert.equal(refused.held, false);
    assert.match(refused.reply, /reason/u);
    const held = (await f.service.useTool(f.token, {
      tool: "hold_account",
      args: {
        account: "x-example",
        reason: "Xの人間確認の画面が出た",
        evidence: "プロフィールを開いたとき",
      },
    })) as { held: boolean; reply: string };
    assert.equal(held.held, true);
    assert.match(held.reply, /x\/example を止めました/u);

    assert.equal(
      (await f.service.reserveFoundation(f.token, { project: "r10" })).granted,
      true,
    );
    await assert.rejects(
      f.service.useTool(f.token, {
        tool: "publisher_publish",
        args: { request_id: "post-01", destination: "x" },
      }),
      /x\/example は止めてあります（Xの人間確認の画面が出た）/u,
    );
    // Nothing was sent, and the request was not blocked.
    assert.deepEqual(
      f.desk.calls.filter(
        (one) => one.startsWith("publish") || one === "block",
      ),
      [],
    );
    assert.deepEqual(await f.store.publicationAttempts(), []);
    // Its note is another account, and goes.
    await f.service.useTool(f.token, {
      tool: "publisher_publish",
      args: { request_id: "post-01", destination: "note" },
    });
    assert.deepEqual(
      f.desk.calls.filter((one) => one.startsWith("publish")),
      ["publish:note"],
    );

    // Only the owner lifts it, and then the post goes.
    await assert.rejects(
      f.service.liftAccountHold({ account: "x/other" }),
      /止めてありません/u,
    );
    await assert.rejects(f.service.liftAccountHold({}), /分かりません/u);
    assert.deepEqual(
      await f.service.liftAccountHold({ account: "X/Example" }),
      [],
    );
    const said = await log(f.dir);
    assert.ok(
      said.some(
        (one) =>
          one.from === "owner" &&
          /x\/example の確認を通したので/u.test(one.text),
      ),
    );
    assert.ok(
      said.some(
        (one) =>
          one.from === "openceo" &&
          one.to === f.profile.id &&
          /止めを外しました/u.test(one.text),
      ),
    );
    await f.service.useTool(f.token, {
      tool: "publisher_publish",
      args: { request_id: "post-01", destination: "x" },
    });
    assert.deepEqual(
      f.desk.calls.filter((one) => one.startsWith("publish")),
      ["publish:note", "publish:x"],
    );
    release();
    await talk.done;
  } finally {
    await f.cleanup();
  }
});

test("a hold line in the publish result holds the account before the employee hears it (ADR 0154)", async () => {
  const f = await fixture();
  f.bridge.printed = [];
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
    // A run that is still going, as when an employee calls a tool.
    let release = (): void => undefined;
    const holding = new Promise<void>((resolve) => {
      release = resolve;
    });
    const follow = f.bridge.follow.bind(f.bridge);
    f.bridge.follow = async (runId, onEvent) => {
      await holding;
      await follow(runId, onEvent);
    };
    const talk = await f.service.talk(f.profile.id, { text: "投稿して" });
    for (let i = 0; i < 200 && f.bridge.started.length === 0; i += 1)
      await new Promise((resolve) => setTimeout(resolve, 5));

    assert.equal(
      (await f.service.reserveFoundation(f.token, { project: "r10" })).granted,
      true,
    );
    // What R10's failure says when the X page showed the owner's check.
    const hold = `${HOLD_MARK} {"account":"x-example","reason":"Xの人間確認の画面（x.com/account/access）が出た","evidence":"R10 の X 手順"}`;
    f.desk.publishResult = {
      status: "failed",
      published_count: 0,
      url: null,
      hold_marks: [hold],
    };
    const first = (await f.service.useTool(f.token, {
      tool: "publisher_publish",
      args: { request_id: "post-01", destination: "x" },
    })) as { hold_marks?: unknown; status?: unknown };
    // The result the employee gets is unchanged, hold line and all.
    assert.deepEqual(first.hold_marks, [hold]);
    assert.equal(first.status, "failed");
    const holds = (await f.service.view()).accountHolds ?? [];
    assert.deepEqual(
      holds.map(({ account, reason }) => ({ account, reason })),
      [
        {
          account: "x/example",
          reason: "Xの人間確認の画面（x.com/account/access）が出た",
        },
      ],
    );
    // The next post to the account is refused before anything is sent.
    await assert.rejects(
      f.service.useTool(f.token, {
        tool: "publisher_publish",
        args: { request_id: "post-01", destination: "x" },
      }),
      /x\/example は止めてあります（Xの人間確認の画面/u,
    );
    assert.deepEqual(
      f.desk.calls.filter((one) => one.startsWith("publish")),
      ["publish:x"],
    );
    release();
    await talk.done;
  } finally {
    await f.cleanup();
  }
});

test("nobody is started to post where every account still to post to is held (ADR 0154)", async () => {
  const f = await fixture();
  try {
    f.desk.requests = [
      {
        request: {
          request_id: "post-02",
          theme: "合成",
          account: "example",
          instruction: "",
          research: false,
        },
        worker: null,
        state: "approved",
        destinations: [
          {
            destination: "note",
            checked: true,
            approved: true,
            publication: "note-1",
          },
          {
            destination: "x",
            checked: true,
            approved: true,
            publication: null,
          },
        ],
      },
    ];
    // Held: the X post waits, and nobody is woken for it.
    const project = await f.store.addProject({
      name: "r10",
      folder: f.store.roomOf(f.profile.id),
      atlasCard: "R10",
    });
    await f.store.setProjectOneAtATime(project.id, true);
    f.bridge.printed = [
      {
        kind: "command_completed",
        exitCode: 3,
        output: `${HOLD_MARK} {"account":"x-example","reason":"人間確認"}`,
      },
    ];
    await (
      await f.service.talk(f.profile.id, { text: "測って" })
    ).done;
    f.bridge.printed = [];
    const before = f.bridge.started.length;
    await f.service.pollPublisher();
    await f.service.idle();
    assert.equal(f.bridge.started.length, before);
    assert.ok(!f.desk.calls.includes("claim"));
    // Lifted, the same request wakes somebody to post it.
    await f.service.liftAccountHold({ account: "x/example" });
    await f.service.pollPublisher();
    await f.service.idle();
    assert.ok(f.desk.calls.includes("claim"));
    assert.equal(f.bridge.started.length, before + 1);
    assert.doesNotMatch(
      f.bridge.started.at(-1)?.prompt ?? "",
      /止めてあるアカウント/u,
    );
  } finally {
    await f.cleanup();
  }
});

test("a hold and its lifting reach everybody whose schedules, duties or wait name the account; nobody asks the owner again (ADR 0166)", async () => {
  const f = await fixture();
  try {
    const hire = (name: string) =>
      f.store.hire({
        name,
        look: "look-a",
        agency: "openai-plan",
        tool: "codex",
        model: "synthetic-model",
        effort: "high",
      });
    const riku = await hire("リク");
    const mio = await hire("ミオ");
    const ken = await hire("ケン");
    await f.store.saveSchedules([
      {
        id: "s1",
        employeeId: riku.id,
        at: "2026-12-15T04:00:00.000Z",
        text: "X告知を @example で1本出す",
        by: "owner",
        createdAt: "2026-12-14T00:00:00.000Z",
      },
      {
        id: "s2",
        employeeId: ken.id,
        at: "2026-12-15T04:00:00.000Z",
        text: "note を出す",
        by: "owner",
        createdAt: "2026-12-14T00:00:00.000Z",
      },
    ]);
    await f.store.saveDuties(mio.id, [
      {
        duty: "X の計測",
        project: "r10",
        where: "x/example の計測手順",
        updatedAt: "2026-12-14T00:00:00.000Z",
      },
    ]);
    await f.service.useTool(f.token, {
      tool: "hold_account",
      args: { account: "x/example", reason: "Xの人間確認の画面が出た" },
    });
    const told = (await log(f.dir)).filter(
      (one) =>
        one.from === "openceo" &&
        one.to !== "owner" &&
        /x\/example を止めました/u.test(one.text),
    );
    assert.deepEqual(
      told.map((one) => one.to).sort(),
      [f.profile.id, mio.id, riku.id].sort(),
    );
    assert.ok(told.every((one) => /聞き直したりしないで/u.test(one.text)));

    // リク does not put it to the owner again: not as a decision, and not
    // as a wait that calls the owner.
    const rikuToken = await f.store.toolToken(riku.id);
    const asked = (await f.service.useTool(rikuToken, {
      tool: "ask_owner",
      args: {
        question: "@example の人間確認を通してもらえますか？",
        options: ["通した", "まだ"],
        default: "まだ",
      },
    })) as { asked: boolean; reply: string };
    assert.equal(asked.asked, false);
    assert.match(asked.reply, /1回出しています/u);
    const noted = (await f.service.useTool(rikuToken, {
      tool: "note_my_wait",
      args: { what: "x/example の人間確認", owner_action: true },
    })) as { noted: boolean; reminder: string };
    assert.equal(noted.noted, true);
    assert.match(noted.reminder, /社長を呼びません/u);
    assert.equal((await f.store.waitNotes())[riku.id]?.ownerAction, false);
    // Something else still reaches the owner.
    const other = (await f.service.useTool(rikuToken, {
      tool: "ask_owner",
      args: {
        question: "note の題を A と B のどちらにしますか？",
        options: ["A", "B"],
        default: "A",
        project: "note",
        background:
          "note の題がまだ決まっておらず、書き出しの準備が止まっています。題を決めると書き出しを進められます。",
        effects: ["A の題で書きます", "B の題で書きます"],
        recommend: "A",
        recommend_reason: "短くて読みやすい題のため",
        no_image_reason: "題の文字だけの話で、画面の見た目には関係しないため",
        needs_owner_approval: false,
      },
    })) as { asked: boolean };
    assert.equal(other.asked, true);

    // Lifted: the same three hear it, ケン does not.
    await f.service.liftAccountHold({ account: "x/example" });
    const lifted = (await log(f.dir)).filter(
      (one) => one.from === "openceo" && /止めを外しました/u.test(one.text),
    );
    assert.deepEqual(
      lifted.map((one) => one.to).sort(),
      [f.profile.id, mio.id, riku.id].sort(),
    );
    assert.ok(!lifted.some((one) => one.to === ken.id));
  } finally {
    await f.cleanup();
  }
});
