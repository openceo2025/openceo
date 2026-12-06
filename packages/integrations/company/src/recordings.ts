import {
  RECORDED_REPLY,
  RECORDING_FORMAT,
  type Recording,
} from "./recorded.ts";

/**
 * The recordings the room plays when nothing else is given.
 *
 * Written by hand in the shape of the bridge's run journals — the event kinds
 * and fields `bridge.ts` and the Mind Atlas overlay read — because no real run
 * has been recorded on the owner's machine yet. They say so in `source`, and
 * the office says on screen that it is playing a recording either way. Real
 * recordings, made with `record-cli.ts`, are read from
 * `OPENCEO_RECORDINGS_DIR` and take their place.
 *
 * Between them they pass through every place the room has (CO-004): reading
 * at a bookshelf, a command at the terminal, the web, an MCP server, a tool
 * nobody mapped, a short thought, and an approval that is refused.
 */
export const BUILT_IN_RECORDINGS: readonly Recording[] = Object.freeze([
  {
    format: RECORDING_FORMAT,
    name: "claude-reads-the-room",
    provider: "claude",
    route: "claude-stream-json",
    source: "hand-written",
    recordedAt: null,
    events: [
      { atMs: 0, kind: "lifecycle", status: "starting" },
      { atMs: 400, kind: "lifecycle", status: "running" },
      {
        atMs: 900,
        kind: "reasoning_summary",
        delta: "**社長の話を読み直す**\n",
      },
      {
        atMs: 2200,
        kind: "tool_started",
        tool: "Read",
        detail: '{"file_path":"CLAUDE.md"}',
      },
      { atMs: 3200, kind: "tool_completed", tool: "Read" },
      {
        atMs: 3600,
        kind: "tool_started",
        tool: "Grep",
        detail: '{"path":"CONSTITUTION.md"}',
      },
      { atMs: 4800, kind: "tool_completed", tool: "Grep" },
      {
        atMs: 5200,
        kind: "tool_started",
        tool: "mcp__slack__read_channel",
      },
      { atMs: 6600, kind: "tool_completed", tool: "mcp__slack__read_channel" },
      {
        atMs: 7000,
        kind: "reasoning_summary",
        delta: "**返事をまとめる**\n",
      },
      { atMs: 8400, kind: "message_delta", delta: RECORDED_REPLY },
      { atMs: 8800, kind: "message_completed", text: RECORDED_REPLY },
      {
        atMs: 9000,
        kind: "usage_updated",
        usage: { inputTokens: 1840, outputTokens: 96 },
      },
      { atMs: 9200, kind: "lifecycle", status: "completed" },
    ],
    final: { status: "completed", text: RECORDED_REPLY, error: "" },
  },
  {
    format: RECORDING_FORMAT,
    name: "codex-looks-around",
    provider: "codex",
    route: "codex-app-server",
    source: "hand-written",
    recordedAt: null,
    events: [
      { atMs: 0, kind: "lifecycle", status: "starting" },
      { atMs: 500, kind: "lifecycle", status: "running" },
      {
        atMs: 1000,
        kind: "reasoning_summary",
        delta: "**Checking the room first**\n",
      },
      { atMs: 2400, kind: "command_started" },
      { atMs: 3800, kind: "tool_started", tool: "web_search" },
      { atMs: 5400, kind: "tool_completed", tool: "web_search" },
      { atMs: 5800, kind: "tool_started", tool: "drive.list_files" },
      { atMs: 7000, kind: "tool_completed", tool: "drive.list_files" },
      { atMs: 7400, kind: "tool_started", tool: "lighthouse_audit" },
      { atMs: 8600, kind: "tool_completed", tool: "lighthouse_audit" },
      { atMs: 9000, kind: "message_delta", delta: RECORDED_REPLY },
      { atMs: 9400, kind: "message_completed", text: RECORDED_REPLY },
      {
        atMs: 9600,
        kind: "usage_updated",
        // As Mind Atlas reports Codex: the thread's totals, and its last call.
        usage: {
          totalTokens: 3412,
          inputTokens: 3290,
          cachedInputTokens: 2048,
          outputTokens: 122,
          lastTurnTokens: 1706,
        },
      },
      { atMs: 9800, kind: "lifecycle", status: "completed" },
    ],
    final: { status: "completed", text: RECORDED_REPLY, error: "" },
  },
  {
    format: RECORDING_FORMAT,
    name: "claude-is-refused",
    provider: "claude",
    route: "claude-stream-json",
    source: "hand-written",
    recordedAt: null,
    events: [
      { atMs: 0, kind: "lifecycle", status: "starting" },
      { atMs: 400, kind: "lifecycle", status: "running" },
      {
        atMs: 1200,
        kind: "tool_started",
        tool: "Read",
        detail: '{"file_path":"memory/notes.md"}',
      },
      { atMs: 2400, kind: "tool_completed", tool: "Read" },
      {
        atMs: 2800,
        kind: "approval_requested",
        requestId: "recorded-approval-1",
        toolName: "Bash",
      },
      { atMs: 3200, kind: "tool_started", tool: "WebFetch" },
      { atMs: 4600, kind: "tool_completed", tool: "WebFetch" },
      { atMs: 5200, kind: "message_delta", delta: RECORDED_REPLY },
      { atMs: 5600, kind: "message_completed", text: RECORDED_REPLY },
      {
        atMs: 5800,
        kind: "usage_updated",
        usage: { inputTokens: 2210, outputTokens: 74 },
      },
      { atMs: 6000, kind: "lifecycle", status: "completed" },
    ],
    final: { status: "completed", text: RECORDED_REPLY, error: "" },
  },
]);
