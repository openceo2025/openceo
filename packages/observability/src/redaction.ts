import type {
  TelemetryAttributes,
  TelemetryContext,
  TelemetryScalar,
} from "./port.ts";

/**
 * A small, reviewed allowlist rather than a denylist. New fields stay out of
 * telemetry until their data classification is explicit.
 */
export const TELEMETRY_ATTRIBUTE_KEYS = Object.freeze([
  "command.type",
  "command.outcome",
  "workflow.id",
  "workflow.status",
  "activity.name",
  "activity.attempt",
  "tool.name",
  "event.id",
  "event.type",
  "event.sequence",
  "event.source",
  "event.visibility",
  "artifact.id",
  "artifact.kind",
  "artifact.content_digest",
  "artifact.size_bytes",
  "source.commit",
  "run.status",
  "error.code",
  "error.retryable",
  "outcome",
  "duration_ms",
] as const);

const ALLOWED = new Set<string>(TELEMETRY_ATTRIBUTE_KEYS);
const SENSITIVE_KEY =
  /(?:secret|token|password|cookie|authorization|credential|prompt|email|phone|raw|body|contents|private|api[_-]?key)/i;
const SENSITIVE_VALUE =
  /(?:^|\b)(?:bearer\s+|sk-[a-z0-9_-]+|gh[pousr]_[a-z0-9_]+|AKIA[0-9A-Z]{16})(?:$|\b)/i;
const EMAIL_VALUE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAXIMUM_STRING_LENGTH = 256;

export interface SanitizedAttributes {
  readonly attributes: TelemetryAttributes;
  readonly redactionCount: number;
}

function safeString(value: string): boolean {
  return (
    value.length <= MAXIMUM_STRING_LENGTH &&
    !SENSITIVE_VALUE.test(value) &&
    !EMAIL_VALUE.test(value)
  );
}

function scalar(value: unknown): TelemetryScalar | undefined {
  if (value === null || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "string") {
    return safeString(value) ? value : "[REDACTED]";
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  return undefined;
}

/** Removes unknown fields and replaces values that look like secrets or PII. */
export function sanitizeAttributes(
  input: Readonly<Record<string, unknown>> = {},
): SanitizedAttributes {
  const output: Record<string, TelemetryScalar> = {};
  let redactionCount = 0;
  for (const [key, value] of Object.entries(input)) {
    if (!ALLOWED.has(key)) {
      redactionCount += 1;
      continue;
    }
    if (SENSITIVE_KEY.test(key)) {
      redactionCount += 1;
      output[key] = "[REDACTED]";
      continue;
    }
    const clean = scalar(value);
    if (clean === undefined) {
      redactionCount += 1;
      output[key] = "[REDACTED]";
      continue;
    }
    if (clean === "[REDACTED]") {
      redactionCount += 1;
    }
    output[key] = clean;
  }
  return Object.freeze({
    attributes: Object.freeze(output),
    redactionCount,
  });
}

function safeIdentity(value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  return /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value)
    ? value
    : "[REDACTED]";
}

/** Converts context into the same semantic attribute names for every layer. */
export function attributesForContext(
  context: TelemetryContext,
): Readonly<Record<string, unknown>> {
  return {
    "workflow.id": safeIdentity(context.workflowId),
    "run.status": undefined,
    "activity.name": safeIdentity(context.activity),
  };
}

/** A deterministic W3C-shaped trace ID for a correlation identifier. */
export function traceIdFromCorrelation(correlationId: string): string {
  if (typeof correlationId !== "string" || correlationId.length === 0) {
    throw new Error("correlationId must not be empty");
  }
  const words = [0x811c9dc5, 0x9e3779b9, 0x85ebca6b, 0xc2b2ae35];
  for (let index = 0; index < correlationId.length; index += 1) {
    const code = correlationId.charCodeAt(index);
    for (let word = 0; word < words.length; word += 1) {
      const current = words[word];
      if (current === undefined) {
        continue;
      }
      const mixed = Math.imul(current ^ (code + word), 0x01000193);
      words[word] = (mixed ^ (mixed >>> 13)) >>> 0;
    }
  }
  const trace = words
    .map((word) => word.toString(16).padStart(8, "0"))
    .join("");
  return trace === "00000000000000000000000000000000"
    ? "00000000000000000000000000000001"
    : trace;
}
