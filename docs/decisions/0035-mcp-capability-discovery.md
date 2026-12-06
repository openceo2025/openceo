# ADR 0035: Capture and pin MCP capabilities before tool use

- Status: Accepted
- Date: 2026-08-14

## Context

MCP servers expose tools through an initialization handshake, a server
capability declaration, `tools/list`, and `tools/call`. The server's tool
description and annotations are untrusted input. A model naming a tool is not
an authorization decision, and a later `tools/list` response must not silently
expand the tools available to an already-running OpenCEO run.

The official MCP protocol revision checked on 2026-08-14 was `2025-11-25`.
The implementation must remain SDK-neutral because no real Mind Atlas or
Godot MCP endpoint, credential, transport choice, or sibling-repository
interface has been approved for this repository.

## Decision

- `@openceo/integration-mcp` owns the provider-facing MCP contracts and exposes
  an SDK-neutral `McpTransport` port. It implements no HTTP, stdio, SSE, or
  real-server connector.
- `McpCapabilityClient.discover()` performs one bounded initialization and
  paginated `tools/list` sequence. It requires the pinned protocol revision, a
  `tools` capability, an out-of-band server fingerprint, and an explicit
  operator tool allowlist. A client instance has no refresh operation.
- The immutable snapshot records protocol version, server identity, all
  advertised tool names, the selected tool schemas, capabilities, and a
  content fingerprint. Unknown server capabilities, duplicate tools, missing
  allowlisted tools, unsupported JSON Schema keywords, and malformed pages fail
  closed.
- Tool annotations are hints, not trust. The local policy assigns each
  allowlisted tool either `read_only` or `approval_required`. The latter needs
  a single-use, expiring approval bound to the snapshot, tool, and argument
  digest.
- The client validates its own MCP wire shapes with TypeBox and validates the
  bounded JSON Schema subset supplied by each tool. Arguments and results have
  byte, depth, item, and timeout limits. Results are rebuilt from allowlisted
  content fields; raw `_meta`, unknown fields, arguments, and result bodies do
  not enter the audit log.
- `RecordingMcpServer` is the only normal test server. It is deterministic,
  stores synthetic fixture data only, supports pagination and abortable delay,
  and records fingerprints rather than request bodies.

## Consequences

- A run can prove which tools it was allowed to see and cannot gain a new tool
  from model prose or a server list change.
- Adding a real MCP transport remains a separate, approval-gated adapter task;
  this ADR does not claim Mind Atlas or Godot connectivity.
- Tool schemas using unsupported JSON Schema features are rejected until a
  reviewed validator extension and tests are added.
- A tool execution result with `isError: true` is retained as a bounded tool
  error, while protocol, schema, trust, timeout, and authorization failures are
  stable local error codes.

## Official references checked on 2026-08-14

- [MCP 2025-11-25 schema reference](https://modelcontextprotocol.io/specification/2025-11-25/schema)
- [MCP 2025-11-25 tools specification](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)
- [MCP versioning](https://modelcontextprotocol.io/docs/learn/versioning)
