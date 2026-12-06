import { Type } from "@sinclair/typebox";
import type { Static } from "@sinclair/typebox";

const boundedName = Type.String({
  minLength: 1,
  maxLength: 128,
  pattern: "^[A-Za-z0-9][A-Za-z0-9_.-]*$",
});

const boundedText = Type.String({ maxLength: 262144 });
const jsonSchemaObject = Type.Record(
  Type.String({ minLength: 1, maxLength: 128 }),
  Type.Unknown(),
  { maxProperties: 128 },
);

export const McpServerInfoSchema = Type.Object(
  {
    name: Type.String({ minLength: 1, maxLength: 128 }),
    version: Type.String({ minLength: 1, maxLength: 64 }),
    title: Type.Optional(Type.String({ maxLength: 200 })),
    description: Type.Optional(Type.String({ maxLength: 2000 })),
  },
  { additionalProperties: false },
);

export const McpServerCapabilitiesSchema = Type.Object(
  {
    tools: Type.Optional(
      Type.Object(
        {
          listChanged: Type.Optional(Type.Boolean()),
        },
        { additionalProperties: false },
      ),
    ),
  },
  { additionalProperties: false },
);

export const McpToolAnnotationsSchema = Type.Object(
  {
    title: Type.Optional(Type.String({ maxLength: 200 })),
    readOnlyHint: Type.Optional(Type.Boolean()),
    destructiveHint: Type.Optional(Type.Boolean()),
    idempotentHint: Type.Optional(Type.Boolean()),
    openWorldHint: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false },
);

export const McpToolSchema = Type.Object(
  {
    name: boundedName,
    title: Type.Optional(Type.String({ maxLength: 200 })),
    description: Type.Optional(Type.String({ maxLength: 4000 })),
    inputSchema: jsonSchemaObject,
    outputSchema: Type.Optional(jsonSchemaObject),
    annotations: Type.Optional(McpToolAnnotationsSchema),
  },
  { additionalProperties: false },
);

const textContent = Type.Object(
  {
    type: Type.Literal("text"),
    text: boundedText,
  },
  { additionalProperties: true },
);

const imageContent = Type.Object(
  {
    type: Type.Literal("image"),
    data: Type.String({ maxLength: 1048576 }),
    mimeType: Type.String({ minLength: 1, maxLength: 128 }),
  },
  { additionalProperties: true },
);

const audioContent = Type.Object(
  {
    type: Type.Literal("audio"),
    data: Type.String({ maxLength: 1048576 }),
    mimeType: Type.String({ minLength: 1, maxLength: 128 }),
  },
  { additionalProperties: true },
);

const resourceLinkContent = Type.Object(
  {
    type: Type.Literal("resource_link"),
    uri: Type.String({ minLength: 1, maxLength: 2048 }),
    name: Type.String({ minLength: 1, maxLength: 128 }),
    title: Type.Optional(Type.String({ maxLength: 200 })),
    description: Type.Optional(Type.String({ maxLength: 2000 })),
    mimeType: Type.Optional(Type.String({ maxLength: 128 })),
    size: Type.Optional(Type.Integer({ minimum: 0 })),
  },
  { additionalProperties: true },
);

const embeddedResourceContent = Type.Object(
  {
    type: Type.Literal("resource"),
    resource: Type.Object(
      {
        uri: Type.String({ minLength: 1, maxLength: 2048 }),
        mimeType: Type.Optional(Type.String({ maxLength: 128 })),
        text: Type.Optional(boundedText),
        blob: Type.Optional(Type.String({ maxLength: 1048576 })),
      },
      { additionalProperties: true },
    ),
  },
  { additionalProperties: true },
);

export const McpContentBlockSchema = Type.Union([
  textContent,
  imageContent,
  audioContent,
  resourceLinkContent,
  embeddedResourceContent,
]);

export const McpToolResultSchema = Type.Object(
  {
    content: Type.Array(McpContentBlockSchema, { maxItems: 128 }),
    isError: Type.Optional(Type.Boolean()),
    structuredContent: Type.Optional(Type.Unknown()),
  },
  { additionalProperties: true },
);

export const McpInitializeResponseSchema = Type.Object(
  {
    protocolVersion: Type.String({ minLength: 1, maxLength: 32 }),
    capabilities: McpServerCapabilitiesSchema,
    serverInfo: McpServerInfoSchema,
    instructions: Type.Optional(Type.String({ maxLength: 4096 })),
  },
  { additionalProperties: true },
);

export const McpListToolsResponseSchema = Type.Object(
  {
    tools: Type.Array(McpToolSchema, { maxItems: 512 }),
    nextCursor: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
  },
  { additionalProperties: true },
);

export type McpServerInfo = Static<typeof McpServerInfoSchema>;
export type McpServerCapabilities = Static<typeof McpServerCapabilitiesSchema>;
export type McpToolAnnotations = Static<typeof McpToolAnnotationsSchema>;
export type McpToolDefinition = Static<typeof McpToolSchema>;
export type McpContentBlock = Static<typeof McpContentBlockSchema>;
export type McpToolResult = Static<typeof McpToolResultSchema>;
export type McpInitializeResponse = Static<typeof McpInitializeResponseSchema>;
export type McpListToolsResponse = Static<typeof McpListToolsResponseSchema>;

export interface McpInitializeRequest {
  readonly protocolVersion: string;
  readonly capabilities: Readonly<Record<string, never>>;
  readonly clientInfo: {
    readonly name: string;
    readonly version: string;
  };
  readonly signal?: AbortSignal;
}

export interface McpListToolsRequest {
  readonly cursor?: string;
  readonly signal?: AbortSignal;
}

export interface McpCallToolRequest {
  readonly name: string;
  readonly arguments: Readonly<Record<string, unknown>>;
  readonly signal?: AbortSignal;
}

export interface McpServerIdentity {
  readonly name: string;
  readonly version: string;
  readonly protocolVersion: string;
  readonly fingerprint: string;
}

export type McpToolExecutionMode = "read_only" | "approval_required";

export interface McpToolTrust {
  readonly mode: McpToolExecutionMode;
  readonly maximumInputBytes?: number;
  readonly maximumOutputBytes?: number;
}

export interface McpTrustPolicy {
  /** Pin the identity out of band; server metadata is not a trust decision. */
  readonly trustedServerFingerprint: string;
  /** Explicit operator allowlist. An empty or missing entry is denial. */
  readonly allowedTools: Readonly<Record<string, McpToolTrust>>;
}

export interface McpLimits {
  readonly discoveryTimeoutMilliseconds: number;
  readonly toolTimeoutMilliseconds: number;
  readonly maximumResponseBytes: number;
  readonly maximumToolSchemaBytes: number;
  readonly maximumInputBytes: number;
  readonly maximumOutputBytes: number;
  readonly maximumDiscoveryPages: number;
  readonly maximumDiscoveredTools: number;
  readonly maximumSchemaDepth: number;
  readonly maximumValueDepth: number;
}

export const DEFAULT_MCP_LIMITS: McpLimits = Object.freeze({
  discoveryTimeoutMilliseconds: 5_000,
  toolTimeoutMilliseconds: 10_000,
  maximumResponseBytes: 2_000_000,
  maximumToolSchemaBytes: 256_000,
  maximumInputBytes: 256_000,
  maximumOutputBytes: 1_000_000,
  maximumDiscoveryPages: 32,
  maximumDiscoveredTools: 512,
  maximumSchemaDepth: 16,
  maximumValueDepth: 32,
});

export interface McpCapabilitySnapshot {
  readonly schemaVersion: 1;
  readonly protocolVersion: string;
  readonly server: McpServerIdentity;
  readonly capabilities: McpServerCapabilities;
  readonly advertisedToolNames: readonly string[];
  readonly tools: readonly McpToolDefinition[];
  readonly fingerprint: string;
}

export interface McpApproval {
  readonly approvalId: string;
  readonly actorId: string;
  readonly toolName: string;
  readonly snapshotFingerprint: string;
  readonly argumentsFingerprint: string;
  readonly expiresAt: string;
}

export interface McpAuditEntry {
  readonly operation: "discover" | "call";
  readonly serverFingerprint: string;
  readonly snapshotFingerprint?: string;
  readonly toolName?: string;
  readonly argumentsFingerprint?: string;
  readonly resultFingerprint?: string;
  readonly outcome: "success" | "tool_error" | "rejected";
  readonly code?: string;
  readonly durationMilliseconds: number;
}
