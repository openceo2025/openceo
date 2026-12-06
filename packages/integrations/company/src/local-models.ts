import { LOCAL_MODEL_SERVERS, type AgencyKind } from "@openceo/domain";

import type { BridgeModel } from "./bridge.ts";

/**
 * A model server on this PC (ADR 0121): LM Studio or llama.cpp's llama-server.
 *
 * Both list what they can serve at `/v1/models` and answer Anthropic's
 * messages API, which is how Claude Code reaches them. Nothing here is a
 * secret; the servers listen on this machine only.
 */
export interface LocalModelsPort {
  /** Where the server for this agency answers, without a trailing slash. */
  serverOf(agency: AgencyKind): string;
  /** The models that server lists now. Throws when it does not answer. */
  list(agency: AgencyKind): Promise<BridgeModel[]>;
}

/** How long a server that does not answer is waited for. */
const LIST_TIMEOUT_MS = 4000;

/**
 * The default servers, each movable by an environment variable:
 * `OPENCEO_LMSTUDIO_URL` and `OPENCEO_LLAMACPP_URL`.
 */
export function localServersFromEnv(
  env: Readonly<Record<string, string | undefined>>,
): Partial<Record<AgencyKind, string>> {
  const pick = (name: string, fallback: string | undefined): string =>
    (env[name]?.trim() || fallback || "").replace(/\/+$/u, "");
  return {
    "local-lmstudio": pick(
      "OPENCEO_LMSTUDIO_URL",
      LOCAL_MODEL_SERVERS["local-lmstudio"],
    ),
    "local-llamacpp": pick(
      "OPENCEO_LLAMACPP_URL",
      LOCAL_MODEL_SERVERS["local-llamacpp"],
    ),
  };
}

export class HttpLocalModels implements LocalModelsPort {
  private readonly servers: Partial<Record<AgencyKind, string>>;
  private readonly fetcher: typeof fetch;

  constructor(
    servers: Partial<Record<AgencyKind, string>>,
    fetcher: typeof fetch = fetch,
  ) {
    this.servers = servers;
    this.fetcher = fetcher;
  }

  serverOf(agency: AgencyKind): string {
    return this.servers[agency] ?? "";
  }

  async list(agency: AgencyKind): Promise<BridgeModel[]> {
    const server = this.serverOf(agency);
    if (!server) throw new Error(`no local server for ${agency}`);
    const response = await this.fetcher(`${server}/v1/models`, {
      signal: AbortSignal.timeout(LIST_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`HTTP ${String(response.status)}`);
    return modelsFrom(await response.json(), agency);
  }
}

/** The OpenAI-shaped model list both servers return, as choices. */
export function modelsFrom(body: unknown, agency: AgencyKind): BridgeModel[] {
  const data = ((body ?? {}) as Record<string, unknown>)["data"];
  const seen = new Set<string>();
  const models: BridgeModel[] = [];
  for (const raw of Array.isArray(data) ? data : []) {
    const id = ((raw ?? {}) as Record<string, unknown>)["id"];
    if (typeof id !== "string" || !id.trim() || seen.has(id)) continue;
    // LM Studio lists its embedding models too; they cannot talk.
    if (/embed/iu.test(id)) continue;
    seen.add(id);
    models.push({ model: id, label: id, vendor: agency, efforts: [] });
  }
  return models;
}
