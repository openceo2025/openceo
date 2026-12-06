import { createHash } from "node:crypto";
import {
  postRecordFrom,
  type PostingRecord,
  type PostingRecordDraft,
} from "./posting-memory.ts";
import { PUBLISHER_SYSTEM, type PublisherPort } from "./publisher.ts";
export interface PublicationEvent {
  readonly schema_version: 1;
  readonly event_id: string;
  readonly publication_id: string;
  readonly request_id: string;
  readonly destination: "x" | "note";
  readonly revision: number;
  readonly draft_sha256: string;
  readonly account: string;
  readonly worker: { readonly id: string };
  readonly status: "succeeded";
  readonly url: string;
  readonly title: string;
  readonly body: string;
  readonly at: string;
  readonly verification: {
    readonly basis: string;
    readonly independently_verified: boolean;
  };
}
export function publicationId(
  request: string,
  destination: string,
  revision: number,
  sha: string,
): string {
  return `pub-${createHash("sha256")
    .update(`${request}/${destination}/${String(revision)}/${sha}`)
    .digest("hex")
    .slice(0, 40)}`;
}
export function publicationEvent(value: unknown): PublicationEvent {
  if (!value || typeof value !== "object")
    throw new Error("publisher.event_invalid");
  const one = value as Record<string, unknown>;
  for (const key of [
    "event_id",
    "publication_id",
    "request_id",
    "draft_sha256",
    "account",
    "url",
    "title",
    "body",
    "at",
  ])
    if (typeof one[key] !== "string" || String(one[key]).length > 100000)
      throw new Error("publisher.event_invalid");
  const worker = one["worker"] as { id?: unknown } | null,
    verification = one["verification"] as {
      basis?: unknown;
      independently_verified?: unknown;
    } | null;
  if (
    one["schema_version"] !== 1 ||
    one["status"] !== "succeeded" ||
    !["x", "note"].includes(String(one["destination"])) ||
    !Number.isSafeInteger(one["revision"]) ||
    Number(one["revision"]) < 1 ||
    !/^[a-f0-9]{64}$/u.test(String(one["draft_sha256"])) ||
    !worker ||
    typeof worker.id !== "string" ||
    !verification ||
    typeof verification.basis !== "string" ||
    typeof verification.independently_verified !== "boolean" ||
    !Number.isFinite(Date.parse(String(one["at"]))) ||
    !/^https:\/\/(?:x\.com\/[a-zA-Z0-9_]+\/status\/[0-9]+|note\.com\/[a-zA-Z0-9_]+\/n\/n[a-f0-9]{12})$/u.test(
      String(one["url"]),
    ) ||
    one["publication_id"] !==
      publicationId(
        String(one["request_id"]),
        String(one["destination"]),
        Number(one["revision"]),
        String(one["draft_sha256"]),
      ) ||
    one["event_id"] !== `${String(one["publication_id"])}-confirmed-v1`
  )
    throw new Error("publisher.event_invalid");
  return value as PublicationEvent;
}
interface ProjectionRecords {
  diagnose(error: unknown): Promise<void>;
  employee(id: string): Promise<unknown>;
  postingRecords(id: string): Promise<PostingRecord[]>;
  addPostingRecord(
    id: string,
    record: PostingRecordDraft,
  ): Promise<PostingRecord>;
}
/** Durable upstream receipts follow local idempotent projection, never the reverse. */
export class PublicationProjector {
  private writes: Promise<unknown> = Promise.resolve();
  private readonly invalidReported = new Set<string>();
  private readonly store: ProjectionRecords;
  private readonly publisher: PublisherPort;
  constructor(store: ProjectionRecords, publisher: PublisherPort) {
    this.store = store;
    this.publisher = publisher;
  }
  async sync(): Promise<{ projected: number; pending: number }> {
    const work = this.writes.then(async () => {
      const consumer = "openceo/default";
      const response = (await this.publisher.call(
        "publication_events",
        PUBLISHER_SYSTEM,
        { consumer },
      )) as { events?: unknown[] };
      if (!Array.isArray(response.events))
        throw new Error("publisher.events_unsupported");
      const acknowledged: string[] = [];
      for (const raw of response.events) {
        let event: PublicationEvent;
        try {
          event = publicationEvent(raw);
        } catch {
          const key = createHash("sha256")
            .update(JSON.stringify(raw))
            .digest("hex");
          if (!this.invalidReported.has(key)) {
            this.invalidReported.add(key);
            await this.store.diagnose(
              new Error(`publisher.event_invalid:${key}`),
            );
          }
          continue;
        }
        if (!(await this.store.employee(event.worker.id))) continue;
        const records = await this.store.postingRecords(event.worker.id);
        const existing = records.find(
          (one) =>
            one.kind === "post" &&
            one.requestId === event.request_id &&
            one.destination === event.destination,
        );
        const postId = existing?.id ?? event.publication_id;
        if (!existing)
          await this.store.addPostingRecord(
            event.worker.id,
            postRecordFrom({
              id: postId,
              at: event.at,
              account: event.account,
              destination: event.destination,
              requestId: event.request_id,
              title: event.title,
              body: event.body,
              url: event.url,
            }),
          );
        await this.store.addPostingRecord(event.worker.id, {
          kind: "confirmation",
          id: event.event_id,
          at: event.at,
          postId,
          publicationId: event.publication_id,
          account: event.account,
          url: event.url,
          basis: event.verification.basis,
          independentlyVerified: event.verification.independently_verified,
        });
        acknowledged.push(event.event_id);
      }
      if (acknowledged.length)
        await this.publisher.call("ack_publication_events", PUBLISHER_SYSTEM, {
          consumer,
          event_ids: acknowledged,
        });
      return {
        projected: acknowledged.length,
        pending: response.events.length - acknowledged.length,
      };
    });
    this.writes = work.catch(() => undefined);
    return await work;
  }
}
