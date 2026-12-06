import type {
  RuntimeEvent,
  RuntimeEventDiagnostic,
  RuntimeEventEnvelope,
} from "@openceo/contracts";

/**
 * The subscription port, restated on this side of the boundary.
 *
 * `apps/web/src/client/ports.ts` declares the same shapes, and so does
 * `@openceo/integration-stream`. They are restated rather than imported because
 * the web layer may not be imported from here, and one adapter package should
 * not depend on another. `apps/web/src/client/conformance.test.ts` is what
 * notices if they drift.
 */

export type EventDelivery =
  | { readonly kind: "event"; readonly event: RuntimeEvent }
  | {
      readonly kind: "gap";
      readonly cursor: number;
      readonly expectedSequence: number;
    }
  | {
      readonly kind: "unknown_type";
      readonly envelope: RuntimeEventEnvelope;
      readonly diagnostic: RuntimeEventDiagnostic;
    }
  | {
      readonly kind: "undecodable";
      readonly diagnostic: RuntimeEventDiagnostic;
    };

/** What the overlay is doing, which is never an event. */
export type OverlayStatus =
  | { readonly kind: "connecting"; readonly attempt: number }
  | { readonly kind: "connected" }
  | {
      readonly kind: "reconnecting";
      readonly attempt: number;
      readonly reason: string;
    }
  | { readonly kind: "offline"; readonly reason: string };

/**
 * Somebody working in Mind Atlas, as the office needs to seat them.
 *
 * Facts from a run's manifest, not from its events: which provider, which way
 * it is paid for, which model, and how hard the latest run was set to try.
 * Mapping a model to a catalogue entry is the office's business, because the
 * catalogue is the office's data (ADR 0044).
 */
export interface ObservedEmployment {
  readonly employmentId: string;
  readonly provider: string;
  /** `subscription`, `api`, or empty when Mind Atlas does not record it. */
  readonly authMode: string;
  readonly model: string;
  readonly effort: string;
}
