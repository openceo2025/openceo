import { DomainError } from "../errors.ts";

/**
 * Identifier text rules. They match the `opaqueId` definition published in the
 * JSON Schema files under `contracts/`, so a value that survives wire
 * validation also survives this constructor and the reverse.
 *
 * The character set deliberately excludes `/`, whitespace, and `%` so that an
 * identifier can be placed in a URL path segment, a log line, or a stream
 * cursor without escaping, and so that a path or query fragment cannot be
 * smuggled in through an identifier field.
 */
const MINIMUM_LENGTH = 8;
const MAXIMUM_LENGTH = 128;
const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;

/**
 * Every identifier kind used by the Foundation vertical slice. The kind is a
 * compile-time discipline only: identifiers stay opaque, so nothing may parse a
 * value to discover which aggregate it belongs to.
 */
export const ID_KINDS = [
  "actor",
  "agency",
  "approval",
  "artifact",
  "causation",
  "command",
  "company",
  "correlation",
  "employee",
  "employment",
  "event",
  "project",
  "release",
  "run",
  "work_item",
] as const;

export type IdKind = (typeof ID_KINDS)[number];

declare const idKindBrand: unique symbol;

/**
 * An identifier of exactly one kind.
 *
 * The brand exists only in the type system, so a `CompanyId` cannot be passed
 * where a `ProjectId` is expected even though both are strings at runtime. A
 * value therefore has to pass through a named constructor at the boundary where
 * its kind is actually known.
 */
export type OpaqueId<TKind extends IdKind> = string & {
  readonly [idKindBrand]: TKind;
};

function reject(kind: IdKind, reason: string): never {
  throw new DomainError(
    "INVALID_IDENTIFIER",
    `A ${kind} identifier is invalid.`,
    // The rejected text is never echoed: identifiers reach this code from
    // untrusted input and end up in logs, so only the shape is reported.
    { details: { kind, reason } },
  );
}

/**
 * Validates identifier text and brands it with a kind.
 *
 * There is no runtime difference between kinds, so this cannot detect a caller
 * that passes a project identifier as a company identifier. It rejects text
 * that could not be an identifier at all, and the type system covers the rest.
 */
export function opaqueId<TKind extends IdKind>(
  kind: TKind,
  value: unknown,
): OpaqueId<TKind> {
  if (typeof value !== "string") {
    reject(kind, "not_a_string");
  }
  if (value.length < MINIMUM_LENGTH) {
    reject(kind, "too_short");
  }
  if (value.length > MAXIMUM_LENGTH) {
    reject(kind, "too_long");
  }
  if (!IDENTIFIER_PATTERN.test(value)) {
    reject(kind, "unsupported_characters");
  }
  return value as OpaqueId<TKind>;
}

/**
 * Reports whether text could be an identifier of any kind. Use it to branch on
 * shape; use {@link opaqueId} to obtain a typed value.
 */
export function isIdentifierText(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length >= MINIMUM_LENGTH &&
    value.length <= MAXIMUM_LENGTH &&
    IDENTIFIER_PATTERN.test(value)
  );
}

export type ActorId = OpaqueId<"actor">;
export type AgencyId = OpaqueId<"agency">;
export type ApprovalId = OpaqueId<"approval">;
export type ArtifactId = OpaqueId<"artifact">;
export type CausationId = OpaqueId<"causation">;
export type CommandId = OpaqueId<"command">;
export type CompanyId = OpaqueId<"company">;
export type CorrelationId = OpaqueId<"correlation">;
export type EmployeeId = OpaqueId<"employee">;
export type EmploymentId = OpaqueId<"employment">;
export type EventId = OpaqueId<"event">;
export type ProjectId = OpaqueId<"project">;
export type ReleaseId = OpaqueId<"release">;
export type RunId = OpaqueId<"run">;
export type WorkItemId = OpaqueId<"work_item">;

export const actorId = (value: unknown): ActorId => opaqueId("actor", value);
export const agencyId = (value: unknown): AgencyId => opaqueId("agency", value);
export const approvalId = (value: unknown): ApprovalId =>
  opaqueId("approval", value);
export const artifactId = (value: unknown): ArtifactId =>
  opaqueId("artifact", value);
export const causationId = (value: unknown): CausationId =>
  opaqueId("causation", value);
export const commandId = (value: unknown): CommandId =>
  opaqueId("command", value);
export const companyId = (value: unknown): CompanyId =>
  opaqueId("company", value);
export const correlationId = (value: unknown): CorrelationId =>
  opaqueId("correlation", value);
export const employeeId = (value: unknown): EmployeeId =>
  opaqueId("employee", value);
export const employmentId = (value: unknown): EmploymentId =>
  opaqueId("employment", value);
export const eventId = (value: unknown): EventId => opaqueId("event", value);
export const projectId = (value: unknown): ProjectId =>
  opaqueId("project", value);
export const releaseId = (value: unknown): ReleaseId =>
  opaqueId("release", value);
export const runId = (value: unknown): RunId => opaqueId("run", value);
export const workItemId = (value: unknown): WorkItemId =>
  opaqueId("work_item", value);

/**
 * Compares two identifiers of the same kind. Identifiers are compared byte for
 * byte: they are case sensitive and are never normalised, because a provider
 * may treat `Ab` and `aB` as different objects.
 */
export function sameIdentifier<TKind extends IdKind>(
  left: OpaqueId<TKind>,
  right: OpaqueId<TKind>,
): boolean {
  return left === right;
}
