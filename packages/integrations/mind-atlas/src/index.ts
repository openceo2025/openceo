/**
 * Mind Atlas, overlaid read-only onto the OpenCEO office (ADR 0044).
 *
 * The transport can only read. Nothing exported here can start, stop,
 * approve, answer, or acknowledge a Mind Atlas run.
 */
export { MindAtlasOverlayClient } from "./client.ts";
export type { MindAtlasOverlayOptions } from "./client.ts";
export {
  HANDED_OFF_STATUSES,
  RunTranslation,
  TERMINAL_STATUSES,
  employmentOf,
  readManifest,
} from "./mapping.ts";
export type { RunManifest, WireEnvelope } from "./mapping.ts";
export type {
  EventDelivery,
  ObservedEmployment,
  OverlayStatus,
} from "./port.ts";
export { RecordingMindAtlasTransport } from "./recording.ts";
export type {
  RecordedRun,
  RecordingMindAtlasTransportOptions,
} from "./recording.ts";
export { SseReader } from "./sse.ts";
export type { SseFrame } from "./sse.ts";
export { FetchMindAtlasTransport, isMindAtlasRunId } from "./transport.ts";
export type {
  EventsConnection,
  FetchMindAtlasTransportOptions,
  ListResult,
  MindAtlasFailureCode,
  MindAtlasTransport,
  OpenResult,
} from "./transport.ts";
