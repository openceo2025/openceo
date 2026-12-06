import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DEFAULT_MCP_LIMITS,
  MCP_PROTOCOL_VERSION,
  McpAdapterError,
  McpCapabilityClient,
  RecordingMcpServer,
  digestJson,
  mcpServerFingerprint,
} from "./index.ts";
import type {
  McpApproval,
  McpToolDefinition,
  McpToolResult,
  McpTrustPolicy,
} from "./index.ts";

const SERVER_INFO = { name: "mind-atlas-fake", version: "1.0.0" };
const SERVER_FINGERPRINT = mcpServerFingerprint(
  SERVER_INFO.name,
  SERVER_INFO.version,
);

const READ_TOOL: McpToolDefinition = {
  name: "read_node",
  description: "Read a synthetic node by reference.",
  inputSchema: {
    type: "object",
    properties: {
      nodeRef: { type: "string", minLength: 1, maxLength: 128 },
    },
    required: ["nodeRef"],
    additionalProperties: false,
  },
  outputSchema: {
    type: "object",
    properties: {
      title: { type: "string", minLength: 1, maxLength: 200 },
    },
    required: ["title"],
    additionalProperties: false,
  },
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
  },
};

const WRITE_TOOL: McpToolDefinition = {
  name: "write_node",
  inputSchema: {
    type: "object",
    properties: {
      title: { type: "string", minLength: 1, maxLength: 200 },
    },
    required: ["title"],
    additionalProperties: false,
  },
  annotations: {
    readOnlyHint: false,
    destructiveHint: true,
  },
};

const READ_RESULT: McpToolResult = {
  content: [{ type: "text", text: "synthetic node" }],
  structuredContent: { title: "Synthetic node" },
};

function policy(
  allowedTools: McpTrustPolicy["allowedTools"] = {
    read_node: { mode: "read_only" },
  },
): McpTrustPolicy {
  return {
    trustedServerFingerprint: SERVER_FINGERPRINT,
    allowedTools,
  };
}

function client(
  server: RecordingMcpServer,
  options: Partial<ConstructorParameters<typeof McpCapabilityClient>[0]> = {},
): McpCapabilityClient {
  return new McpCapabilityClient({
    transport: server,
    trust: policy(),
    nowMilliseconds: () => 100,
    nowUtc: () => "2026-08-14T00:00:00.000Z",
    ...options,
  });
}

async function assertCode(
  action: () => Promise<unknown>,
  code: string,
): Promise<void> {
  await assert.rejects(action, (error: unknown) => {
    assert.ok(error instanceof McpAdapterError);
    assert.equal(error.code, code);
    return true;
  });
}

test("discovery captures a pinned allowlisted snapshot and validates calls", async () => {
  const server = new RecordingMcpServer({
    serverInfo: SERVER_INFO,
    tools: [READ_TOOL, WRITE_TOOL],
    pageSize: 1,
    results: { read_node: READ_RESULT },
  });
  const mcp = client(server);
  const snapshot = await mcp.discover();

  assert.equal(snapshot.schemaVersion, 1);
  assert.equal(snapshot.protocolVersion, MCP_PROTOCOL_VERSION);
  assert.deepEqual(snapshot.advertisedToolNames, ["read_node", "write_node"]);
  assert.deepEqual(
    snapshot.tools.map((tool) => tool.name),
    ["read_node"],
  );
  assert.match(snapshot.fingerprint, /^sha256:[0-9a-f]{64}$/);

  const result = await mcp.callTool("read_node", { nodeRef: "synthetic-1" });
  assert.deepEqual(result.structuredContent, { title: "Synthetic node" });
  assert.equal(
    server.operations().filter((entry) => entry.operation === "list_tools")
      .length,
    2,
  );
  assert.equal(
    mcp.audit().filter((entry) => entry.operation === "call").length,
    1,
  );

  await assertCode(
    () => mcp.callTool("write_node", { title: "not allowed" }),
    "TOOL_NOT_ALLOWLISTED",
  );
  await assert.rejects(
    () => mcp.discover(),
    (error: unknown) =>
      error instanceof McpAdapterError &&
      error.code === "SNAPSHOT_ALREADY_CAPTURED",
  );
});

test("unknown capabilities, invalid input, and invalid schemas fail closed", async () => {
  const missingTools = new RecordingMcpServer({
    serverInfo: SERVER_INFO,
    capabilities: {},
    tools: [],
  });
  await assert.rejects(
    () => client(missingTools).discover(),
    (error: unknown) =>
      error instanceof McpAdapterError && error.code === "CAPABILITY_MISSING",
  );

  const server = new RecordingMcpServer({
    serverInfo: SERVER_INFO,
    tools: [READ_TOOL],
    results: { read_node: READ_RESULT },
  });
  const mcp = client(server);
  await mcp.discover();
  await assertCode(
    () => mcp.callTool("read_node", { nodeRef: "", extra: true }),
    "INPUT_INVALID",
  );

  const unsupported: McpToolDefinition = {
    ...READ_TOOL,
    name: "unsupported_schema",
    inputSchema: {
      type: "object",
      $ref: "#/definitions/unsafe",
    },
  };
  const badServer = new RecordingMcpServer({
    serverInfo: SERVER_INFO,
    tools: [unsupported],
  });
  await assert.rejects(
    () =>
      client(badServer, {
        trust: policy({ unsupported_schema: { mode: "read_only" } }),
      }).discover(),
    (error: unknown) =>
      error instanceof McpAdapterError && error.code === "UNSUPPORTED_SCHEMA",
  );
});

test("result schemas and output limits are enforced without returning raw extras", async () => {
  const invalidResult: McpToolResult = {
    content: [{ type: "text", text: "invalid" }],
    structuredContent: { title: 42 },
  };
  const server = new RecordingMcpServer({
    serverInfo: SERVER_INFO,
    tools: [READ_TOOL],
    results: { read_node: invalidResult },
  });
  const mcp = client(server);
  await mcp.discover();
  await assert.rejects(
    () => mcp.callTool("read_node", { nodeRef: "synthetic-1" }),
    (error: unknown) =>
      error instanceof McpAdapterError && error.code === "OUTPUT_INVALID",
  );

  const largeResult: McpToolResult = {
    content: [{ type: "text", text: "x".repeat(100) }],
    structuredContent: { title: "Synthetic node" },
  };
  const largeServer = new RecordingMcpServer({
    serverInfo: SERVER_INFO,
    tools: [READ_TOOL],
    results: { read_node: largeResult },
  });
  const limited = client(largeServer, {
    limits: { ...DEFAULT_MCP_LIMITS, maximumOutputBytes: 64 },
  });
  await limited.discover();
  await assert.rejects(
    () => limited.callTool("read_node", { nodeRef: "synthetic-1" }),
    (error: unknown) =>
      error instanceof McpAdapterError && error.code === "OUTPUT_TOO_LARGE",
  );
});

test("approval-required tools bind actor-independent execution to the exact snapshot and input", async () => {
  const server = new RecordingMcpServer({
    serverInfo: SERVER_INFO,
    tools: [WRITE_TOOL],
    results: {
      write_node: { content: [{ type: "text", text: "synthetic write" }] },
    },
  });
  const mcp = client(server, {
    trust: policy({ write_node: { mode: "approval_required" } }),
  });
  const snapshot = await mcp.discover();
  const argumentsValue = { title: "approved" };
  const approval: McpApproval = {
    approvalId: "approval-mcp-001",
    actorId: "actor-human-001",
    toolName: "write_node",
    snapshotFingerprint: snapshot.fingerprint,
    argumentsFingerprint: digestJson(argumentsValue),
    expiresAt: "2026-08-14T00:01:00.000Z",
  };
  const result = await mcp.callTool("write_node", argumentsValue, approval);
  assert.equal(result.isError, undefined);
  await assertCode(
    () => mcp.callTool("write_node", argumentsValue, approval),
    "APPROVAL_REPLAYED",
  );
});

test("transport timeout aborts a fake call", async () => {
  const server = new RecordingMcpServer({
    serverInfo: SERVER_INFO,
    tools: [READ_TOOL],
    results: { read_node: READ_RESULT },
    delaysMilliseconds: { callTool: 50 },
  });
  const mcp = client(server, {
    limits: { ...DEFAULT_MCP_LIMITS, toolTimeoutMilliseconds: 5 },
  });
  await mcp.discover();
  await assert.rejects(
    () => mcp.callTool("read_node", { nodeRef: "synthetic-1" }),
    (error: unknown) =>
      error instanceof McpAdapterError && error.code === "TOOL_TIMEOUT",
  );
});
