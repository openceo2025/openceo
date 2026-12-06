import type { RuntimeEventEnvelope } from "@openceo/contracts";
import type {
  EventStreamTarget,
  ProjectEventStream,
} from "@openceo/application";
import { createRepositories } from "@openceo/database";
import type { Database } from "@openceo/database";

export interface DurableOutboxPublisherOptions {
  readonly db: Database;
  readonly stream: ProjectEventStream;
  readonly targetFor: (
    event: RuntimeEventEnvelope,
  ) => Promise<EventStreamTarget | null>;
  readonly clock?: () => Date;
}

/**
 * Claims persisted publication intent, hands it to the bounded project stream,
 * and marks it only after the adapter accepted the fact. A reconnect can still
 * replay the durable event if the client disconnects after this point.
 */
export class DurableOutboxPublisher {
  readonly #repositories: ReturnType<typeof createRepositories>;
  readonly #stream: ProjectEventStream;
  readonly #targetFor: DurableOutboxPublisherOptions["targetFor"];
  readonly #clock: () => Date;
  #claimCounter = 0;

  constructor(options: DurableOutboxPublisherOptions) {
    this.#repositories = createRepositories(options.db);
    this.#stream = options.stream;
    this.#targetFor = options.targetFor;
    this.#clock = options.clock ?? (() => new Date());
  }

  async drainOnce(limit = 50): Promise<number> {
    this.#claimCounter += 1;
    const now = this.#clock();
    const claimed = await this.#repositories.outbox.claimBatch({
      claimToken: "outbox-local-" + String(this.#claimCounter),
      now,
      leaseUntil: new Date(now.getTime() + 60_000),
      limit,
    });
    for (const message of claimed) {
      try {
        const target = await this.#targetFor(message.event);
        if (target === null) {
          await this.#repositories.outbox.retry(
            message.eventId,
            message.claimToken,
            {
              availableAt: new Date(now.getTime() + 1_000),
              errorCode: "TARGET_NOT_FOUND",
            },
          );
          continue;
        }
        this.#stream.publish({ target, event: message.event });
        await this.#repositories.outbox.markPublished(
          message.eventId,
          message.claimToken,
        );
      } catch {
        await this.#repositories.outbox.retry(
          message.eventId,
          message.claimToken,
          {
            availableAt: new Date(now.getTime() + 1_000),
            errorCode: "STREAM_PUBLISH_FAILED",
          },
        );
      }
    }
    return claimed.length;
  }

  async drainUntilEmpty(maximumBatches = 20): Promise<number> {
    let claimed = 0;
    for (let batch = 0; batch < maximumBatches; batch += 1) {
      const count = await this.drainOnce();
      claimed += count;
      if (count === 0) {
        break;
      }
    }
    return claimed;
  }
}
