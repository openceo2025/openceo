const REDACTED = "[redacted]";

/**
 * Holds a credential so that reading it is always deliberate.
 *
 * The value lives in a private field, which no reflection, spread, inspection,
 * or serialization can reach, and string and JSON conversion return
 * `[redacted]`. A secret therefore cannot land in a log line, an error message,
 * a test snapshot, or a telemetry payload by accident. `reveal()` is the only
 * way out and is easy to search for in review.
 */
export class Secret {
  readonly name: string;
  readonly #value: string;

  constructor(name: string, value: string) {
    this.name = name;
    this.#value = value;
  }

  reveal(): string {
    return this.#value;
  }

  toString(): string {
    return REDACTED;
  }

  toJSON(): string {
    return REDACTED;
  }
}

export function isSecret(value: unknown): value is Secret {
  return value instanceof Secret;
}
