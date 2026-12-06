import { DomainError } from "../errors.ts";

/**
 * A refused state transition.
 *
 * It is a distinct class rather than a bare {@link DomainError} because callers
 * act on it differently from other rule violations: an HTTP boundary answers a
 * conflict, a workflow decides between retrying and escalating, and a
 * projection reports a lost update. Matching on `instanceof` keeps that decision
 * from depending on string comparison of an error code.
 *
 * The fields are the whole rejection: which machine refused, where it was, and
 * what was asked. No entity payload is carried, because this error is logged
 * and returned across boundaries where identifiers and business data must not
 * appear by default.
 */
export class StateTransitionError extends DomainError {
  readonly machine: string;
  readonly from: string;
  readonly transition: string;

  constructor(
    code: string,
    message: string,
    context: {
      readonly machine: string;
      readonly from: string;
      readonly transition: string;
    },
  ) {
    super(code, message, {
      details: {
        machine: context.machine,
        from: context.from,
        transition: context.transition,
      },
    });
    this.machine = context.machine;
    this.from = context.from;
    this.transition = context.transition;
  }
}

export function isStateTransitionError(
  value: unknown,
): value is StateTransitionError {
  return value instanceof StateTransitionError;
}
