import { DomainError } from "./errors.ts";

/**
 * Fails closed when a discriminated union gains a variant that a switch does
 * not handle. The compiler rejects the call at build time; this throws if a
 * value reaches the branch at runtime anyway, which happens when unvalidated
 * external data crosses a boundary.
 */
export function assertNever(
  value: never,
  message = "Unhandled variant",
): never {
  throw new DomainError("UNHANDLED_VARIANT", message, {
    details: { variant: String(value) },
  });
}
