/**
 * Identifiers and digests a test can predict.
 *
 * Every value here is a counter rendered in a fixed way. No random source, no
 * clock, no hash of anything real. Two runs of the same code produce the same
 * identifiers, which is what lets a fixture be compared byte for byte and lets
 * a failure name the exact event that differed.
 *
 * The shapes match the wire primitives in `@openceo/contracts`, so a value from
 * here passes the same validation a production identifier does. That matters:
 * a fixture built from identifiers the contract would reject proves nothing.
 */

/** The counter interface every generator here shares. */
export interface IdSequence {
  /** The next identifier, advancing the counter. */
  next(): string;
  /** Returns the counter to its starting value. */
  reset(): void;
}

const PREFIX_PATTERN = /^[a-z][a-z0-9_]*$/;

/**
 * Creates `prefix_0001`, `prefix_0002`, and so on.
 *
 * Four digits, so an identifier sorts the way it was produced for the trace
 * sizes fixtures use, and so the result clears the eight-character minimum an
 * opaque identifier has even for the shortest prefix.
 */
export function sequentialIds(prefix: string, start = 1): IdSequence {
  if (!PREFIX_PATTERN.test(prefix)) {
    throw new Error(
      `An identifier prefix must be lower snake case, received: ${prefix}`,
    );
  }
  if (!Number.isSafeInteger(start) || start < 1) {
    throw new Error(`An identifier sequence starts at 1 or more: ${start}`);
  }
  let counter = start;

  return {
    next(): string {
      const value = `${prefix}_${String(counter).padStart(4, "0")}`;
      counter += 1;
      return value;
    },
    reset(): void {
      counter = start;
    },
  };
}

/**
 * Renders a counter as `length` lowercase hex characters.
 *
 * The seed starts at one so that no generator here can emit an all-zero value.
 * An all-zero trace-id is invalid in W3C trace context, and an all-zero digest
 * reads like a field somebody forgot to fill in rather than a placeholder.
 */
function hexFiller(seed: number, length: number): string {
  if (!Number.isSafeInteger(seed) || seed < 1) {
    throw new Error(`A synthetic hex seed must be a positive integer: ${seed}`);
  }
  const block = seed.toString(16).padStart(8, "0");
  return block.repeat(Math.ceil(length / block.length)).slice(0, length);
}

/**
 * A digest-shaped value.
 *
 * It is filler, not a hash: nothing was digested, and a reader who tries to
 * verify it against content will find nothing to verify. Fixtures need a value
 * the contract accepts in a digest field, not evidence about bytes that never
 * existed. Anything claiming to be real provenance belongs to a real run.
 */
export function syntheticDigest(seed: number): string {
  return `sha256:${hexFiller(seed, 64)}`;
}

/** A commit-shaped value. Filler, for the same reason as {@link syntheticDigest}. */
export function syntheticCommit(seed: number): string {
  return hexFiller(seed, 40);
}

/** A W3C trace-id shaped value: 32 lowercase hex characters. */
export function syntheticTraceId(seed: number): string {
  return hexFiller(seed, 32);
}
