export const MCP_ERROR_CODES = [
  "APPROVAL_EXPIRED",
  "APPROVAL_REQUIRED",
  "APPROVAL_REPLAYED",
  "CAPABILITY_MISSING",
  "CAPABILITY_UNKNOWN",
  "INPUT_INVALID",
  "INPUT_TOO_LARGE",
  "INVALID_PROTOCOL_RESPONSE",
  "INVALID_RESULT",
  "INVALID_TOOL_SCHEMA",
  "PAGINATION_INVALID",
  "SERVER_NOT_TRUSTED",
  "SNAPSHOT_ALREADY_CAPTURED",
  "SNAPSHOT_REQUIRED",
  "TOOL_NOT_ALLOWLISTED",
  "TOOL_NOT_FOUND",
  "TOOL_TIMEOUT",
  "TRANSPORT_FAILURE",
  "UNSUPPORTED_PROTOCOL_VERSION",
  "UNSUPPORTED_SCHEMA",
  "OUTPUT_INVALID",
  "OUTPUT_TOO_LARGE",
] as const;

export type McpErrorCode = (typeof MCP_ERROR_CODES)[number];

/**
 * Public diagnostics contain only stable codes. Provider messages can contain
 * prompts, source text, credentials, or URLs, so they never cross this
 * boundary (INV-016).
 */
export class McpAdapterError extends Error {
  readonly code: McpErrorCode;

  constructor(code: McpErrorCode) {
    super(code);
    this.name = "McpAdapterError";
    this.code = code;
  }
}

export function mcpErrorCode(error: unknown): McpErrorCode {
  return error instanceof McpAdapterError ? error.code : "TRANSPORT_FAILURE";
}
