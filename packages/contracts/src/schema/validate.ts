import { Value } from "@sinclair/typebox/value";
import type { TSchema } from "@sinclair/typebox";

/**
 * Validation, exposed as a function rather than as a library.
 *
 * Packages outside this one need to check untrusted input against a published
 * schema, but they must not depend on the schema library to do it: the choice
 * of TypeBox is an implementation detail of `@openceo/contracts` (ADR 0007),
 * and a direct import from every consumer would turn it into a repository-wide
 * dependency that no boundary rule could remove.
 *
 * The result carries pointers, never values. A validator's own message quotes
 * the input it refused, and that input may be a prompt, a credential, or a
 * fragment of source (INV-016).
 */

export interface ValidationResult {
  readonly valid: boolean;
  /** JSON pointers into the checked document, at most a few. */
  readonly paths: readonly string[];
}

const MAXIMUM_REPORTED_PATHS = 5;

export function validateAgainst(
  schema: TSchema,
  value: unknown,
): ValidationResult {
  if (Value.Check(schema, value)) {
    return Object.freeze({ valid: true, paths: Object.freeze([]) });
  }
  const paths: string[] = [];
  for (const error of Value.Errors(schema, value)) {
    if (paths.length >= MAXIMUM_REPORTED_PATHS) {
      break;
    }
    paths.push(error.path === "" ? "/" : error.path);
  }
  return Object.freeze({ valid: false, paths: Object.freeze(paths) });
}
