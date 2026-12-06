import type { RuntimeEventEnvelope } from "@openceo/contracts";
import type {
  AuthorizationPolicy,
  EventSubscriptionRequest,
  Principal,
} from "./authorization.ts";

export interface EventStreamTarget {
  readonly companyId: string;
  readonly projectId: string;
  readonly aggregateType: string;
  readonly aggregateId: string;
}

export interface EventStreamIdentity {
  readonly aggregateType: string;
  readonly aggregateId: string;
}

export type ConsumerDelivery =
  | { readonly kind: "accepted"; readonly cursor: number }
  | { readonly kind: "duplicate"; readonly cursor: number }
  | {
      readonly kind: "gap";
      readonly cursor: number;
      readonly expectedSequence: number;
    };

/**
 * Storage port used by the broadcaster. The database adapter's
 * `ConsumerRepository` is structurally compatible: this package does not
 * import Drizzle or PostgreSQL, and the socket never becomes the event store.
 */
export interface EventStreamStore {
  getCursor(consumerId: string, stream: EventStreamIdentity): Promise<number>;
  deliver(
    consumerId: string,
    event: RuntimeEventEnvelope,
  ): Promise<ConsumerDelivery>;
  replay(
    consumerId: string,
    stream: EventStreamIdentity,
    limit?: number,
  ): Promise<RuntimeEventEnvelope[]>;
}

export type EventStreamFrame =
  | { readonly kind: "event"; readonly event: RuntimeEventEnvelope }
  | { readonly kind: "heartbeat"; readonly cursor: number }
  | {
      readonly kind: "gap";
      readonly cursor: number;
      readonly expectedSequence: number;
    }
  | {
      readonly kind: "closed";
      readonly reason: "client" | "backpressure" | "replay_failed";
    };

export interface EventStreamOpenRequest extends EventStreamTarget {
  readonly principal: Principal;
  /** Stable client identity; the server scopes it to actor and target. */
  readonly consumerId: string;
}

export type EventStreamOpenResult =
  | { readonly kind: "opened"; readonly session: EventStreamSession }
  | { readonly kind: "rejected"; readonly code: "NOT_AUTHORIZED" }
  | { readonly kind: "unavailable"; readonly code: "STREAM_UNAVAILABLE" };

interface PendingWaiter {
  readonly resolve: (frame: EventStreamFrame) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

export interface ProjectScopedEvent {
  readonly target: EventStreamTarget;
  readonly event: RuntimeEventEnvelope;
}

const DEFAULT_MAX_PENDING_FRAMES = 32;
const MAXIMUM_MAX_PENDING_FRAMES = 256;
const DEFAULT_REPLAY_LIMIT = 100;
const MAXIMUM_REPLAY_LIMIT = 1000;

function nonEmpty(value: string): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

function validTarget(target: EventStreamTarget): boolean {
  return (
    nonEmpty(target.companyId) &&
    nonEmpty(target.projectId) &&
    nonEmpty(target.aggregateType) &&
    nonEmpty(target.aggregateId)
  );
}

function validConsumerId(value: string): boolean {
  return nonEmpty(value) && value.length <= 128;
}

function sameTarget(
  left: EventStreamTarget,
  right: EventStreamTarget,
): boolean {
  return (
    left.companyId === right.companyId &&
    left.projectId === right.projectId &&
    left.aggregateType === right.aggregateType &&
    left.aggregateId === right.aggregateId
  );
}

function scopedConsumerId(request: EventStreamOpenRequest): string {
  // JSON avoids delimiter ambiguity and makes the tenant/actor binding
  // explicit in diagnostics without exposing a second authorization claim.
  return JSON.stringify([
    request.principal.actorId,
    request.companyId,
    request.projectId,
    request.aggregateType,
    request.aggregateId,
    request.consumerId,
  ]);
}

export interface EventStreamSessionOptions {
  readonly maxPendingFrames?: number;
  readonly replayLimit?: number;
}

/** One authorized, bounded, resumable stream session. */
export class EventStreamSession {
  readonly #store: EventStreamStore;
  readonly #consumerId: string;
  readonly #target: EventStreamTarget;
  readonly #stream: EventStreamIdentity;
  readonly #maxPendingFrames: number;
  readonly #replayLimit: number;
  readonly #onClose: () => void;
  readonly #frames: EventStreamFrame[] = [];
  readonly #pendingEvents: ProjectScopedEvent[] = [];
  readonly #waiters: PendingWaiter[] = [];
  #cursor = 0;
  #initialized = false;
  #draining = false;
  #closed: EventStreamFrame | null = null;

  constructor(
    store: EventStreamStore,
    consumerId: string,
    target: EventStreamTarget,
    onClose: () => void,
    options: EventStreamSessionOptions = {},
  ) {
    this.#store = store;
    this.#consumerId = consumerId;
    this.#target = Object.freeze({ ...target });
    this.#stream = Object.freeze({
      aggregateType: target.aggregateType,
      aggregateId: target.aggregateId,
    });
    const maxPendingFrames =
      options.maxPendingFrames ?? DEFAULT_MAX_PENDING_FRAMES;
    if (
      !Number.isSafeInteger(maxPendingFrames) ||
      maxPendingFrames < 1 ||
      maxPendingFrames > MAXIMUM_MAX_PENDING_FRAMES
    ) {
      throw new Error(
        `maxPendingFrames must be between 1 and ${MAXIMUM_MAX_PENDING_FRAMES}`,
      );
    }
    const replayLimit = options.replayLimit ?? DEFAULT_REPLAY_LIMIT;
    if (
      !Number.isSafeInteger(replayLimit) ||
      replayLimit < 1 ||
      replayLimit > MAXIMUM_REPLAY_LIMIT
    ) {
      throw new Error(
        `replayLimit must be between 1 and ${MAXIMUM_REPLAY_LIMIT}`,
      );
    }
    this.#maxPendingFrames = maxPendingFrames;
    this.#replayLimit = replayLimit;
    this.#onClose = onClose;
  }

  get target(): EventStreamTarget {
    return this.#target;
  }

  get cursor(): number {
    return this.#cursor;
  }

  /**
   * Loads the durable cursor and replay before live frames are considered
   * initialized. The hub registers the session first, so an event published
   * during this await is queued rather than lost.
   */
  async initialize(): Promise<void> {
    if (this.#closed !== null) {
      return;
    }
    this.#cursor = await this.#store.getCursor(this.#consumerId, this.#stream);
    const replayed = await this.#store.replay(
      this.#consumerId,
      this.#stream,
      this.#replayLimit,
    );
    for (const event of replayed) {
      await this.#deliverEvent({ target: this.#target, event }, false);
    }
    this.#initialized = true;
    void this.#drain();
  }

  /**
   * Called by the broadcaster. It never waits on the database or client, so a
   * slow subscriber cannot block the outbox publisher. Overflow closes this
   * session and leaves the durable cursor available for a later reconnect.
   */
  offer(scopedEvent: ProjectScopedEvent): void {
    if (
      this.#closed !== null ||
      !sameTarget(this.#target, scopedEvent.target)
    ) {
      return;
    }
    if (
      this.#frames.length + this.#pendingEvents.length >=
      this.#maxPendingFrames
    ) {
      this.close("backpressure");
      return;
    }
    this.#pendingEvents.push(scopedEvent);
    void this.#drain();
  }

  /** Returns a frame or a heartbeat when the caller's wait ends. */
  next(timeoutMilliseconds = 30_000): Promise<EventStreamFrame> {
    const queued = this.#frames.shift();
    if (queued !== undefined) {
      return Promise.resolve(queued);
    }
    if (this.#closed !== null) {
      return Promise.resolve(this.#closed);
    }
    const timeout = Number.isFinite(timeoutMilliseconds)
      ? Math.max(0, timeoutMilliseconds)
      : 30_000;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        const index = this.#waiters.findIndex(
          (waiter) => waiter.resolve === resolve,
        );
        if (index >= 0) {
          this.#waiters.splice(index, 1);
        }
        resolve({ kind: "heartbeat", cursor: this.#cursor });
      }, timeout);
      this.#waiters.push({ resolve, timer });
    });
  }

  close(reason: "client" | "backpressure" | "replay_failed"): void {
    if (this.#closed !== null) {
      return;
    }
    this.#closed = Object.freeze({ kind: "closed" as const, reason });
    this.#pendingEvents.length = 0;
    this.#frames.length = 0;
    for (const waiter of this.#waiters.splice(0)) {
      clearTimeout(waiter.timer);
      waiter.resolve(this.#closed);
    }
    this.#onClose();
  }

  async #drain(): Promise<void> {
    if (this.#draining || this.#closed !== null || !this.#initialized) {
      return;
    }
    this.#draining = true;
    try {
      while (this.#pendingEvents.length > 0 && this.#closed === null) {
        const next = this.#pendingEvents.shift();
        if (next !== undefined) {
          await this.#deliverEvent(next, true);
        }
      }
    } catch {
      this.close("replay_failed");
    } finally {
      this.#draining = false;
    }
  }

  async #deliverEvent(
    scopedEvent: ProjectScopedEvent,
    replayOnGap: boolean,
  ): Promise<void> {
    const delivery = await this.#store.deliver(
      this.#consumerId,
      scopedEvent.event,
    );
    this.#cursor = delivery.cursor;
    if (delivery.kind === "accepted") {
      // Internal events still advance the durable consumer cursor, otherwise
      // a later user-visible event would look like a permanent gap. They are
      // acknowledged here but never serialized into the client stream.
      if (scopedEvent.event.visibility === "user") {
        this.#enqueue({ kind: "event", event: scopedEvent.event });
      }
      return;
    }
    if (delivery.kind === "duplicate") {
      return;
    }
    // A forward gap is visible to the client and also triggers durable replay;
    // it is never silently skipped. The replayed event list is ordered by the
    // aggregate sequence in the store.
    this.#enqueue({
      kind: "gap",
      cursor: delivery.cursor,
      expectedSequence: delivery.expectedSequence,
    });
    if (!replayOnGap) {
      return;
    }
    const replayed = await this.#store.replay(
      this.#consumerId,
      this.#stream,
      this.#replayLimit,
    );
    for (const event of replayed) {
      await this.#deliverEvent({ target: this.#target, event }, false);
    }
    // The incoming event may not yet be in the replay source in a test or an
    // eventually-consistent adapter. Try it once more; a remaining gap stays
    // diagnosable instead of being acknowledged incorrectly.
    const afterReplay = await this.#store.deliver(
      this.#consumerId,
      scopedEvent.event,
    );
    this.#cursor = afterReplay.cursor;
    if (afterReplay.kind === "accepted") {
      if (scopedEvent.event.visibility === "user") {
        this.#enqueue({ kind: "event", event: scopedEvent.event });
      }
    } else if (afterReplay.kind === "gap") {
      this.#enqueue({
        kind: "gap",
        cursor: afterReplay.cursor,
        expectedSequence: afterReplay.expectedSequence,
      });
    }
  }

  #enqueue(frame: EventStreamFrame): void {
    if (this.#closed !== null) {
      return;
    }
    const waiter = this.#waiters.shift();
    if (waiter !== undefined) {
      clearTimeout(waiter.timer);
      waiter.resolve(frame);
      return;
    }
    if (this.#frames.length >= this.#maxPendingFrames) {
      this.close("backpressure");
      return;
    }
    this.#frames.push(frame);
  }
}

/**
 * Project-scoped broadcast adapter. `publish` is intentionally synchronous:
 * the durable outbox claim/mark loop can hand it a fact without waiting for a
 * browser, a database cursor update, or a slow network client.
 */
export class ProjectEventStream {
  readonly #authorization: AuthorizationPolicy;
  readonly #store: EventStreamStore;
  readonly #sessions = new Set<EventStreamSession>();
  readonly #options: EventStreamSessionOptions;

  constructor(input: {
    readonly authorization: AuthorizationPolicy;
    readonly store: EventStreamStore;
    readonly options?: EventStreamSessionOptions;
  }) {
    this.#authorization = input.authorization;
    this.#store = input.store;
    this.#options = Object.freeze({ ...(input.options ?? {}) });
  }

  async open(request: EventStreamOpenRequest): Promise<EventStreamOpenResult> {
    if (!validTarget(request) || !validConsumerId(request.consumerId)) {
      return { kind: "rejected", code: "NOT_AUTHORIZED" };
    }
    const authorizationRequest: EventSubscriptionRequest = {
      principal: request.principal,
      companyId: request.companyId,
      projectId: request.projectId,
      aggregateType: request.aggregateType,
      aggregateId: request.aggregateId,
    };
    const decision =
      await this.#authorization.authorizeEventSubscription(
        authorizationRequest,
      );
    if (!decision.allowed) {
      return { kind: "rejected", code: "NOT_AUTHORIZED" };
    }

    const holder: { session?: EventStreamSession } = {};
    const session = new EventStreamSession(
      this.#store,
      scopedConsumerId(request),
      request,
      () => {
        if (holder.session !== undefined) {
          this.#sessions.delete(holder.session);
        }
      },
      this.#options,
    );
    holder.session = session;
    this.#sessions.add(session);
    try {
      await session.initialize();
      return { kind: "opened", session };
    } catch {
      session.close("replay_failed");
      return { kind: "unavailable", code: "STREAM_UNAVAILABLE" };
    }
  }

  publish(input: ProjectScopedEvent): void {
    // Internal events remain in storage for diagnosis but never enter this
    // user stream. They still pass through the consumer cursor so a hidden
    // sequence number cannot create a permanent gap for the next user event.
    // Target metadata is required so an aggregate ID cannot be used as an
    // accidental cross-project authorization key.
    if (!validTarget(input.target)) {
      return;
    }
    for (const session of this.#sessions) {
      session.offer(input);
    }
  }

  close(): void {
    for (const session of [...this.#sessions]) {
      session.close("client");
    }
  }
}
