import type {
  McpCallToolRequest,
  McpInitializeRequest,
  McpInitializeResponse,
  McpListToolsRequest,
  McpListToolsResponse,
  McpToolResult,
} from "./contracts.ts";

/**
 * SDK-neutral MCP transport. The package deliberately provides no stdio or
 * HTTP binding: a real binding must be selected, reviewed, and approved at a
 * composition root after discovery. Normal tests inject the recording fake.
 */
export interface McpTransport {
  initialize(request: McpInitializeRequest): Promise<McpInitializeResponse>;
  listTools(request: McpListToolsRequest): Promise<McpListToolsResponse>;
  callTool(request: McpCallToolRequest): Promise<McpToolResult>;
}
