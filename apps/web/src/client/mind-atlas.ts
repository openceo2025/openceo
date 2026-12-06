import {
  FetchMindAtlasTransport,
  MindAtlasOverlayClient,
} from "@openceo/integration-mind-atlas";

import type { PublicEnvironment } from "./live-stream.ts";

/**
 * Whether the office overlays Mind Atlas, decided once, here.
 *
 * The overlay reads a Mind Atlas bridge on this machine through the
 * same-origin proxy and never writes to it (ADR 0044). It is chosen
 * explicitly, by `NEXT_PUBLIC_OPENCEO_SOURCE=mind-atlas`, because showing
 * somebody's real agent runs is not a default an office should fall into.
 */

export interface MindAtlasSettings {
  /** The same-origin path the proxy is mounted at. */
  readonly endpoint: string;
}

const DEFAULT_ENDPOINT = "/api/mind-atlas";

export function mindAtlasSettings(
  environment: PublicEnvironment,
): MindAtlasSettings | null {
  if (environment["NEXT_PUBLIC_OPENCEO_SOURCE"]?.trim() !== "mind-atlas") {
    return null;
  }
  const endpoint =
    environment["NEXT_PUBLIC_OPENCEO_MIND_ATLAS_ENDPOINT"]?.trim() ||
    DEFAULT_ENDPOINT;
  // Same-origin only. Mind Atlas answers other origins with a CORS policy
  // naming its own page, so an absolute URL could only ever fail — and a path
  // that looked like it might work would hide that the proxy is the only door.
  if (!endpoint.startsWith("/") || endpoint.startsWith("//")) return null;
  return { endpoint };
}

export function mindAtlasOverlay(
  settings: MindAtlasSettings,
): MindAtlasOverlayClient {
  return new MindAtlasOverlayClient({
    transport: new FetchMindAtlasTransport({ endpoint: settings.endpoint }),
  });
}
