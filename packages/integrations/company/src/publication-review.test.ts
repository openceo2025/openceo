import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryRecords } from "./records.ts";
import { CompanyService } from "./service.ts";
import { RecordedBridge } from "./recorded.ts";
import { BUILT_IN_RECORDINGS } from "./recordings.ts";
import test from "node:test";
import {
  PublicationReviews,
  fingerprint,
  readSnapshot,
  type ReviewSnapshot,
} from "./publication-review.ts";

// Entirely synthetic: these names, bytes and routes are not a real article.
export function snapshot(): ReviewSnapshot {
  const bytes = Buffer.from("---\ntitle: 合成題名\n---\n合成本文\n");
  const content = {
    title: "合成題名",
    text: "合成本文\n",
    locale: "ja",
    format: "markdown",
  };
  return {
    schema_version: "openceo.publisher_review.v1",
    request_id: "test-note",
    count: 1,
    targets: [
      {
        request_id: "test-note",
        revision: 1,
        draft_sha256: createHash("sha256").update(bytes).digest("hex"),
        draft_bytes_base64: bytes.toString("base64"),
        title: "合成題名",
        body: "合成本文\n",
        sources: [],
        route: {
          persona: "nicchi",
          platform: "note",
          account_ref: "synthetic-note",
          expected_handle: "synthetic",
          chrome_profile: "synthetic",
        },
        mode: "execute_now",
        content,
        content_fingerprint: fingerprint({ content, media: [] }),
      },
    ],
  };
}

test("reviews persist exact content; only signed matching owner decisions authorize", () => {
  const directory = mkdtempSync(join(tmpdir(), "publication-review-"));
  let now = new Date("2026-10-29T00:00:00Z");
  try {
    const reviews = new PublicationReviews(
      directory,
      "company-test",
      () => now,
    );
    const value = snapshot();
    assert.deepEqual(reviews.issuer(), {
      public_key: reviews.publicKey,
      key_sha256:
        "sha256:" +
        createHash("sha256").update(reviews.publicKey).digest("hex"),
      company_id: "company-test",
    });
    const review = reviews.create("employee", "turn", value);
    assert.equal(reviews.create("employee", "turn", value).id, review.id);
    assert.deepEqual(reviews.list("employee")[0]?.snapshot, value);
    assert.throws(
      () => reviews.authorized("employee", value),
      /authority_required/u,
    );
    assert.throws(
      () => reviews.decide("employee", review.id, "wrong", "owner", "message"),
      /display_changed/u,
    );
    assert.throws(
      () =>
        reviews.decide(
          "employee",
          review.id,
          review.fingerprint,
          "",
          "message",
        ),
      /owner_required/u,
    );
    const decided = reviews.decide(
      "employee",
      review.id,
      review.fingerprint,
      "device-owner",
      "owner-message",
    );
    assert.ok(reviews.valid(decided));
    assert.equal(
      reviews.decide(
        "employee",
        review.id,
        review.fingerprint,
        "device-owner",
        "duplicate",
      ).receipt?.payload,
      decided.receipt?.payload,
    );
    assert.equal(reviews.authorized("employee", value).id, review.id);
    for (const mutate of [
      (s: ReviewSnapshot) => s.count++,
      (s: ReviewSnapshot) => s.targets[0]!.revision++,
      (s: ReviewSnapshot) => {
        s.targets[0]!.route.account_ref = "other";
      },
      (s: ReviewSnapshot) => {
        s.targets[0]!.body += "x";
      },
      (s: ReviewSnapshot) => {
        s.targets[0]!.content["existing_draft"] = { note_key: "nother" };
      },
    ]) {
      const changed = structuredClone(value);
      mutate(changed);
      assert.throws(
        () => reviews.authorized("employee", changed),
        /authority_required/u,
      );
    }
    const forged = structuredClone(decided);
    forged.receipt!.payload = forged.receipt!.payload.replace(
      "device-owner",
      "forged-owner",
    );
    assert.equal(reviews.valid(forged), false);
    const restarted = new PublicationReviews(
      directory,
      "company-test",
      () => now,
    );
    assert.equal(restarted.list("employee").length, 1);
    assert.equal(restarted.valid(decided), false);
    now = new Date("2026-10-29T02:00:00Z");
    assert.equal(reviews.valid(decided), false);
    reviews.result(decided, {
      status: "not_started",
      published_count: 0,
      code: "r10.platform_unavailable",
    });
    const again = reviews.create("employee", "turn", value);
    assert.equal(again.id, review.id);
    const renewed = reviews.decide(
      "employee",
      again.id,
      again.fingerprint,
      "device-owner",
      "new-owner-message",
    );
    assert.ok(reviews.valid(renewed));
    assert.equal(
      renewed.result,
      undefined,
      "a pre-send refusal can be reviewed again without losing the stable scope",
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("malformed count, bytes, duplicate targets and displayed text fail closed", () => {
  assert.deepEqual(readSnapshot(snapshot()), snapshot());
  for (const mutate of [
    (s: ReviewSnapshot) => s.count++,
    (s: ReviewSnapshot) => {
      s.targets[0]!.body += "x";
    },
    (s: ReviewSnapshot) => {
      s.targets[0]!.draft_bytes_base64 = "AAAA";
    },
    (s: ReviewSnapshot) => {
      s.targets.push(s.targets[0]!);
      s.count++;
    },
  ]) {
    const value = snapshot();
    mutate(value);
    assert.throws(() => readSnapshot(value), /review_invalid/u);
  }
});

test("results retain each approved destination and total only confirmed sends", () => {
  const directory = mkdtempSync(join(tmpdir(), "publication-results-"));
  try {
    const reviews = new PublicationReviews(directory, "company-test");
    const value = snapshot();
    const x = {
      ...structuredClone(value.targets[0]!),
      title: "",
      route: { ...value.targets[0]!.route, platform: "x" },
      content: { text: value.targets[0]!.body },
    };
    x.content_fingerprint = fingerprint({ content: x.content, media: [] });
    value.targets.push(x);
    value.count = 2;
    const review = reviews.create("employee", "turn", value);
    reviews.result(
      review,
      {
        status: "succeeded",
        published_count: 1,
        url: "https://note.com/synthetic/n/n000000000000",
      },
      "note",
    );
    reviews.result(
      review,
      {
        status: "not_started",
        published_count: 0,
        code: "r10.platform_unavailable",
      },
      "x",
    );
    let result = reviews.list("employee")[0]!.result as Record<string, unknown>;
    assert.equal(result["published_count"], 1);
    assert.equal(result["status"], "partially_stopped");
    assert.equal(result["retryable"], true);
    reviews.result(
      review,
      { status: "succeeded", published_count: 1, url: null },
      "x",
    );
    result = reviews.list("employee")[0]!.result as Record<string, unknown>;
    assert.equal(result["published_count"], 2);
    assert.equal(result["status"], "succeeded");
    assert.deepEqual(result["urls"], [
      "https://note.com/synthetic/n/n000000000000",
    ]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("a post with images is reviewed with the images Publisher kept, and they stay in the snapshot (CO-075)", () => {
  const directory = mkdtempSync(join(tmpdir(), "publication-media-"));
  try {
    const reviews = new PublicationReviews(directory, "company-test");
    const value = snapshot();
    const target = value.targets[0]!;
    const media = [
      {
        kind: "heading",
        path: "requests/test-note/heading.png",
        sha256: "a".repeat(64),
        rights: { owner: "synthetic", license: "own-work" },
      },
    ];
    target.media = media;
    target.content_fingerprint = fingerprint({
      content: target.content,
      media,
    });
    const review = reviews.create("employee", "turn", value);
    assert.deepEqual(review.snapshot.targets[0]?.media, media);
    // Images the fingerprint was not made over, or made without, fail closed.
    const changed = snapshot();
    changed.targets[0]!.media = [{ ...media[0]!, sha256: "b".repeat(64) }];
    changed.targets[0]!.content_fingerprint = target.content_fingerprint;
    assert.throws(() => readSnapshot(changed), /review_invalid/u);
    const dropped = structuredClone(value);
    delete dropped.targets[0]!.media;
    assert.throws(() => readSnapshot(dropped), /review_invalid/u);
    for (const bad of ["x", ["x"], Array.from({ length: 9 }, () => ({}))]) {
      const odd = structuredClone(value) as unknown as {
        targets: Record<string, unknown>[];
      };
      odd.targets[0]!["media"] = bad;
      assert.throws(() => readSnapshot(odd), /review_invalid/u);
    }
    // Without images, as before.
    assert.doesNotThrow(() => readSnapshot(snapshot()));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("one office read groups reviews by employee, excludes private or corrupt records and never supplies authority", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "office-reviews-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let at = Date.parse("2026-01-01T00:00:00Z");
  const now = () => new Date(at);
  const store = new MemoryRecords(now);
  const options = {
    store,
    now,
    bridge: new RecordedBridge({ recordings: BUILT_IN_RECORDINGS, pace: 0 }),
    constitution: "fake",
  };
  const hire = (name: string) =>
    store.hire({
      name,
      agency: "openai-plan",
      tool: "codex",
      look: "look-a",
      model: "",
      effort: "",
    });
  const a = await hire("first"),
    b = await hire("second"),
    c = await hire("empty");
  const without = await new CompanyService(options).view();
  assert.ok(without.employees.every((e) => !("publicationReviews" in e)));
  const reviews = new PublicationReviews(dir, "test", now);
  const service = new CompanyService({
    ...options,
    publicationReviews: reviews,
  });
  const value = snapshot();
  const first = reviews.create(a.id, "turn-1", value);
  const other = reviews.create(b.id, "turn-2", value);
  const decided = reviews.decide(
    a.id,
    first.id,
    first.fingerprint,
    "private-actor",
    "private-message",
    "合成確認",
  );
  reviews.result(decided, { status: "succeeded" });
  const expected = [];
  for (let i = 0; i < 10; i++) {
    const s = snapshot();
    s.targets[0]!.revision = i + 2;
    reviews.create(a.id, "turn-" + i, s);
  }
  for (const r of reviews.list(a.id)) expected.push(r.id);
  const batch = t.mock.method(reviews, "forDisplay"),
    list = t.mock.method(reviews, "list");
  const [view, parallel] = await Promise.all([service.view(), service.view()]);
  assert.deepEqual(parallel, view);
  assert.equal(batch.mock.callCount(), 1);
  assert.equal(list.mock.callCount(), 0);
  const rows = (id: string) =>
    view.employees.find((e) => e.id === id)!.publicationReviews!;
  assert.deepEqual(
    rows(a.id).map((r) => r.id),
    expected,
  );
  assert.deepEqual(
    rows(b.id).map((r) => r.id),
    [other.id],
  );
  assert.deepEqual(rows(c.id), []);
  const shown = rows(a.id).find((r) => r.id === first.id)!;
  assert.equal(shown.approved, true);
  assert.equal(shown.ownerWords, "合成確認");
  assert.deepEqual(shown.result, { status: "succeeded" });
  assert.doesNotMatch(
    JSON.stringify(view),
    /private-actor|private-message|receipt|signature/u,
  );
  assert.equal(reviews.authorized(a.id, value).id, first.id);
  assert.equal(list.mock.callCount(), 1);
  assert.throws(() => reviews.authorized(b.id, value));
  at += 3600001;
  const past = (await service.view()).employees
    .find((e) => e.id === a.id)!
    .publicationReviews!.find((r) => r.id === first.id)!;
  assert.equal(past.approved, false);
  assert.equal(past.ownerWords, "合成確認");
  assert.deepEqual(past.result, shown.result);
  const file = join(dir, first.id + ".json");
  writeFileSync(file, JSON.stringify({ ...decided, employeeId: b.id }));
  writeFileSync(join(dir, "a".repeat(64) + ".json"), JSON.stringify(other));
  writeFileSync(join(dir, "b".repeat(64) + ".json"), "{");
  writeFileSync(
    join(dir, other.id + ".json"),
    JSON.stringify({ ...other, fingerprint: "invalid" }),
  );
  const invalid = await service.view();
  assert.equal(
    invalid.employees.flatMap((e) => e.publicationReviews ?? []).length,
    expected.length - 1,
  );
  assert.ok(
    invalid.employees.find((e) => e.id === b.id)!.publicationReviews!.length ===
      0,
  );
  assert.doesNotMatch(JSON.stringify(invalid), /合成確認/u);
  assert.throws(() => reviews.authorized(a.id, value));
  assert.equal(batch.mock.callCount(), 3);
});
