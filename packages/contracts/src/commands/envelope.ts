import { Type } from "@sinclair/typebox";
import type { Static } from "@sinclair/typebox";
import {
  IdempotencyKey,
  NamespacedName,
  OpaqueId,
  UtcTimestamp,
} from "../schema/primitives.ts";

/**
 * Who is asking.
 *
 * The kind is a closed set because it changes how the request is authorized: a
 * `human` acts under a membership, an `agent` acts under an employment and a
 * budget policy, and `system` covers internal schedulers that no person
 * triggered. An unrecognised kind must fail rather than default to the most
 * permissive reading.
 *
 * This is the claimed actor, not proof of one. The Control Plane authorizes
 * every command server-side against the authenticated principal (INV-019); a
 * field in a request body is never the authorization decision.
 */
const CommandActorSchema = Type.Object(
  {
    kind: Type.Union([
      Type.Literal("human"),
      Type.Literal("agent"),
      Type.Literal("system"),
    ]),
    id: OpaqueId,
  },
  { additionalProperties: false },
);

/**
 * The command envelope, v1.
 *
 * A command is an intent, expressed in the imperative (`work_item.start`).
 * Events are the finished past (`run.completed`). Keeping the two vocabularies
 * apart is what stops a request from being replayed as though it were a fact.
 *
 * The field set is unchanged from the published v1 schema. Adding or removing a
 * field here is a breaking change to a contract other processes already speak,
 * so it needs a new version and an ADR, not an edit.
 */
export const CommandEnvelopeSchema = Type.Object(
  {
    schemaVersion: Type.Literal(1),
    /** Unique per request. Distinct from `idempotencyKey`: a retry keeps the
     * key and normally gets a fresh `commandId`. */
    commandId: OpaqueId,
    commandType: NamespacedName,
    /** The tenant boundary every downstream query is scoped by (INV-019). */
    companyId: OpaqueId,
    projectId: OpaqueId,
    requestedAt: UtcTimestamp,
    /** Correlates the command with every event and artifact it causes. */
    correlationId: OpaqueId,
    /**
     * The retry identity (INV-006). Two requests carrying the same key are the
     * same intent, however many times a client resends them, and the second one
     * must not start a second run, a second sandbox, or a second charge.
     */
    idempotencyKey: IdempotencyKey,
    actor: CommandActorSchema,
    /** Validated separately against the schema registered for `commandType`. */
    payload: Type.Object({}, { additionalProperties: true }),
  },
  { additionalProperties: false },
);

export type CommandEnvelope = Static<typeof CommandEnvelopeSchema>;
export type CommandActor = Static<typeof CommandActorSchema>;
export type CommandActorKind = CommandActor["kind"];

/** Read back out of the schema so a second list cannot drift from it. */
export const COMMAND_ACTOR_KINDS: readonly CommandActorKind[] = Object.freeze(
  CommandActorSchema.properties.kind.anyOf.map((member) => member.const),
);
