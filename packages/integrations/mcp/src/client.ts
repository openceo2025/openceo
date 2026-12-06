import {
  McpInitializeResponseSchema,
  McpListToolsResponseSchema,
  McpToolResultSchema,
  DEFAULT_MCP_LIMITS,
} from "./contracts.ts";
import type {
  McpApproval,
  McpAuditEntry,
  McpCallToolRequest,
  McpCapabilitySnapshot,
  McpInitializeRequest,
  McpLimits,
  McpServerIdentity,
  McpToolDefinition,
  McpToolResult,
  McpTrustPolicy,
} from "./contracts.ts";
import { McpAdapterError, mcpErrorCode } from "./errors.ts";
import {
  assertBoundedJson,
  cloneAndFreeze,
  digestJson,
  isRecord,
  jsonByteLength,
  withTimeout,
} from "./json.ts";
import type { McpTransport } from "./port.ts";
import { assertSupportedSchema, matchesSchema } from "./schema-validation.ts";
import { validateAgainst } from "@openceo/contracts";
import type { TSchema } from "@sinclair/typebox";

export const MCP_PROTOCOL_VERSION = "2025-11-25";

export function mcpServerFingerprint(name: string, version: string): string {
  return serverIdentity(name, version).fingerprint;
}

export interface McpClientOptions {
  readonly transport: McpTransport;
  readonly trust: McpTrustPolicy;
  readonly limits?: Partial<McpLimits>;
  readonly clientInfo?: {
    readonly name: string;
    readonly version: string;
  };
  readonly nowMilliseconds?: () => number;
  readonly nowUtc?: () => string;
}

/**
 * A single-run, read-only discovery client. It deliberately has no refresh
 * method: a capability snapshot is captured once, and the run cannot gain a
 * tool because a server later changes its list or because model prose names it.
 */
export class McpCapabilityClient {
  readonly #transport: McpTransport;
  readonly #trust: McpTrustPolicy;
  readonly #limits: McpLimits;
  readonly #clientInfo: { readonly name: string; readonly version: string };
  readonly #nowMilliseconds: () => number;
  readonly #nowUtc: () => string;
  readonly #auditEntries: McpAuditEntry[] = [];
  readonly #consumedApprovalIds = new Set<string>();
  #discoveryStarted = false;
  #snapshot: McpCapabilitySnapshot | undefined;

  constructor(options: McpClientOptions) {
    this.#transport = options.transport;
    this.#trust = options.trust;
    this.#limits = mergeLimits(options.limits);
    this.#clientInfo = options.clientInfo ?? {
      name: "openceo-mcp-client",
      version: "0.0.0",
    };
    this.#nowMilliseconds = options.nowMilliseconds ?? Date.now;
    this.#nowUtc = options.nowUtc ?? (() => new Date().toISOString());
    validateTrustPolicy(this.#trust);
  }

  async discover(): Promise<McpCapabilitySnapshot> {
    if (this.#discoveryStarted) {
      throw new McpAdapterError("SNAPSHOT_ALREADY_CAPTURED");
    }
    this.#discoveryStarted = true;
    const started = this.#nowMilliseconds();
    try {
      const initializeRequest: McpInitializeRequest = {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: this.#clientInfo,
      };
      const initialized = await withTimeout(
        (signal) =>
          this.#transport.initialize({ ...initializeRequest, signal }),
        this.#limits.discoveryTimeoutMilliseconds,
        "TRANSPORT_FAILURE",
      );
      if (jsonByteLength(initialized) > this.#limits.maximumResponseBytes) {
        throw new McpAdapterError("INVALID_PROTOCOL_RESPONSE");
      }
      assertWireSchema(McpInitializeResponseSchema, initialized);
      if (initialized.protocolVersion !== MCP_PROTOCOL_VERSION) {
        throw new McpAdapterError("UNSUPPORTED_PROTOCOL_VERSION");
      }
      if (initialized.capabilities.tools === undefined) {
        throw new McpAdapterError("CAPABILITY_MISSING");
      }
      const server = serverIdentity(
        initialized.serverInfo.name,
        initialized.serverInfo.version,
      );
      if (server.fingerprint !== this.#trust.trustedServerFingerprint) {
        throw new McpAdapterError("SERVER_NOT_TRUSTED");
      }
      const discoveredTools = await this.#discoverTools();
      const advertisedToolNames = discoveredTools.map((tool) => tool.name);
      const byName = new Map(
        discoveredTools.map((tool) => [tool.name, tool] as const),
      );
      for (const toolName of Object.keys(this.#trust.allowedTools)) {
        if (!byName.has(toolName)) {
          throw new McpAdapterError("CAPABILITY_MISSING");
        }
      }
      const tools = Object.keys(this.#trust.allowedTools).map((toolName) => {
        const tool = byName.get(toolName);
        if (tool === undefined) {
          throw new McpAdapterError("CAPABILITY_MISSING");
        }
        return tool;
      });
      const snapshotWithoutFingerprint = {
        schemaVersion: 1 as const,
        protocolVersion: initialized.protocolVersion,
        server,
        capabilities: cloneAndFreeze(initialized.capabilities),
        advertisedToolNames: Object.freeze([...advertisedToolNames]),
        tools: cloneAndFreeze(tools),
      };
      const snapshot = cloneAndFreeze({
        ...snapshotWithoutFingerprint,
        fingerprint: digestJson(snapshotWithoutFingerprint),
      });
      this.#snapshot = snapshot;
      this.#auditEntries.push({
        operation: "discover",
        serverFingerprint: server.fingerprint,
        snapshotFingerprint: snapshot.fingerprint,
        outcome: "success",
        durationMilliseconds: elapsed(this.#nowMilliseconds(), started),
      });
      return snapshot;
    } catch (error) {
      this.#auditEntries.push({
        operation: "discover",
        serverFingerprint: this.#trust.trustedServerFingerprint,
        outcome: "rejected",
        code: mcpErrorCode(error),
        durationMilliseconds: elapsed(this.#nowMilliseconds(), started),
      });
      if (error instanceof McpAdapterError) throw error;
      throw new McpAdapterError("TRANSPORT_FAILURE");
    }
  }

  snapshot(): McpCapabilitySnapshot | undefined {
    return this.#snapshot;
  }

  async callTool(
    toolName: string,
    argumentsValue: Readonly<Record<string, unknown>>,
    approval?: McpApproval,
  ): Promise<McpToolResult> {
    const snapshot = this.#snapshot;
    if (snapshot === undefined) {
      throw new McpAdapterError("SNAPSHOT_REQUIRED");
    }
    const trust = this.#trust.allowedTools[toolName];
    if (trust === undefined) {
      throw new McpAdapterError("TOOL_NOT_ALLOWLISTED");
    }
    const tool = snapshot.tools.find(
      (candidate) => candidate.name === toolName,
    );
    if (tool === undefined) {
      throw new McpAdapterError("TOOL_NOT_FOUND");
    }
    const inputMaximum = Math.min(
      this.#limits.maximumInputBytes,
      trust.maximumInputBytes ?? this.#limits.maximumInputBytes,
    );
    assertBoundedJson(
      argumentsValue,
      inputMaximum,
      this.#limits.maximumValueDepth,
      "INPUT_TOO_LARGE",
    );
    if (
      !isRecord(argumentsValue) ||
      !matchesSchema(
        tool.inputSchema,
        argumentsValue,
        this.#limits.maximumValueDepth,
      )
    ) {
      throw new McpAdapterError("INPUT_INVALID");
    }
    const argumentsFingerprint = digestJson(argumentsValue);
    if (trust.mode === "approval_required") {
      this.#consumeApproval(
        approval,
        toolName,
        snapshot.fingerprint,
        argumentsFingerprint,
      );
    }

    const started = this.#nowMilliseconds();
    try {
      const request: McpCallToolRequest = {
        name: toolName,
        arguments: cloneAndFreeze(argumentsValue),
      };
      const rawResult = await withTimeout(
        (signal) => this.#transport.callTool({ ...request, signal }),
        this.#limits.toolTimeoutMilliseconds,
        "TOOL_TIMEOUT",
      );
      const outputMaximum = Math.min(
        this.#limits.maximumOutputBytes,
        trust.maximumOutputBytes ?? this.#limits.maximumOutputBytes,
      );
      assertBoundedJson(
        rawResult,
        outputMaximum,
        this.#limits.maximumValueDepth,
        "OUTPUT_TOO_LARGE",
      );
      assertWireSchema(McpToolResultSchema, rawResult);
      const result = sanitizeResult(rawResult);
      if (tool.outputSchema !== undefined) {
        if (result.structuredContent === undefined && result.isError !== true) {
          throw new McpAdapterError("OUTPUT_INVALID");
        }
        if (
          result.structuredContent !== undefined &&
          !matchesSchema(
            tool.outputSchema,
            result.structuredContent,
            this.#limits.maximumValueDepth,
          )
        ) {
          throw new McpAdapterError("OUTPUT_INVALID");
        }
      }
      this.#auditEntries.push({
        operation: "call",
        serverFingerprint: snapshot.server.fingerprint,
        snapshotFingerprint: snapshot.fingerprint,
        toolName,
        argumentsFingerprint,
        resultFingerprint: digestJson(result),
        outcome: result.isError === true ? "tool_error" : "success",
        durationMilliseconds: elapsed(this.#nowMilliseconds(), started),
      });
      return result;
    } catch (error) {
      this.#auditEntries.push({
        operation: "call",
        serverFingerprint: snapshot.server.fingerprint,
        snapshotFingerprint: snapshot.fingerprint,
        toolName,
        argumentsFingerprint,
        outcome: "rejected",
        code: mcpErrorCode(error),
        durationMilliseconds: elapsed(this.#nowMilliseconds(), started),
      });
      if (error instanceof McpAdapterError) throw error;
      throw new McpAdapterError("TRANSPORT_FAILURE");
    }
  }

  audit(): readonly McpAuditEntry[] {
    return Object.freeze(
      this.#auditEntries.map((entry) => Object.freeze({ ...entry })),
    );
  }

  #consumeApproval(
    approval: McpApproval | undefined,
    toolName: string,
    snapshotFingerprint: string,
    argumentsFingerprint: string,
  ): void {
    if (approval === undefined) {
      throw new McpAdapterError("APPROVAL_REQUIRED");
    }
    if (
      approval.toolName !== toolName ||
      approval.snapshotFingerprint !== snapshotFingerprint ||
      approval.argumentsFingerprint !== argumentsFingerprint ||
      !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(approval.approvalId) ||
      !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(approval.actorId)
    ) {
      throw new McpAdapterError("APPROVAL_REQUIRED");
    }
    const expires = Date.parse(approval.expiresAt);
    const now = Date.parse(this.#nowUtc());
    if (!Number.isFinite(expires) || !Number.isFinite(now) || now >= expires) {
      throw new McpAdapterError("APPROVAL_EXPIRED");
    }
    if (this.#consumedApprovalIds.has(approval.approvalId)) {
      throw new McpAdapterError("APPROVAL_REPLAYED");
    }
    this.#consumedApprovalIds.add(approval.approvalId);
  }

  async #discoverTools(): Promise<readonly McpToolDefinition[]> {
    const tools: McpToolDefinition[] = [];
    const names = new Set<string>();
    let cursor: string | undefined;
    for (let page = 0; page < this.#limits.maximumDiscoveryPages; page += 1) {
      const request = cursor === undefined ? {} : { cursor };
      const response = await withTimeout(
        (signal) => this.#transport.listTools({ ...request, signal }),
        this.#limits.discoveryTimeoutMilliseconds,
        "TRANSPORT_FAILURE",
      );
      if (jsonByteLength(response) > this.#limits.maximumResponseBytes) {
        throw new McpAdapterError("INVALID_PROTOCOL_RESPONSE");
      }
      assertWireSchema(McpListToolsResponseSchema, response);
      for (const candidate of response.tools) {
        if (tools.length >= this.#limits.maximumDiscoveredTools) {
          throw new McpAdapterError("INVALID_TOOL_SCHEMA");
        }
        if (names.has(candidate.name)) {
          throw new McpAdapterError("INVALID_TOOL_SCHEMA");
        }
        assertSupportedSchema(candidate.inputSchema, {
          maximumSchemaBytes: this.#limits.maximumToolSchemaBytes,
          maximumDepth: this.#limits.maximumSchemaDepth,
        });
        if (candidate.inputSchema["type"] !== "object") {
          throw new McpAdapterError("INVALID_TOOL_SCHEMA");
        }
        if (candidate.outputSchema !== undefined) {
          assertSupportedSchema(candidate.outputSchema, {
            maximumSchemaBytes: this.#limits.maximumToolSchemaBytes,
            maximumDepth: this.#limits.maximumSchemaDepth,
          });
          if (candidate.outputSchema["type"] !== "object") {
            throw new McpAdapterError("INVALID_TOOL_SCHEMA");
          }
        }
        names.add(candidate.name);
        tools.push(cloneAndFreeze(candidate));
      }
      if (response.nextCursor === undefined) return Object.freeze(tools);
      if (response.nextCursor === cursor) {
        throw new McpAdapterError("PAGINATION_INVALID");
      }
      cursor = response.nextCursor;
    }
    throw new McpAdapterError("PAGINATION_INVALID");
  }
}

function assertWireSchema(schema: TSchema, value: unknown): void {
  const result = validateAgainst(schema, value);
  if (!result.valid) {
    throw new McpAdapterError("INVALID_PROTOCOL_RESPONSE");
  }
}

function serverIdentity(name: string, version: string): McpServerIdentity {
  const identity = {
    name,
    version,
    protocolVersion: MCP_PROTOCOL_VERSION,
  };
  return Object.freeze({
    ...identity,
    fingerprint: digestJson(identity),
  });
}

function sanitizeResult(raw: McpToolResult): McpToolResult {
  const content = raw.content.map((block) => {
    switch (block.type) {
      case "text":
        return { type: "text" as const, text: block.text };
      case "image":
        return {
          type: "image" as const,
          data: block.data,
          mimeType: block.mimeType,
        };
      case "audio":
        return {
          type: "audio" as const,
          data: block.data,
          mimeType: block.mimeType,
        };
      case "resource_link":
        return {
          type: "resource_link" as const,
          uri: block.uri,
          name: block.name,
          ...(block.title === undefined ? {} : { title: block.title }),
          ...(block.description === undefined
            ? {}
            : { description: block.description }),
          ...(block.mimeType === undefined ? {} : { mimeType: block.mimeType }),
          ...(block.size === undefined ? {} : { size: block.size }),
        };
      case "resource":
        return {
          type: "resource" as const,
          resource: {
            uri: block.resource.uri,
            ...(block.resource.mimeType === undefined
              ? {}
              : { mimeType: block.resource.mimeType }),
            ...(block.resource.text === undefined
              ? {}
              : { text: block.resource.text }),
            ...(block.resource.blob === undefined
              ? {}
              : { blob: block.resource.blob }),
          },
        };
      default:
        throw new McpAdapterError("INVALID_RESULT");
    }
  });
  const result =
    raw.isError === undefined ? { content } : { content, isError: raw.isError };
  const withStructured =
    raw.structuredContent === undefined
      ? result
      : { ...result, structuredContent: cloneAndFreeze(raw.structuredContent) };
  return cloneAndFreeze(withStructured) as McpToolResult;
}

function mergeLimits(overrides: Partial<McpLimits> | undefined): McpLimits {
  const limits = { ...DEFAULT_MCP_LIMITS, ...(overrides ?? {}) };
  for (const value of Object.values(limits)) {
    if (!Number.isInteger(value) || value <= 0) {
      throw new McpAdapterError("INVALID_PROTOCOL_RESPONSE");
    }
  }
  return Object.freeze(limits);
}

function validateTrustPolicy(policy: McpTrustPolicy): void {
  if (!/^sha256:[0-9a-f]{64}$/.test(policy.trustedServerFingerprint)) {
    throw new McpAdapterError("SERVER_NOT_TRUSTED");
  }
  for (const [toolName, trust] of Object.entries(policy.allowedTools)) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(toolName)) {
      throw new McpAdapterError("TOOL_NOT_ALLOWLISTED");
    }
    if (trust.mode !== "read_only" && trust.mode !== "approval_required") {
      throw new McpAdapterError("TOOL_NOT_ALLOWLISTED");
    }
    for (const limit of [trust.maximumInputBytes, trust.maximumOutputBytes]) {
      if (limit !== undefined && (!Number.isInteger(limit) || limit <= 0)) {
        throw new McpAdapterError("TOOL_NOT_ALLOWLISTED");
      }
    }
  }
}

function elapsed(now: number, started: number): number {
  return Number.isFinite(now) && Number.isFinite(started)
    ? Math.max(0, Math.floor(now - started))
    : 0;
}
