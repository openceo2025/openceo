/**
 * The frames `/v1/events` writes, read back.
 *
 * `packages/application/src/event-stream.ts` defines them, but that package is
 * `application` and this one may not depend on it. So the shape is restated
 * and parsed defensively: a frame this build does not recognise is `null`
 * rather than a crash, because the server is allowed to be ahead of the
 * browser (INV-013).
 */
export type StreamFrame =
  | {
      readonly kind: "event";
      readonly event: Readonly<Record<string, unknown>>;
    }
  | { readonly kind: "heartbeat"; readonly cursor: number }
  | {
      readonly kind: "gap";
      readonly cursor: number;
      readonly expectedSequence: number;
    }
  | { readonly kind: "closed"; readonly reason: string };

/** Parses one NDJSON line, or `null` when it is not a frame this build reads. */
export function readFrame(line: string): StreamFrame | null {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const frame = value as Record<string, unknown>;
  const kind = frame["kind"];

  if (kind === "event") {
    const event = frame["event"];
    if (typeof event !== "object" || event === null) return null;
    return { kind: "event", event: event as Record<string, unknown> };
  }
  if (kind === "heartbeat") {
    const cursor = frame["cursor"];
    if (typeof cursor !== "number") return null;
    return { kind: "heartbeat", cursor };
  }
  if (kind === "gap") {
    const cursor = frame["cursor"];
    const expectedSequence = frame["expectedSequence"];
    if (typeof cursor !== "number" || typeof expectedSequence !== "number") {
      return null;
    }
    return { kind: "gap", cursor, expectedSequence };
  }
  if (kind === "closed") {
    const reason = frame["reason"];
    return { kind: "closed", reason: typeof reason === "string" ? reason : "" };
  }
  return null;
}
