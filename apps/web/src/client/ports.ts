import type {
  CommandResultEnvelope,
  RuntimeEvent,
  RuntimeEventDiagnostic,
  RuntimeEventEnvelope,
} from "@openceo/contracts";

/**
 * The two boundaries the browser talks through.
 *
 * Both are ports, and in this milestone both are only ever bound to a local
 * fake. That is the point rather than a shortcut: the shell has to be provable
 * without a server, and a component that reaches for the network itself cannot
 * be. `check:external-io` enforces it — the web layer is not network capable,
 * so a `fetch` anywhere under `apps/web` fails the gate. The HTTP and WebSocket
 * adapters arrive with `E2E-002` and `RT-001`, behind these same interfaces.
 */

/** Sends a command and returns what the Control Plane decided. */
export interface CommandClient {
  submit(
    command: Readonly<Record<string, unknown>>,
  ): Promise<CommandResultEnvelope>;
}

/**
 * What a subscriber receives for each delivered value.
 *
 * Unreadable values are delivered too, as diagnostics. A stream is
 * at-least-once and its producer may be ahead of this build, so dropping what
 * cannot be decoded would leave the office silently missing activity rather
 * than visibly unable to read it (INV-004).
 */
export type EventDelivery =
  | { readonly kind: "event"; readonly event: RuntimeEvent }
  | {
      readonly kind: "gap";
      readonly cursor: number;
      readonly expectedSequence: number;
    }
  /**
   * A well-formed envelope this build has no payload schema for. The envelope
   * survives, so the office can show that the run is doing *something* it does
   * not recognise, which is different from showing nothing.
   */
  | {
      readonly kind: "unknown_type";
      readonly envelope: RuntimeEventEnvelope;
      readonly diagnostic: RuntimeEventDiagnostic;
    }
  | {
      readonly kind: "undecodable";
      readonly diagnostic: RuntimeEventDiagnostic;
    };

export interface EventStreamClient {
  /** Returns an unsubscribe function. */
  subscribe(listener: (delivery: EventDelivery) => void): () => void;
  /**
   * The highest contiguous sequence the client has delivered, per aggregate.
   * A reconnect resumes from here rather than replaying from the beginning.
   */
  cursor(aggregateId: string): number;
}
