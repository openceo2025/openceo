import {
  createHash,
  generateKeyPairSync,
  randomUUID,
  sign,
  verify,
} from "node:crypto";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
  openSync,
  closeSync,
  fsyncSync,
  renameSync,
} from "node:fs";
import { join } from "node:path";
import { readdir, readFile } from "node:fs/promises";

export interface ReviewTarget {
  request_id: string;
  revision: number;
  draft_sha256: string;
  draft_bytes_base64: string;
  title: string;
  body: string;
  sources: {
    url: string;
    title: string;
    retrieved_at: string;
    note?: string;
  }[];
  route: {
    persona: string;
    platform: string;
    account_ref: string;
    expected_handle: string;
    chrome_profile: string;
  };
  mode: string;
  content: Record<string, unknown>;
  /**
   * The images Publisher keeps with the request for this destination (a
   * note's heading image, an X attachment): their paths, digests and rights,
   * as Publisher wrote them (CO-075). Part of the fingerprint; absent or
   * empty for a post without images.
   */
  media?: Record<string, unknown>[];
  content_fingerprint: string;
}
export interface ReviewSnapshot {
  schema_version: "openceo.publisher_review.v1";
  request_id: string;
  count: number;
  targets: ReviewTarget[];
}
export interface OwnerReceipt {
  payload: string;
  signature: string;
}
/** Words OpenCEO recorded the owner saying, in one turn it started for them. */
export interface OwnerWords {
  turnId: string;
  said: string;
  at: string;
}

function durableNew(file: string, value: unknown): void {
  const fd = openSync(file, "wx");
  try {
    writeFileSync(fd, JSON.stringify(value), "utf8");
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}
function atomicRecord(file: string, value: unknown): void {
  const pending = `${file}.${randomUUID()}.pending`;
  durableNew(pending, value);
  renameSync(pending, file);
}
export interface PublicationReview {
  id: string;
  fingerprint: string;
  employeeId: string;
  displayMessageId: string;
  turnId: string;
  snapshot: ReviewSnapshot;
  createdAt: string;
  receipt?: OwnerReceipt;
  result?: unknown;
}

export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
      .join(",")}}`;
  return JSON.stringify(value);
}
export function fingerprint(value: unknown): string {
  return (
    "sha256:" + createHash("sha256").update(canonical(value)).digest("hex")
  );
}
function object(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
export function readSnapshot(value: unknown): ReviewSnapshot {
  if (
    !object(value) ||
    value["schema_version"] !== "openceo.publisher_review.v1" ||
    typeof value["request_id"] !== "string" ||
    !Array.isArray(value["targets"]) ||
    value["count"] !== value["targets"].length ||
    !value["targets"].length
  )
    throw new Error("publisher.review_invalid");
  const destinations = new Set<string>();
  for (const target of value["targets"]) {
    if (
      !object(target) ||
      target["request_id"] !== value["request_id"] ||
      !Number.isInteger(target["revision"]) ||
      Number(target["revision"]) < 1 ||
      !object(target["route"]) ||
      !object(target["content"]) ||
      !Array.isArray(target["sources"]) ||
      ![
        "title",
        "body",
        "draft_sha256",
        "draft_bytes_base64",
        "content_fingerprint",
        "mode",
      ].every((k) => typeof target[k] === "string")
    )
      throw new Error("publisher.review_invalid");
    const route = target["route"];
    if (
      ![
        "persona",
        "platform",
        "account_ref",
        "expected_handle",
        "chrome_profile",
      ].every((k) => typeof route[k] === "string")
    )
      throw new Error("publisher.review_invalid");
    const platform = String(route["platform"]);
    if (
      !["note", "x"].includes(platform) ||
      destinations.has(platform) ||
      !["execute_now", "publish_existing_draft"].includes(
        String(target["mode"]),
      )
    )
      throw new Error("publisher.review_invalid");
    destinations.add(platform);
    // Images are kept as Publisher wrote them and checked as part of the
    // fingerprint, never read as instructions (CO-075).
    const media = target["media"] ?? [];
    if (
      !Array.isArray(media) ||
      media.length > 8 ||
      !media.every((one) => object(one))
    )
      throw new Error("publisher.review_invalid");
    const bytes = Buffer.from(String(target["draft_bytes_base64"]), "base64");
    if (
      createHash("sha256").update(bytes).digest("hex") !==
        target["draft_sha256"] ||
      target["content"]["text"] !== target["body"] ||
      (platform === "note" && target["content"]["title"] !== target["title"]) ||
      fingerprint({ content: target["content"], media }) !==
        target["content_fingerprint"]
    )
      throw new Error("publisher.review_invalid");
  }
  // Shape was validated above, including content/hash linkage. Unknown data is
  // preserved in the fingerprint, never interpreted as an instruction.
  return JSON.parse(JSON.stringify(value)) as ReviewSnapshot;
}

/** Durable reviews, ephemeral signing authority: no secret file for agents to read. */
export class PublicationReviews {
  private readonly directory: string;
  private readonly companyId: string;
  private readonly now: () => Date;
  private readonly keys = generateKeyPairSync("ed25519");
  readonly publicKey = this.keys.publicKey
    .export({ type: "spki", format: "pem" })
    .toString();
  /** Public process identity for independently pinned R10 startup. */
  issuer(): { public_key: string; key_sha256: string; company_id: string } {
    return {
      public_key: this.publicKey,
      key_sha256:
        "sha256:" + createHash("sha256").update(this.publicKey).digest("hex"),
      company_id: this.companyId,
    };
  }
  constructor(directory: string, companyId: string, now = () => new Date()) {
    this.directory = directory;
    this.companyId = companyId;
    this.now = now;
    mkdirSync(directory, { recursive: true });
  }
  private path(id: string): string {
    if (!/^[a-f0-9]{64}$/u.test(id))
      throw new Error("publisher.review_id_invalid");
    return join(this.directory, id + ".json");
  }
  /** Only the current office projection. Never a source of authority (ADR 0193). */
  async forDisplay(employees: ReadonlySet<string>) {
    const groups = new Map<string, PublicationReview[]>();
    if (!employees.size) return groups;
    const names = (await readdir(this.directory, { withFileTypes: true }))
      .filter(
        (entry) => entry.isFile() && /^[a-f0-9]{64}\.json$/u.test(entry.name),
      )
      .map((entry) => entry.name)
      .sort();
    // Bounded asynchronous reads leave room for IPC. Iterate results in
    // filename order even if the underlying reads finished out of order.
    const width = 8;
    for (let start = 0; start < names.length; start += width) {
      const chunk = await Promise.all(
        names.slice(start, start + width).map(async (name) => {
          try {
            const row = JSON.parse(
              await readFile(join(this.directory, name), "utf8"),
            ) as PublicationReview;
            if (
              !employees.has(row.employeeId) ||
              name !== row.id + ".json" ||
              typeof row.turnId !== "string" ||
              !row.turnId ||
              typeof row.displayMessageId !== "string" ||
              !row.displayMessageId ||
              typeof row.createdAt !== "string" ||
              !Number.isFinite(Date.parse(row.createdAt))
            )
              return;
            const digest = fingerprint(readSnapshot(row.snapshot));
            if (
              row.fingerprint !== digest ||
              createHash("sha256")
                .update(row.employeeId + ":" + digest)
                .digest("hex") !== row.id
            )
              return;
            if (row.receipt !== undefined) {
              if (
                typeof row.receipt.signature !== "string" ||
                typeof row.receipt.payload !== "string"
              )
                return;
              const payload = JSON.parse(row.receipt.payload) as Record<
                string,
                unknown
              >;
              if (
                payload["company_id"] !== this.companyId ||
                payload["employee_id"] !== row.employeeId ||
                payload["review_id"] !== row.id ||
                payload["display_message_id"] !== row.displayMessageId ||
                payload["conversation_id"] !== row.turnId ||
                payload["fingerprint"] !== digest
              )
                return;
            }
            return row;
          } catch {
            return;
          }
        }),
      );
      for (const review of chunk) {
        if (!review) continue;
        const group = groups.get(review.employeeId);
        if (group) group.push(review);
        else groups.set(review.employeeId, [review]);
      }
    }
    return groups;
  }
  list(employeeId: string): PublicationReview[] {
    return readdirSync(this.directory)
      .filter((name) => /^[a-f0-9]{64}\.json$/u.test(name))
      .flatMap((name) => {
        try {
          const review = JSON.parse(
            readFileSync(join(this.directory, name), "utf8"),
          ) as PublicationReview;
          return review.employeeId === employeeId &&
            fingerprint(review.snapshot) === review.fingerprint
            ? [review]
            : [];
        } catch {
          return [];
        }
      });
  }
  /**
   * Whether a Publisher request was posted, as the reviews recorded it, by
   * anybody (ADR 0153). Only a result Publisher reported as succeeded counts.
   */
  posted(requestId: string): boolean {
    return readdirSync(this.directory)
      .filter((name) => /^[a-f0-9]{64}\.json$/u.test(name))
      .some((name) => {
        try {
          const review = JSON.parse(
            readFileSync(join(this.directory, name), "utf8"),
          ) as PublicationReview;
          const result = review.result as Record<string, unknown> | undefined;
          return (
            review.snapshot.request_id === requestId &&
            result?.["status"] === "succeeded"
          );
        } catch {
          return false;
        }
      });
  }
  create(
    employeeId: string,
    turnId: string,
    value: unknown,
  ): PublicationReview {
    const snapshot = readSnapshot(value);
    const digest = fingerprint(snapshot);
    const id = createHash("sha256")
      .update(employeeId + ":" + digest)
      .digest("hex");
    const prior = this.list(employeeId).find((one) => one.id === id);
    if (prior) return prior;
    const review: PublicationReview = {
      id,
      fingerprint: digest,
      snapshot,
      employeeId,
      turnId,
      displayMessageId: randomUUID(),
      createdAt: this.now().toISOString(),
    };
    atomicRecord(this.path(id), review);
    return review;
  }
  decide(
    employeeId: string,
    id: string,
    digest: string,
    ownerId: string,
    messageId: string,
    decisionText = "この本文で公開して",
  ): PublicationReview {
    if (!ownerId || !messageId) throw new Error("publisher.owner_required");
    const review = this.list(employeeId).find(
      (one) => one.id === id && one.fingerprint === digest,
    );
    if (!review) throw new Error("publisher.display_changed");
    if (this.valid(review)) {
      if (
        object(review.result) &&
        (review.result["status"] === "not_started" ||
          review.result["retryable"] === true)
      ) {
        delete review.result;
        atomicRecord(this.path(id), review);
      }
      return review;
    }
    delete review.result;
    const payload = canonical({
      decision: "publish",
      channel: "openceo-conversation",
      decision_text: decisionText,
      decision_id: randomUUID(),
      owner_id: ownerId,
      company_id: this.companyId,
      employee_id: review.employeeId,
      conversation_id: review.turnId,
      review_id: id,
      fingerprint: digest,
      display_message_id: review.displayMessageId,
      decision_message_id: messageId,
      approved_at: this.now().toISOString(),
      expires_at: new Date(this.now().getTime() + 3600_000).toISOString(),
      snapshot: review.snapshot,
    });
    review.receipt = {
      payload,
      signature: sign(
        null,
        Buffer.from(payload),
        this.keys.privateKey,
      ).toString("base64"),
    };
    // Each event is immutable; the pointer is only a projection and cannot
    // authorize without the process signature.
    durableNew(
      join(this.directory, `decision-${randomUUID()}.json`),
      review.receipt,
    );
    atomicRecord(this.path(id), review);
    return review;
  }
  /**
   * The owner's own words in the conversation are the approval (ADR 0100):
   * no card, no second question. OpenCEO, not the employee, supplies the
   * words; they are signed with the exact snapshot so the scope is audited.
   * Publisher still sends each request and destination at most once.
   *
   * `openceo-posting-level` is the owner's standing level instead (ADR 0130):
   * the employee may post without being asked, and the level's record is the
   * message.
   */
  grant(
    employeeId: string,
    turnId: string,
    value: unknown,
    owner: OwnerWords,
    channel:
      | "openceo-conversation-request"
      | "openceo-posting-level" = "openceo-conversation-request",
  ): PublicationReview {
    if (!owner.turnId || !owner.said.trim() || !owner.at)
      throw new Error("publisher.owner_required");
    const created = this.create(employeeId, turnId, value);
    const review: PublicationReview = {
      ...(this.list(employeeId).find((one) => one.id === created.id) ??
        created),
      turnId,
    };
    const payload = canonical({
      decision: "publish",
      channel,
      decision_text: owner.said,
      decision_id: randomUUID(),
      owner_id: "owner",
      owner_said_at: owner.at,
      company_id: this.companyId,
      employee_id: review.employeeId,
      conversation_id: turnId,
      review_id: review.id,
      fingerprint: review.fingerprint,
      display_message_id: review.displayMessageId,
      decision_message_id: owner.turnId,
      approved_at: this.now().toISOString(),
      expires_at: new Date(this.now().getTime() + 3600_000).toISOString(),
      snapshot: review.snapshot,
    });
    review.receipt = {
      payload,
      signature: sign(
        null,
        Buffer.from(payload),
        this.keys.privateKey,
      ).toString("base64"),
    };
    durableNew(
      join(this.directory, `decision-${randomUUID()}.json`),
      review.receipt,
    );
    atomicRecord(this.path(review.id), review);
    return review;
  }
  /** The owner's words a review was granted on, for the conversation to show. */
  ownerWords(review: PublicationReview): string {
    try {
      const payload = JSON.parse(review.receipt?.payload ?? "{}") as Record<
        string,
        unknown
      >;
      return typeof payload["decision_text"] === "string"
        ? payload["decision_text"]
        : "";
    } catch {
      return "";
    }
  }
  valid(review: PublicationReview): boolean {
    try {
      const receipt = review.receipt;
      if (
        !receipt ||
        !verify(
          null,
          Buffer.from(receipt.payload),
          this.keys.publicKey,
          Buffer.from(receipt.signature, "base64"),
        )
      )
        return false;
      const payload = JSON.parse(receipt.payload) as Record<string, unknown>;
      return (
        payload["fingerprint"] === fingerprint(review.snapshot) &&
        payload["company_id"] === this.companyId &&
        payload["review_id"] === review.id &&
        payload["employee_id"] === review.employeeId &&
        payload["conversation_id"] === review.turnId &&
        payload["display_message_id"] === review.displayMessageId &&
        Date.parse(String(payload["expires_at"])) > this.now().getTime()
      );
    } catch {
      return false;
    }
  }
  authorized(employeeId: string, snapshot: unknown): PublicationReview {
    const review = this.list(employeeId).find(
      (one) => one.fingerprint === fingerprint(snapshot) && this.valid(one),
    );
    if (!review) throw new Error("publisher.owner_authority_required");
    return review;
  }
  result(
    review: PublicationReview,
    result: unknown,
    destination?: string,
  ): void {
    let recordedResult = result;
    if (destination) {
      const latest =
        this.list(review.employeeId).find((one) => one.id === review.id) ??
        review;
      const previous =
        object(latest.result) && object(latest.result["outcomes"])
          ? latest.result["outcomes"]
          : {};
      const outcomes = { ...previous, [destination]: result };
      const values = Object.values(outcomes).filter(object);
      const unknown = values.some((one) =>
        ["outcome_unknown", "manual_required"].includes(String(one["status"])),
      );
      const failed = values.some((one) => one["status"] === "failed");
      const pending = values.some(
        (one) =>
          ![
            "succeeded",
            "failed",
            "manual_required",
            "outcome_unknown",
            "not_started",
          ].includes(String(one["status"])),
      );
      const stopped = values.some((one) => one["status"] === "not_started");
      const count = values.reduce(
        (sum, one) =>
          sum +
          (one["status"] === "succeeded" &&
          typeof one["published_count"] === "number"
            ? one["published_count"]
            : 0),
        0,
      );
      const urls = values.flatMap((one) =>
        typeof one["url"] === "string" && one["url"] ? [one["url"]] : [],
      );
      recordedResult = {
        status: unknown
          ? "outcome_unknown"
          : failed
            ? "failed"
            : pending
              ? "publishing"
              : stopped
                ? count
                  ? "partially_stopped"
                  : "not_started"
                : values.length < review.snapshot.count
                  ? "publishing"
                  : "succeeded",
        published_count: unknown ? null : count,
        retryable: stopped && !unknown && !failed && !pending,
        outcomes,
        urls,
        ...(object(result) && typeof result["code"] === "string"
          ? { code: result["code"] }
          : {}),
      };
    }
    atomicRecord(this.path(review.id), { ...review, result: recordedResult });
  }
}
