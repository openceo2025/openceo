/**
 * Identity that the Control Plane owns.
 *
 * A client never supplies a run identifier, an event identifier, or an incident
 * identifier: accepting one would let a caller collide with, or overwrite, work
 * it does not own. The factory is a port for the same reason the clock is —
 * a service that generates random identifiers inline cannot be replayed.
 */

/** The kinds of identity this layer mints. Each maps to one prefix. */
export const IDENTIFIER_KINDS = [
  "run",
  "event",
  "approval",
  "artifact",
  "incident",
  /** A posted journal transaction. Minted here, never supplied by a caller. */
  "ledger_transaction",
] as const;

export type IdentifierKind = (typeof IDENTIFIER_KINDS)[number];

export interface IdentifierFactory {
  /** A fresh identifier of the given kind, valid as a wire opaque identifier. */
  next(kind: IdentifierKind): string;
}
