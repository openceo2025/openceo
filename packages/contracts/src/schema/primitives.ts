import { Type } from "@sinclair/typebox";
import type { TSchema } from "@sinclair/typebox";
// Imported for its registration side effect: TypeBox fails closed on an
// unregistered `format`, so the assertions must exist before any schema below
// declares one.
import "./formats.ts";

/**
 * The primitive shapes every versioned contract is built from.
 *
 * They are defined once here and referenced everywhere else, so the wire rule
 * and the `@openceo/domain` value constructor for the same concept cannot drift
 * apart. Each one restates the rule its value object enforces; the comment
 * beside it says which, because this package must not import the domain (a
 * consumer has to be able to validate a payload before any business rule
 * loads).
 *
 * The schemas are plain data. A caller that needs a variant (a different length
 * bound, a nullable form) composes a new schema instead of mutating one of
 * these, because they are shared by every contract in the repository.
 */

/**
 * An opaque identifier. Matches `opaqueId` in `packages/domain/src/values`.
 *
 * The character set excludes `/`, whitespace, and `%` so that an identifier can
 * sit in a URL path segment, a log line, or a stream cursor unescaped, and so
 * that a path fragment cannot be smuggled through an identifier field.
 */
export const OpaqueId = Type.String({
  minLength: 8,
  maxLength: 128,
  pattern: "^[A-Za-z0-9][A-Za-z0-9._:-]*$",
});

/**
 * An instant in canonical UTC, `YYYY-MM-DDTHH:MM:SS.mmmZ`.
 *
 * The pattern and the `format` assertion do different jobs. The pattern fixes
 * the spelling, which a validator that treats `format` as a bare annotation
 * still enforces. The format, registered in `./formats.ts`, rejects a spelling
 * that denotes no real instant: `2026-02-30T00:00:00.000Z` matches the pattern,
 * and `Date.parse` would roll it forward into March rather than refuse it.
 *
 * Exactly three fractional digits are required rather than optional. Timestamps
 * appear inside approval fingerprints and content digests, which are compared
 * byte for byte, so one instant must have exactly one spelling on the wire.
 */
export const UtcTimestamp = Type.String({
  format: "date-time",
  pattern: "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$",
});

/**
 * A content digest written as `algorithm:lowercase-hex`, restricted to the
 * algorithms `packages/domain/src/values/digest.ts` accepts. The hex length is
 * pinned per algorithm because a truncated hash is still valid hex and would be
 * far easier to collide than its algorithm name suggests.
 */
export const Digest = Type.String({
  pattern: "^(?:sha256:[0-9a-f]{64}|sha512:[0-9a-f]{128})$",
});

/**
 * A W3C trace context trace-id: 32 lowercase hex characters. Correlation only;
 * it never carries content (INV-016).
 */
export const TraceId = Type.String({ pattern: "^[0-9a-f]{32}$" });

/**
 * A per-aggregate stream position. One-based, because zero is reserved as the
 * cursor value meaning "nothing consumed yet" (INV-004).
 */
export const Sequence = Type.Integer({ minimum: 1 });

/** A one-based attempt counter, ordered like {@link Sequence}. */
export const Attempt = Type.Integer({ minimum: 1 });

/**
 * A namespaced fact or intent name such as `file.written` or
 * `work_item.start`.
 */
export const NamespacedName = Type.String({
  pattern: "^[a-z][a-z0-9_]*(\\.[a-z][a-z0-9_]*)+$",
  maxLength: 128,
});

/** An aggregate type name such as `run`. */
export const AggregateType = Type.String({
  pattern: "^[a-z][a-z0-9_]*$",
  maxLength: 64,
});

/**
 * A stable machine-readable code, SCREAMING_SNAKE_CASE. Codes are compared by
 * clients, so they must never embed a value, an identifier, or anything else
 * derived from untrusted input.
 */
export const StableCode = Type.String({
  pattern: "^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$",
  maxLength: 64,
});

/**
 * A repository-relative POSIX path.
 *
 * Absolute paths, drive letters, `..` segments, and backslashes are refused by
 * the pattern rather than normalised, because a path in an event is a reference
 * a consumer may resolve, and a traversal that survives validation would let a
 * sandbox report writes outside its own project.
 */
export const ProjectRelativePath = Type.String({
  minLength: 1,
  maxLength: 1024,
  pattern:
    "^(?!.*(?:^|/)\\.\\.(?:/|$))[A-Za-z0-9._][A-Za-z0-9._-]*(?:/[A-Za-z0-9._][A-Za-z0-9._-]*)*$",
});

/**
 * A path relative to a run's workspace, as a person names their files: in any
 * script, with spaces (ADR 0055).
 *
 * Wider than {@link ProjectRelativePath}, which every other event keeps, so a
 * consumer of those events is never handed a name its schema refuses. The same
 * things stay refused: an absolute path, a drive letter, a backslash, an empty
 * or `..` segment. So do the characters that make a name lie about itself or
 * mean something to a shell or to Windows: control characters, bidirectional
 * and zero-width formatting, `:*?"<>|`, and a space at either end of a segment.
 *
 * Written with `\u` escapes only, so the pattern means the same with and
 * without a validator's Unicode flag.
 */
export const WorkspacePath = Type.String({
  minLength: 1,
  maxLength: 1024,
  pattern: workspacePathPattern(),
});

function workspacePathPattern(): string {
  const refused = String.raw`\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff/\\:*?"<>|`;
  const inner = `[^${refused}]`;
  const edge = `[^${refused} ]`;
  const segment = `${edge}(?:${inner}*${edge})?`;
  return String.raw`^(?!(?:.*/)?\.\.(?:/|$))` + `${segment}(?:/${segment})*$`;
}

/** A full Git commit object name. */
export const CommitSha = Type.String({ pattern: "^[0-9a-f]{40}$" });

/**
 * A short, human-readable label produced by the Control Plane, never by a model
 * and never copied from command output. Bounded so that a payload cannot become
 * a log transport (INV-016).
 */
export const Label = Type.String({ minLength: 1, maxLength: 200 });

/**
 * A reference to something outside this payload: a provider object name, a Mind
 * Atlas node path, a URL. It is a pointer, not content.
 */
export const Reference = Type.String({ minLength: 1, maxLength: 512 });

/** A non-negative count of bytes, milliseconds, items, and the like. */
export const NonNegativeInteger = Type.Integer({ minimum: 0 });

/**
 * An RFC 6901 JSON pointer into a rejected document, such as `/payload/title`.
 *
 * A pointer names a field. It never carries the value that was rejected, which
 * is what makes it safe to return to a caller and to send to telemetry
 * (INV-016). The root document is `/`, matching how the decoders in this
 * package report a whole-document failure.
 */
export const JsonPointer = Type.String({
  pattern: "^(?:/(?:[^/~]|~[01])*)+$",
  maxLength: 256,
});

/**
 * An idempotency key as published in `contracts/commands/v1/`. The bounds match
 * `packages/domain/src/values/idempotency-key.ts`: long enough that a key
 * carries real entropy, bounded so it cannot become a payload of its own.
 */
export const IdempotencyKey = Type.String({ minLength: 16, maxLength: 200 });

/**
 * An exact amount in the minor unit of one currency. Mirrors `MoneyWire` in the
 * domain: the amount travels as a canonical decimal string because a JSON
 * number cannot carry a `bigint` and a parser would round it, and because
 * amounts are compared byte for byte inside approval fingerprints.
 */
export const Money = Type.Object(
  {
    minorUnits: Type.String({
      pattern: "^(?:0|-?[1-9][0-9]*)$",
      maxLength: 40,
    }),
    currency: Type.String({ pattern: "^[A-Z]{3}$" }),
  },
  { additionalProperties: false },
);

/**
 * Wraps a schema so the property stays present and explicitly carries `null`.
 *
 * An absent key and a key set to `null` would be two spellings of "no value",
 * and fixtures, digests, and idempotency keys are compared byte for byte. An
 * optional property would also make a producer's omission indistinguishable
 * from a serializer that dropped the field.
 */
export function Nullable<TInner extends TSchema>(inner: TInner) {
  return Type.Union([inner, Type.Null()]);
}
