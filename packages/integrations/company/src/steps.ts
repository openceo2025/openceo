import { decodeRuntimeEvent } from "@openceo/contracts";

import type { RunEvent } from "./bridge.ts";
import { commandRead } from "./reading.ts";
import { pathOfDetail } from "./recorded.ts";
import { relativeInside, shortThoughts } from "./redact.ts";

/**
 * What an employee is doing, translated from the bridge's run events (CO-004).
 *
 * Each tool the run reaches for becomes one `agent.stepped` runtime event:
 * the kind of step, the tool's registered name, the MCP server it belongs to,
 * the path it read or edited relative to the employee's workspace, and — only
 * while thinking — the short heading of the thought (ADR 0051). It is
 * `agent.stepped` rather than `agent.observed` so the path may be named in
 * Japanese or with spaces (ADR 0055). The office
 * walks the employee to the place that stands for that step. Nothing here
 * comes from what a model says about itself (INV-002): a step exists because
 * the bridge reported the tool call.
 *
 * Arguments, command lines, output, answers and prompts never leave this file
 * (INV-016). Every envelope is checked against the contract before it is
 * handed on, so a step that would not validate is dropped rather than shown.
 *
 * Pure and deterministic over the events it is given: following a run again
 * from its first event (a restarted server does) yields the same identifiers
 * and sequences (INV-004).
 */

export type StepActivity =
  | "thinking"
  | "responding"
  | "reading"
  | "editing"
  | "running_command"
  | "browsing_web"
  | "using_mcp"
  | "using_tool"
  | "waiting_for_approval"
  | "waiting_for_input";

export interface Step {
  readonly activity: StepActivity;
  readonly tool: string | null;
  readonly server: string | null;
  readonly path: string | null;
  readonly thought: string | null;
}

/** A runtime event envelope that validated as `agent.stepped`. */
export type StepEnvelope = Readonly<Record<string, unknown>>;

const READING_TOOLS = new Set(["Read", "Grep", "Glob", "LS", "NotebookRead"]);
const EDITING_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const COMMAND_TOOLS = new Set(["Bash", "PowerShell", "BashOutput", "shell"]);
const WEB_TOOLS = new Set(["WebFetch", "WebSearch", "web_search", "web_fetch"]);
const LABEL_LIMIT = 200;
/** How much of a reasoning summary is held while looking for its heading. */
const REASONING_LIMIT = 4000;

/** What one tool name means: the kind of step, and its MCP server if any. */
export function stepOfTool(tool: string): {
  activity: StepActivity;
  server: string | null;
} {
  if (READING_TOOLS.has(tool)) return { activity: "reading", server: null };
  if (EDITING_TOOLS.has(tool)) return { activity: "editing", server: null };
  if (COMMAND_TOOLS.has(tool)) {
    return { activity: "running_command", server: null };
  }
  if (WEB_TOOLS.has(tool)) return { activity: "browsing_web", server: null };
  if (tool === "AskUserQuestion") {
    return { activity: "waiting_for_input", server: null };
  }
  // Claude Code names an MCP tool mcp__<server>__<tool>, a plugin's server
  // included; Codex names it <server>.<tool>.
  const claude = /^mcp__(.+?)__.+$/u.exec(tool);
  if (claude?.[1]) return { activity: "using_mcp", server: claude[1] };
  const codex = /^([A-Za-z0-9_-]+)\.[A-Za-z0-9_.-]+$/u.exec(tool);
  if (codex?.[1]) return { activity: "using_mcp", server: codex[1] };
  return { activity: "using_tool", server: null };
}

export class StepTranslation {
  private readonly runId: string;
  private readonly turnId: string;
  private readonly employeeId: string;
  private readonly workspace: string | null;
  private readonly now: () => Date;
  private sequence = 0;
  private last = "";
  private reasoning = "";
  private latest: StepEnvelope | null = null;

  constructor(options: {
    readonly runId: string;
    readonly turnId: string;
    readonly employeeId: string;
    readonly workspace: string | null;
    readonly now?: () => Date;
  }) {
    this.runId = options.runId;
    this.turnId = options.turnId;
    this.employeeId = options.employeeId;
    this.workspace = options.workspace;
    this.now = options.now ?? (() => new Date());
  }

  /** The newest step that validated, or null before the first. */
  get current(): StepEnvelope | null {
    return this.latest;
  }

  /** Translates one bridge event into zero or one validated envelope. */
  translate(event: RunEvent): StepEnvelope | null {
    const step = this.stepOf(event);
    if (step === null) return null;
    const key = JSON.stringify(step);
    if (key === this.last) return null;
    const envelope = this.envelope(step, event);
    const decoded = decodeRuntimeEvent(envelope);
    if (decoded.kind !== "event" || decoded.event.eventType !== "agent.stepped")
      return null;
    this.last = key;
    this.latest = envelope;
    return envelope;
  }

  private stepOf(event: RunEvent): Step | null {
    if (event.kind === "reasoning_summary") {
      // Claude streams its thinking as `delta`, often with no line break until
      // the end; Codex sends finished summary parts as `summary`.
      const delta =
        typeof event["delta"] === "string"
          ? event["delta"]
          : summaryText(event["summary"]);
      this.reasoning = (this.reasoning + delta).slice(-REASONING_LIMIT);
      // A thought is shown once a line or a sentence of it is complete.
      const done = Math.max(
        this.reasoning.lastIndexOf("\n"),
        lastSentenceEnd(this.reasoning),
      );
      const thoughts =
        done >= 0 ? shortThoughts(this.reasoning.slice(0, done)) : [];
      return step("thinking", { thought: thoughts.at(-1) ?? null });
    }
    // Any other event ends the summary being read.
    this.reasoning = "";
    switch (event.kind) {
      case "message_delta":
      case "message_completed":
        return step("responding");
      case "command_started": {
        // A command that only reads is shown as reading (CO-011, ADR 0056).
        const read = commandRead(
          event["command"],
          event["cwd"],
          this.workspace,
        );
        return read === null
          ? step("running_command")
          : step("reading", { tool: read.tool, path: read.path });
      }
      case "file_change": {
        const changes = Array.isArray(event["changes"]) ? event["changes"] : [];
        const first = (changes[0] ?? null) as Record<string, unknown> | null;
        const path =
          typeof first?.["path"] === "string"
            ? relativeInside(first["path"], this.workspace)
            : null;
        return step("editing", { path });
      }
      case "approval_requested":
        return step("waiting_for_approval", {
          tool: label(event["toolName"]),
        });
      case "user_input_requested":
        return step("waiting_for_input");
      case "tool_started": {
        const tool = label(event["tool"]);
        if (tool === null) return step("using_tool");
        const { activity, server } = stepOfTool(tool);
        if (activity === "running_command") {
          const fields = fieldsOf(event["detail"]);
          const read = commandRead(
            fields?.["command"],
            fields?.["cwd"] ?? fields?.["workdir"],
            this.workspace,
          );
          if (read !== null) {
            return step("reading", { tool: read.tool, path: read.path });
          }
        }
        const path =
          activity === "reading" || activity === "editing"
            ? pathOfDetail(event["detail"], this.workspace)
            : null;
        return step(activity, { tool, server: label(server), path });
      }
      default:
        // Lifecycle, output, usage, warnings, completions of things already
        // reported: nothing new to walk to.
        return null;
    }
  }

  private envelope(step: Step, event: RunEvent): StepEnvelope {
    this.sequence += 1;
    const when = canonical(event["createdAt"]) ?? canonical(this.now()) ?? "";
    const source = Number.isInteger(event.sequence) ? event.sequence : 0;
    return {
      schemaVersion: 1,
      // From the bridge's own sequence, so following the run again yields the
      // same identifier and a consumer deduplicates instead of counting twice.
      eventId: `company:${this.runId}:${String(source)}`,
      eventType: "agent.stepped",
      aggregateType: "run",
      aggregateId: this.runId,
      sequence: this.sequence,
      occurredAt: when,
      recordedAt: when,
      correlationId: `company-turn:${this.turnId}`,
      causationId: `company-event:${this.runId}:${String(source)}`,
      traceId: traceOf(this.runId),
      source: "agent-runtime",
      employmentId: this.employeeId,
      visibility: "user",
      payload: step,
    };
  }
}

/** A tool's arguments as an object, whether given as one or as JSON. */
function fieldsOf(detail: unknown): Record<string, unknown> | null {
  let input: unknown = detail;
  if (typeof detail === "string") {
    try {
      input = JSON.parse(detail) as unknown;
    } catch {
      return null;
    }
  }
  return input && typeof input === "object" && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : null;
}

/** Codex's summary parts as lines, whether given as text or as `{ text }`. */
function summaryText(summary: unknown): string {
  if (!Array.isArray(summary)) return "";
  const parts = summary
    .map((part: unknown) =>
      typeof part === "string"
        ? part
        : part && typeof part === "object" && "text" in part
          ? String((part as { text: unknown }).text)
          : "",
    )
    .filter((part) => part.trim() !== "");
  return parts.length === 0 ? "" : `${parts.join("\n")}\n`;
}

/** Where the last complete sentence ends, or -1. */
function lastSentenceEnd(text: string): number {
  let end = -1;
  for (const match of text.matchAll(/[。！？.!?](?=\s|$)/gu)) {
    end = (match.index ?? end) + 1;
  }
  return end;
}

function step(
  activity: StepActivity,
  rest: Partial<Omit<Step, "activity">> = {},
): Step {
  return {
    activity,
    tool: rest.tool ?? null,
    server: rest.server ?? null,
    path: rest.path ?? null,
    thought: rest.thought ?? null,
  };
}

function label(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed.slice(0, LABEL_LIMIT);
}

function canonical(value: unknown): string | null {
  const parsed =
    value instanceof Date
      ? value.getTime()
      : typeof value === "string"
        ? Date.parse(value)
        : Number.NaN;
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

/** Thirty-two hex digits for a run, without inventing a random value. */
function traceOf(runId: string): string {
  const hex = runId.replace(/-/gu, "").toLowerCase();
  if (/^[0-9a-f]{32}$/u.test(hex)) return hex;
  let out = "";
  let hash = 0x811c9dc5;
  for (let round = 0; out.length < 32; round += 1) {
    for (let at = 0; at < runId.length; at += 1) {
      hash ^= runId.charCodeAt(at) + round;
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    out += hash.toString(16).padStart(8, "0");
  }
  return out.slice(0, 32);
}
