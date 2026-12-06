import type {
  McpCallToolRequest,
  McpInitializeRequest,
  McpInitializeResponse,
  McpListToolsRequest,
  McpListToolsResponse,
  McpServerCapabilities,
  McpServerInfo,
  McpToolDefinition,
  McpToolResult,
} from "./contracts.ts";
import { McpAdapterError } from "./errors.ts";
import { cloneAndFreeze, digestJson } from "./json.ts";
import type { McpTransport } from "./port.ts";

export interface RecordingMcpServerOptions {
  readonly serverInfo: McpServerInfo;
  readonly capabilities?: McpServerCapabilities;
  readonly tools: readonly McpToolDefinition[];
  readonly results?: Readonly<Record<string, McpToolResult>>;
  readonly pageSize?: number;
  readonly delaysMilliseconds?: Partial<{
    initialize: number;
    listTools: number;
    callTool: number;
  }>;
}

export interface RecordingMcpOperation {
  readonly operation: "initialize" | "list_tools" | "call_tool";
  readonly toolName?: string;
  readonly argumentsFingerprint?: string;
}

/**
 * Deterministic fake MCP server. It stores only bounded fixture data and
 * records digests, never arguments or tool-result bodies.
 */
export class RecordingMcpServer implements McpTransport {
  readonly #serverInfo: McpServerInfo;
  readonly #capabilities: McpServerCapabilities;
  readonly #tools: readonly McpToolDefinition[];
  readonly #results: Readonly<Record<string, McpToolResult>>;
  readonly #pageSize: number;
  readonly #delaysMilliseconds: {
    readonly initialize: number;
    readonly listTools: number;
    readonly callTool: number;
  };
  readonly #operations: RecordingMcpOperation[] = [];

  constructor(options: RecordingMcpServerOptions) {
    this.#serverInfo = cloneAndFreeze(options.serverInfo);
    this.#capabilities = cloneAndFreeze(
      options.capabilities ?? { tools: { listChanged: false } },
    );
    this.#tools = cloneAndFreeze(options.tools);
    this.#results = cloneAndFreeze(options.results ?? {});
    this.#pageSize = options.pageSize ?? (options.tools.length || 1);
    this.#delaysMilliseconds = {
      initialize: options.delaysMilliseconds?.initialize ?? 0,
      listTools: options.delaysMilliseconds?.listTools ?? 0,
      callTool: options.delaysMilliseconds?.callTool ?? 0,
    };
    if (!Number.isInteger(this.#pageSize) || this.#pageSize <= 0) {
      throw new McpAdapterError("INVALID_PROTOCOL_RESPONSE");
    }
  }

  async initialize(
    request: McpInitializeRequest,
  ): Promise<McpInitializeResponse> {
    this.#operations.push({ operation: "initialize" });
    await delay(this.#delaysMilliseconds.initialize, request.signal);
    return cloneAndFreeze({
      protocolVersion: request.protocolVersion,
      capabilities: this.#capabilities,
      serverInfo: this.#serverInfo,
    });
  }

  async listTools(request: McpListToolsRequest): Promise<McpListToolsResponse> {
    this.#operations.push({ operation: "list_tools" });
    await delay(this.#delaysMilliseconds.listTools, request.signal);
    const offset = cursorOffset(request.cursor);
    const tools = this.#tools.slice(offset, offset + this.#pageSize);
    const nextOffset = offset + tools.length;
    return cloneAndFreeze({
      tools,
      ...(nextOffset < this.#tools.length
        ? { nextCursor: `page-${nextOffset}` }
        : {}),
    });
  }

  async callTool(request: McpCallToolRequest): Promise<McpToolResult> {
    this.#operations.push({
      operation: "call_tool",
      toolName: request.name,
      argumentsFingerprint: digestJson(request.arguments),
    });
    await delay(this.#delaysMilliseconds.callTool, request.signal);
    const result = this.#results[request.name];
    if (result === undefined) {
      throw new McpAdapterError("TOOL_NOT_FOUND");
    }
    return cloneAndFreeze(result);
  }

  operations(): readonly RecordingMcpOperation[] {
    return Object.freeze(
      this.#operations.map((operation) => Object.freeze({ ...operation })),
    );
  }
}

function cursorOffset(cursor: string | undefined): number {
  if (cursor === undefined) return 0;
  const match = /^page-(\d+)$/.exec(cursor);
  if (match === null) throw new McpAdapterError("PAGINATION_INVALID");
  const offset = Number(match[1]);
  if (!Number.isSafeInteger(offset) || offset < 0) {
    throw new McpAdapterError("PAGINATION_INVALID");
  }
  return offset;
}

async function delay(
  milliseconds: number,
  signal: AbortSignal | undefined,
): Promise<void> {
  if (milliseconds <= 0) return;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, milliseconds);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new McpAdapterError("TRANSPORT_FAILURE"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
