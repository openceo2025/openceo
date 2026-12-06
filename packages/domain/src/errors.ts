/**
 * Stable, machine-readable error identity for domain rule violations.
 *
 * Codes are part of the public contract: they are compared by clients and
 * tests, so they must stay stable and must not embed values, identifiers, or
 * anything derived from untrusted input.
 */
const DOMAIN_ERROR_CODE_PATTERN = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/;

export interface DomainErrorOptions {
  /**
   * Short, non-secret facts that help a caller understand the rejection.
   * Values are strings so that a redacting log or telemetry adapter can treat
   * them uniformly. Never place credentials or full payloads here.
   */
  readonly details?: Readonly<Record<string, string>>;
  readonly cause?: unknown;
}

export class DomainError extends Error {
  readonly code: string;
  readonly details: Readonly<Record<string, string>>;

  constructor(code: string, message: string, options: DomainErrorOptions = {}) {
    if (!DOMAIN_ERROR_CODE_PATTERN.test(code)) {
      throw new TypeError(
        `A domain error code must be SCREAMING_SNAKE_CASE, received: ${code}`,
      );
    }
    super(message, { cause: options.cause });
    this.name = new.target.name;
    this.code = code;
    this.details = Object.freeze({ ...options.details });
  }
}

export function isDomainError(value: unknown): value is DomainError {
  return value instanceof DomainError;
}
