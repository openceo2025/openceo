import type { ProviderMetric } from "./usage.ts";
import { codexModels } from "./codex-models.ts";

/**
 * The Mind Atlas bridge, as the company uses it.
 *
 * The bridge already runs Claude Code and Codex on this machine and records
 * every run. The company asks it to start a run, follows the run's events,
 * refuses any permission request a conversation raises, and reads the result
 * back. It never reaches into Mind Atlas's files or configuration.
 *
 * Requests go from OpenCEO's server, not from the browser. A request without
 * an Origin header is how the bridge recognises a client on this machine; the
 * bridge itself stays bound to loopback.
 */

export interface BridgeCapability {
  readonly provider: string;
  readonly route: string;
  readonly available: boolean;
  readonly reason: string;
  /** The installed tool's version, as it reported it (`claude --version`). */
  readonly version?: string;
  /** What the bridge said the tool supports, by name (ADR 0163). */
  readonly supports?: readonly string[];
  /** The tools the tool listed, built-in and MCP (ADR 0163). */
  readonly tools?: readonly string[];
  /** The permission modes it listed, by id (ADR 0163). */
  readonly permissionModes?: readonly string[];
}

/**
 * What a provider listed of itself, for the start's check (ADR 0163): the
 * features it said it supports, its tools, and its permission modes. Lists
 * that are missing or of another shape are left out.
 */
function capabilityLists(one: Record<string, unknown>): {
  supports?: string[];
  tools?: string[];
  permissionModes?: string[];
} {
  const out: {
    supports?: string[];
    tools?: string[];
    permissionModes?: string[];
  } = {};
  const supports = one["supports"];
  if (
    typeof supports === "object" &&
    supports !== null &&
    !Array.isArray(supports)
  ) {
    out.supports = Object.entries(supports)
      .filter(([, on]) => on === true)
      .map(([name]) => name);
  }
  const tools = one["tools"];
  if (Array.isArray(tools)) {
    out.tools = tools.filter(
      (name): name is string => typeof name === "string",
    );
  }
  const modes = one["permissionModes"];
  if (Array.isArray(modes)) {
    out.permissionModes = modes
      .map((mode) =>
        typeof mode === "string"
          ? mode
          : typeof mode === "object" && mode !== null
            ? String((mode as Record<string, unknown>)["id"] ?? "")
            : "",
      )
      .filter((id) => id !== "");
  }
  return out;
}

export interface RunSession {
  readonly provider: string;
  readonly threadId: string;
  readonly sessionId: string;
}

export interface StartRunRequest {
  readonly provider: "claude" | "codex";
  readonly workspace: string;
  readonly prompt: string;
  readonly title: string;
  /** The employee's name, which Mind Atlas puts on the cards they write. */
  readonly agentLabel: string;
  readonly model: string;
  readonly effort: string;
  readonly sandboxMode: string;
  readonly approvalPolicy: string;
  readonly sessionMode: "new" | "resume";
  readonly session: RunSession | null;
  readonly claudeSettings: Readonly<Record<string, string>>;
  readonly clientRunId: string;
  /**
   * More stdio MCP servers for this run, such as OpenCEO's colleague tools.
   * Mind Atlas takes them only from a caller without an Origin.
   */
  readonly extraMcpServers?: readonly ExtraMcpServer[];
  /** More instructions: the employee's brief, for a run outside their room. */
  readonly instructions?: string;
}

export interface ExtraMcpServer {
  readonly name: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string>>;
  readonly toolTimeoutSec: number;
}

export interface RunEvent {
  readonly sequence: number;
  readonly kind: string;
  readonly [key: string]: unknown;
}

export interface RunDescription {
  readonly runId: string;
  readonly status: string;
  readonly route: string;
  readonly text: string;
  readonly error: string;
  readonly session: RunSession | null;
}

/** What the company needs from the bridge. A fake implements it in tests. */
export interface BridgePort {
  /**
   * `recorded` when every answer is played back from a recording (CO-003).
   * The office says so on screen. Absent means a live bridge.
   */
  readonly mode?: "live" | "recorded";
  capabilities(): Promise<readonly BridgeCapability[]>;
  startRun(request: StartRunRequest): Promise<{ runId: string }>;
  /**
   * Calls `onEvent` for every event after `since` until the stream ends, then
   * resolves. The stream can end before the run does (see the service), so a
   * caller that needs the end asks again from the last sequence it saw.
   */
  follow(
    runId: string,
    onEvent: (event: RunEvent) => Promise<void> | void,
    since?: number,
  ): Promise<void>;
  describe(runId: string): Promise<RunDescription | null>;
  resolveApproval(
    runId: string,
    requestId: string,
    decision: string,
  ): Promise<void>;
  answerQuestion(runId: string, requestId: string): Promise<void>;
  interrupt(runId: string): Promise<void>;
  /**
   * Claude Code Pro's sign-in on this PC, through Mind Atlas's login relay.
   * Absent on a bridge that cannot tell, which then never reports anybody
   * fallen for want of an answer.
   */
  claudeSignedIn?(): Promise<ClaudeSignIn>;
  /** Plan windows and balances, from Mind Atlas's /api/provider-usage. */
  providerUsage?(): Promise<ProviderMetric[]>;
  /**
   * Which notebook the open Mind Atlas holds and how big it is (no text),
   * from /api/atlas-link/status (ADR 0078).
   */
  atlasStatus?(): Promise<AtlasStatus>;
  /** The Mind Atlas spaces this PC keeps (ADR 0089). */
  listSpaces?(): Promise<AtlasSpace[]>;
  /** Makes a space; Mind Atlas keeps it beside the others (ADR 0089). */
  createSpace?(title: string, kind: AtlasSpaceKind): Promise<AtlasSpace>;
  /**
   * The models each tool may run on, as Mind Atlas found them
   * (/api/codex/options): Codex's own list, Claude's plan and API lists.
   */
  modelOptions?(): Promise<BridgeModelOptions>;
  startClaudeLogin?(): Promise<ClaudeLogin>;
  sendClaudeLoginCode?(loginId: string, code: string): Promise<ClaudeLogin>;
}

/** One model a tool may run on, as the bridge lists it. */
export interface BridgeModel {
  /** "" is the account's or tool's own default. */
  readonly model: string;
  readonly label: string;
  readonly vendor: string;
  readonly efforts: readonly string[];
}

/** The models Mind Atlas found, by route. */
export interface BridgeModelOptions {
  readonly codex: readonly BridgeModel[];
  readonly codexDefault: string;
  readonly claudePlan: readonly BridgeModel[];
  readonly claudeApi: readonly BridgeModel[];
}

/** The open Mind Atlas notebook, as OpenCEO watches it. */
export type AtlasSpaceKind = "owner" | "project" | "employee" | "other";

/** One Mind Atlas space: a notebook of its own, kept on this PC (ADR 0089). */
export interface AtlasSpace {
  readonly id: string;
  readonly title: string;
  readonly kind: string;
}

export interface AtlasStatus {
  readonly browserOnline: boolean;
  /**
   * The notebook open in the browser is one of the spaces (ADR 0089), so
   * another notebook there is the owner opening another space.
   */
  readonly openIsSpace?: boolean;
  /**
   * Mind Atlas writes employees' notes itself while no browser has the
   * notebook (10/21): the tab need not stay open.
   */
  readonly writesWithoutBrowser?: boolean;
  /** A browser with an older notebook is open; writes wait (ADR 0088). */
  readonly conflict?: { readonly at: string; readonly latestAt: string };
  readonly copy: {
    readonly rootId: string;
    readonly title: string;
    readonly nodeCount: number;
    readonly updatedAt: string;
  } | null;
}

/** Whether Claude Code Pro is signed in, and when its login last changed. */
export interface ClaudeSignIn {
  readonly signedIn: boolean;
  /** ISO time the stored login was last written; empty when unknown. */
  readonly since: string;
}

/** One Claude Code Pro sign-in, as Mind Atlas's relay reports it. */
export interface ClaudeLogin {
  readonly id: string;
  readonly status: "waiting" | "done" | "failed";
  readonly url: string;
  readonly detail: string;
}

export class BridgeUnreachable extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = "BridgeUnreachable";
  }
}

/** Refuses an origin that is not on this machine, before anything is sent. */
export function loopbackOrigin(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("The Mind Atlas bridge address is not a URL.");
  }
  const loopback =
    url.hostname === "127.0.0.1" ||
    url.hostname === "localhost" ||
    url.hostname === "[::1]";
  if (!loopback || (url.protocol !== "http:" && url.protocol !== "https:")) {
    throw new Error(
      "The Mind Atlas bridge must be on this machine (127.0.0.1, localhost or [::1]).",
    );
  }
  return `${url.protocol}//${url.host}`;
}

const RUN_ID = /^[A-Za-z0-9-]{6,80}$/u;

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function claudeLogin(raw: unknown): ClaudeLogin {
  const one = (raw ?? {}) as Record<string, unknown>;
  const status = one["status"];
  const url = String(one["url"] ?? "");
  return {
    id: String(one["id"] ?? ""),
    status: status === "done" || status === "failed" ? status : "waiting",
    // Only Claude's own sign-in page is handed on.
    url: /^https:\/\/(?:[a-z0-9-]+\.)*claude\.(?:com|ai)\//u.test(url)
      ? url
      : "",
    detail: String(one["detail"] ?? "").slice(0, 300),
  };
}

function runPath(runId: string, suffix = ""): string {
  if (!RUN_ID.test(runId)) throw new Error("Not a Mind Atlas run id.");
  return `/api/agent-runs/${runId}${suffix}`;
}

export class HttpBridge implements BridgePort {
  private readonly origin: string;
  private readonly readCodexModels: typeof codexModels;

  constructor(origin: string, readCodexModels = codexModels) {
    this.origin = loopbackOrigin(origin);
    this.readCodexModels = readCodexModels;
  }

  private async request(
    path: string,
    init: { method?: string; body?: unknown } = {},
  ): Promise<unknown> {
    let response: Response;
    try {
      response = await fetch(`${this.origin}${path}`, {
        method: init.method ?? "GET",
        headers:
          init.body === undefined
            ? { accept: "application/json" }
            : {
                accept: "application/json",
                "content-type": "application/json",
              },
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
        cache: "no-store",
        signal: AbortSignal.timeout(30_000),
      });
    } catch (error) {
      throw new BridgeUnreachable(
        `Mind Atlas のブリッジに届きません（${String((error as Error)?.message ?? error).slice(0, 120)}）`,
      );
    }
    const text = await response.text();
    const body = parsed(text);
    if (!response.ok) {
      const detail =
        body && typeof body === "object" && "error" in body
          ? String((body as { error: unknown }).error)
          : `HTTP ${response.status}`;
      throw new Error(`Mind Atlas が断りました: ${detail.slice(0, 300)}`);
    }
    return body;
  }

  async modelOptions(): Promise<BridgeModelOptions> {
    const body = ((await this.request("/api/codex/options")) ?? {}) as Record<
      string,
      unknown
    >;
    const list = (value: unknown, vendor: string): BridgeModel[] =>
      (Array.isArray(value) ? value : [])
        .map((raw) => (raw ?? {}) as Record<string, unknown>)
        .filter((one) => typeof one["model"] === "string")
        .map((one) => ({
          model: String(one["model"]),
          label: String(one["displayName"] ?? one["model"]),
          vendor: typeof one["vendor"] === "string" ? one["vendor"] : vendor,
          efforts: Array.isArray(one["supportedReasoningEfforts"])
            ? one["supportedReasoningEfforts"].map(String)
            : [],
        }));
    const options = (value: unknown) =>
      ((value ?? {}) as Record<string, unknown>)["options"];
    const local = await this.readCodexModels();
    // This is model/list from the same app-server used by startRun. The old
    // debug-models endpoint can keep a stale catalog and includes hidden IDs.
    const runtime = await this.request("/api/agent-capabilities").catch(
      () => null,
    );
    const providers =
      runtime &&
      typeof runtime === "object" &&
      "providers" in runtime &&
      Array.isArray(runtime.providers)
        ? runtime.providers
        : [];
    const codex = providers.find(
      (one) => one?.provider === "codex" && one.available === true,
    );
    const models: BridgeModel[] | null =
      codex && Array.isArray(codex.models)
        ? codex.models
            .filter(
              (one: Record<string, unknown>) =>
                one &&
                typeof one["model"] === "string" &&
                one["hidden"] !== true,
            )
            .map((one: Record<string, unknown>) => ({
              model: String(one["model"]),
              label: String(one["displayName"] ?? one["model"]),
              vendor: "openai",
              efforts: Array.isArray(one["supportedEfforts"])
                ? one["supportedEfforts"].map(String)
                : [],
            }))
        : null;
    // The cache is only a public-visibility filter. Never offer a cache-only
    // model which the executing CLI has not reported.
    const publicIds = local ? new Set(local.map((one) => one.model)) : null;
    const offered = (models ?? list(body["models"], "openai")).filter((one) =>
      publicIds ? publicIds.has(one.model) : models !== null,
    );
    const runtimeDefault = Array.isArray(codex?.models)
      ? codex.models.find(
          (one: Record<string, unknown>) => one && one["isDefault"] === true,
        )?.model
      : undefined;
    const defaultModel = String(runtimeDefault ?? body["defaultModel"] ?? "");
    return {
      codex: offered,
      codexDefault: offered.some((one) => one.model === defaultModel)
        ? defaultModel
        : "",
      claudePlan: list(options(body["claudeSubscriptionModels"]), "anthropic"),
      claudeApi: list(options(body["claudeApiModels"]), "anthropic"),
    };
  }

  async atlasStatus(): Promise<AtlasStatus> {
    const body = (await this.request("/api/atlas-link/status")) as {
      browserOnline?: unknown;
      copy?: Record<string, unknown> | null;
    } | null;
    const copy = body?.copy;
    const conflict = (body as { conflict?: Record<string, unknown> } | null)
      ?.conflict;
    return {
      browserOnline: body?.browserOnline === true,
      ...((body as { openIsSpace?: unknown } | null)?.openIsSpace === true
        ? { openIsSpace: true }
        : {}),
      ...((body as { writesWithoutBrowser?: unknown } | null)
        ?.writesWithoutBrowser === true
        ? { writesWithoutBrowser: true }
        : {}),
      ...(conflict && typeof conflict === "object"
        ? {
            conflict: {
              at: String(conflict["at"] ?? ""),
              latestAt: String(conflict["latestAt"] ?? ""),
            },
          }
        : {}),
      copy:
        copy && typeof copy === "object"
          ? {
              rootId: String(copy["rootId"] ?? ""),
              title: String(copy["title"] ?? ""),
              nodeCount: Number(copy["nodeCount"] ?? 0) || 0,
              updatedAt: String(copy["updatedAt"] ?? ""),
            }
          : null,
    };
  }

  async listSpaces(): Promise<AtlasSpace[]> {
    const body = (await this.request("/api/atlas-link/spaces")) as {
      spaces?: unknown;
    } | null;
    return (Array.isArray(body?.spaces) ? body.spaces : [])
      .map((raw) => (raw ?? {}) as Record<string, unknown>)
      .filter((one) => typeof one["id"] === "string")
      .map((one) => ({
        id: String(one["id"]),
        title: String(one["title"] ?? ""),
        kind: String(one["kind"] ?? "other"),
      }));
  }

  async createSpace(title: string, kind: AtlasSpaceKind): Promise<AtlasSpace> {
    const body = ((await this.request("/api/atlas-link/spaces", {
      method: "POST",
      body: { title, kind },
    })) ?? {}) as Record<string, unknown>;
    if (typeof body["id"] !== "string") {
      throw new Error("Mind Atlas がスペースを作れませんでした。");
    }
    return {
      id: body["id"],
      title: String(body["title"] ?? title),
      kind: String(body["kind"] ?? kind),
    };
  }

  async providerUsage(): Promise<ProviderMetric[]> {
    const body = (await this.request("/api/provider-usage")) as {
      metrics?: unknown;
    } | null;
    const metrics = Array.isArray(body?.metrics) ? body.metrics : [];
    return metrics.map((raw): ProviderMetric => {
      const one = (raw ?? {}) as Record<string, unknown>;
      const value = finite(one["value"]);
      const barPercent = finite(one["barPercent"]);
      return {
        id: String(one["id"] ?? ""),
        available: one["available"] === true,
        ...(value === null ? {} : { value }),
        ...(barPercent === null ? {} : { barPercent }),
        unit: String(one["unit"] ?? ""),
        resetAt: String(one["resetAt"] ?? ""),
        ...(typeof one["status"] === "string" ? { status: one["status"] } : {}),
        ...(typeof one["source"] === "string" ? { source: one["source"] } : {}),
      };
    });
  }

  async claudeSignedIn(): Promise<ClaudeSignIn> {
    const body = (await this.request("/api/claude-auth/status")) as {
      loggedIn?: unknown;
      credentialsUpdatedAt?: unknown;
    } | null;
    const since = String(body?.credentialsUpdatedAt ?? "");
    return {
      signedIn: body?.loggedIn === true,
      since: Number.isNaN(Date.parse(since))
        ? ""
        : new Date(since).toISOString(),
    };
  }

  async startClaudeLogin(): Promise<ClaudeLogin> {
    return claudeLogin(
      await this.request("/api/claude-auth/login", {
        method: "POST",
        body: {},
      }),
    );
  }

  async sendClaudeLoginCode(
    loginId: string,
    code: string,
  ): Promise<ClaudeLogin> {
    if (!/^[0-9a-f-]{36}$/u.test(loginId)) throw new Error("Not a login id.");
    return claudeLogin(
      await this.request(`/api/claude-auth/login/${loginId}/code`, {
        method: "POST",
        body: { code },
      }),
    );
  }

  async capabilities(): Promise<readonly BridgeCapability[]> {
    const body = (await this.request("/api/agent-capabilities")) as {
      providers?: unknown;
    } | null;
    const providers = Array.isArray(body?.providers) ? body.providers : [];
    return providers.map((raw) => {
      const one = (raw ?? {}) as Record<string, unknown>;
      const reasons = (one["unavailableReasons"] ?? {}) as Record<
        string,
        unknown
      >;
      return {
        provider: String(one["provider"] ?? ""),
        route: String(one["route"] ?? ""),
        available: one["available"] === true,
        reason: String(reasons["streaming"] ?? ""),
        ...(typeof one["runtimeVersion"] === "string" && one["runtimeVersion"]
          ? { version: one["runtimeVersion"] }
          : {}),
        ...capabilityLists(one),
      };
    });
  }

  async startRun(request: StartRunRequest): Promise<{ runId: string }> {
    const body = (await this.request("/api/agent-runs", {
      method: "POST",
      body: {
        ...request,
        // The adapter reads the nested mode. The run manifest records the
        // top-level mode, so send the same value in both places.
        ...(request.provider === "claude"
          ? { permissionMode: request.claudeSettings["permissionMode"] }
          : {}),
        // An employee's Codex thread is not the owner's own conversation: the
        // bridge archives it when each run ends, so the owner's Codex app
        // neither lists it nor counts it unread (ADR 0146).
        ...(request.provider === "codex" ? { archiveCodexThread: true } : {}),
      },
    })) as { manifest?: { runId?: unknown } } | null;
    const runId = String(body?.manifest?.runId ?? "");
    if (!RUN_ID.test(runId))
      throw new Error("Mind Atlas did not return a run id.");
    return { runId };
  }

  async follow(
    runId: string,
    onEvent: (event: RunEvent) => Promise<void> | void,
    since = 0,
  ): Promise<void> {
    const after =
      Number.isInteger(since) && since > 0 ? `?since=${String(since)}` : "";
    let response: Response;
    try {
      response = await fetch(
        `${this.origin}${runPath(runId, "/events")}${after}`,
        {
          headers: { accept: "text/event-stream" },
          cache: "no-store",
        },
      );
    } catch (error) {
      throw new BridgeUnreachable(String((error as Error)?.message ?? error));
    }
    if (!response.ok || !response.body) {
      throw new Error(
        `Mind Atlas の配信を開けません（HTTP ${response.status}）`,
      );
    }
    await readEvents(response.body, async (name, data) => {
      if (name === "end") return "stop";
      if (name !== "run") return "continue";
      const event = parseEvent(data);
      if (event) await onEvent(event);
      return "continue";
    });
  }

  async describe(runId: string): Promise<RunDescription | null> {
    const body = (await this.request(runPath(runId))) as {
      manifest?: Record<string, unknown>;
      final?: Record<string, unknown> | null;
    } | null;
    if (!body?.manifest) return null;
    const manifest = body.manifest;
    const final = body.final ?? {};
    const session = (final["session"] ?? manifest["session"] ?? null) as Record<
      string,
      unknown
    > | null;
    return {
      runId,
      status: String(final["status"] ?? manifest["status"] ?? ""),
      route: String(manifest["route"] ?? ""),
      text: String(final["text"] ?? ""),
      error: String(final["error"] ?? ""),
      session: session
        ? {
            provider: String(session["provider"] ?? manifest["provider"] ?? ""),
            threadId: String(session["threadId"] ?? ""),
            sessionId: String(session["sessionId"] ?? ""),
          }
        : null,
    };
  }

  async resolveApproval(
    runId: string,
    requestId: string,
    decision: string,
  ): Promise<void> {
    await this.request(
      runPath(runId, `/approvals/${encodeURIComponent(requestId)}`),
      {
        method: "POST",
        body: { decision },
      },
    );
  }

  async answerQuestion(runId: string, requestId: string): Promise<void> {
    await this.request(
      runPath(runId, `/user-input/${encodeURIComponent(requestId)}`),
      {
        method: "POST",
        body: { answers: {} },
      },
    );
  }

  async interrupt(runId: string): Promise<void> {
    await this.request(runPath(runId, "/interrupt"), {
      method: "POST",
      body: {},
    });
  }
}

/** JSON, or null when the text is empty or not JSON. */
function parsed(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

export function parseEvent(data: string): RunEvent | null {
  try {
    const value = JSON.parse(data) as Record<string, unknown>;
    if (typeof value["kind"] !== "string") return null;
    return {
      ...value,
      kind: value["kind"],
      sequence: Number(value["sequence"] ?? 0),
    };
  } catch {
    return null;
  }
}

/**
 * Reads a server-sent event stream, one event at a time.
 *
 * Only `event:` and `data:` are read. The handler returns "stop" to close the
 * stream early, which is how the end of a run is honoured without waiting for
 * the server to hang up.
 */
export async function readEvents(
  body: ReadableStream<Uint8Array>,
  handle: (name: string, data: string) => Promise<"stop" | "continue">,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let name = "message";
  let data: string[] = [];
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        const line = buffer.slice(0, newline).replace(/\r$/u, "");
        buffer = buffer.slice(newline + 1);
        if (line === "") {
          if (data.length > 0) {
            if ((await handle(name, data.join("\n"))) === "stop") return;
          }
          name = "message";
          data = [];
        } else if (line.startsWith("event:")) {
          name = line.slice(6).trim();
        } else if (line.startsWith("data:")) {
          data.push(line.slice(5).replace(/^ /u, ""));
        }
        newline = buffer.indexOf("\n");
      }
    }
  } finally {
    // Not awaited: a body the runtime has split in two (Next.js does, to log
    // and cache fetches) settles its cancel only when both halves are done,
    // and the run has already ended by the time this is reached.
    void reader.cancel().catch(() => undefined);
  }
}
