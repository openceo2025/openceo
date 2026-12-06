/**
 * The browser's runtime-event transport.
 *
 * `apps/web` sees only the port; which implementation it is handed is decided
 * where the page is composed. Nothing in here decides what the office shows
 * (ADR 0039, ADR 0001).
 */
export { NdjsonEventStreamClient } from "./client.ts";
export type { NdjsonEventStreamClientOptions } from "./client.ts";
export { readFrame } from "./frames.ts";
export type { StreamFrame } from "./frames.ts";
export type {
  EventDelivery,
  EventStreamClient,
  StreamFailureCode,
  StreamStatus,
} from "./port.ts";
export { RecordingStreamTransport, frameLine } from "./recording.ts";
export type {
  RecordedConnection,
  RecordingStreamTransportOptions,
} from "./recording.ts";
export { FetchStreamTransport } from "./transport.ts";
export type {
  FetchStreamTransportOptions,
  StreamConnection,
  StreamOpenResult,
  StreamTarget,
  StreamTransport,
} from "./transport.ts";
