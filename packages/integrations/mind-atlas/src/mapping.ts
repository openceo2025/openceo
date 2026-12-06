import type { ObservedEmployment } from "./port.ts";

/**
 * Mind Atlas runs, translated into OpenCEO runtime events.
 *
 * What survives the translation is the kind of work and who did it. What does
 * not is everything a person or a model wrote: prompts, answers, reasoning,
 * command lines, command output, diffs, and file contents never leave this
 * file (INV-016). A tool's registered name survives because it is a name, not
 * an argument.
 *
 * Consecutive events that mean the same thing collapse into one. A single
 * Mind Atlas answer is dozens of `message_delta` frames; the office needs to
 * know once that somebody started writing, not fifty-four times.
 *
 * Everything here is pure and deterministic: replaying a run from its first
 * event produces the same envelopes with the same identifiers and sequences,
 * which is what lets a reconnection deduplicate against what was already
 * delivered (INV-004).
 */

type Observed =
  | "starting"
  | "reasoning"
  | "responding"
  | "reading"
  | "editing"
  | "running_command"
  | "using_tool"
  | "waiting_for_approval"
  | "waiting_for_input";

/** The fields of a manifest this file reads, read defensively. */
export interface RunManifest {
  readonly runId: string;
  readonly provider: string;
  readonly status: string;
  readonly model: string;
  readonly effort: string;
  readonly authMode: string;
  readonly requestNodeId: string;
  readonly createdAt: string;
  readonly completedAt: string;
}

export function readManifest(
  value: Readonly<Record<string, unknown>>,
): RunManifest | null {
  const text = (key: string): string =>
    typeof value[key] === "string" ? (value[key] as string) : "";
  const runId = text("runId");
  if (!OPAQUE_ID.test(runId)) return null;
  return {
    runId,
    provider: text("provider"),
    status: text("status"),
    model: text("model"),
    effort: text("effort"),
    authMode: text("authMode"),
    requestNodeId: text("requestNodeId"),
    createdAt: text("createdAt"),
    completedAt: text("completedAt"),
  };
}

/** Statuses after which a run can never emit another event. */
export const TERMINAL_STATUSES: ReadonlySet<string> = new Set([
  "completed",
  "failed",
  "interrupted",
]);

/**
 * Handed to the native Codex or Claude application. Somebody is working on it,
 * but not here and not observably, so the office does not draw it as work in
 * progress (ADR 0044).
 */
export const HANDED_OFF_STATUSES: ReadonlySet<string> = new Set([
  "native_owned",
  "transferring",
  "reconciliation_required",
]);

const OPAQUE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;
const LABEL_LIMIT = 200;

/**
 * The source position given to a run's ending when Mind Atlas's closing frame,
 * not an event in its journal, is what ended it. Mind Atlas numbers events from
 * one, so zero can only ever mean that frame, and a replay derives the same
 * identifier from it.
 */
const END_OF_RUN = 0;

/**
 * Who a run belongs to: one model, through one way of paying for it.
 *
 * The plan is not guessed. Mind Atlas records `subscription` or `api` for
 * Claude and nothing for Codex, so a Claude subscription is not called "Pro"
 * or "Max" and a Codex run is not assigned to ChatGPT Plus (ADR 0044).
 */
export function employmentOf(manifest: RunManifest): ObservedEmployment {
  const provider = sanitise(manifest.provider) || "unknown";
  const authMode = sanitise(manifest.authMode);
  // Empty when Mind Atlas recorded no model: the provider's default ran, and
  // which one that was is not something this overlay can know.
  const model = sanitise(manifest.model);
  return {
    employmentId:
      `ma.${provider}.${authMode || "unrecorded"}.${model || "unrecorded-model"}`.slice(
        0,
        128,
      ),
    provider,
    authMode,
    model,
    effort: sanitise(manifest.effort),
  };
}

function sanitise(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 60);
}

/** One wire envelope, ready for `decodeRuntimeEvent`. */
export type WireEnvelope = Readonly<Record<string, unknown>>;

/**
 * The translation of one run, held for as long as the run is followed.
 *
 * It keeps the last activity it reported, so repeats collapse, and the next
 * sequence to assign, so a reconnection continues rather than restarts.
 */
export class RunTranslation {
  readonly #manifest: RunManifest;
  readonly #employment: ObservedEmployment;
  #sequence = 0;
  #last: string | null = null;
  #finished = false;
  /** The highest Mind Atlas sequence read, for resuming. */
  sourceCursor = 0;

  constructor(manifest: RunManifest) {
    this.#manifest = manifest;
    this.#employment = employmentOf(manifest);
  }

  get employment(): ObservedEmployment {
    return this.#employment;
  }

  get finished(): boolean {
    return this.#finished;
  }

  /** Translates one Mind Atlas run event into zero or one envelope. */
  translate(event: Readonly<Record<string, unknown>>): WireEnvelope | null {
    const sequence =
      typeof event["sequence"] === "number" ? event["sequence"] : 0;
    if (sequence <= this.sourceCursor) return null;
    this.sourceCursor = sequence;
    if (this.#finished) return null;

    const kind = typeof event["kind"] === "string" ? event["kind"] : "";
    const at = typeof event["createdAt"] === "string" ? event["createdAt"] : "";

    if (kind === "lifecycle") {
      const status = typeof event["status"] === "string" ? event["status"] : "";
      if (TERMINAL_STATUSES.has(status)) {
        this.#finished = true;
        return this.#terminal(status, sequence, at);
      }
      if (status === "starting" || status === "running") {
        return this.#activity("starting", null, sequence, at);
      }
      if (status === "waiting_for_approval") {
        return this.#activity("waiting_for_approval", null, sequence, at);
      }
      return null;
    }

    const observed = observedFrom(kind, event);
    if (observed === null) return null;
    return this.#activity(observed.activity, observed.tool, sequence, at);
  }

  /**
   * Ends a run that Mind Atlas says has ended, when its journal never did.
   *
   * Some runs reach a terminal status in their manifest without a terminal
   * lifecycle event in their journal. The stream's closing frame states that
   * status outright, so it is what finishes the run here, rather than leaving
   * somebody drawn as busy with work that stopped long ago.
   */
  finish(status: string): WireEnvelope | null {
    if (this.#finished || !TERMINAL_STATUSES.has(status)) return null;
    this.#finished = true;
    const at = this.#manifest.completedAt || this.#manifest.createdAt;
    return this.#terminal(status, END_OF_RUN, at);
  }

  #activity(
    activity: Observed,
    tool: string | null,
    sourceSequence: number,
    at: string,
  ): WireEnvelope | null {
    const key = `${activity}|${tool ?? ""}`;
    if (key === this.#last) return null;
    this.#last = key;
    return this.#envelope("agent.activity", sourceSequence, at, {
      activity,
      tool,
    });
  }

  #terminal(status: string, sourceSequence: number, at: string): WireEnvelope {
    const workItemId = OPAQUE_ID.test(this.#manifest.requestNodeId)
      ? this.#manifest.requestNodeId
      : `ma-run:${this.#manifest.runId}`;
    if (status === "completed") {
      return this.#envelope("run.completed", sourceSequence, at, {
        workItemId,
        attempt: 1,
        durationMilliseconds: durationOf(this.#manifest, at),
      });
    }
    return this.#envelope("run.failed", sourceSequence, at, {
      workItemId,
      attempt: 1,
      failureCode:
        status === "interrupted" ? "AGENT_RUN_INTERRUPTED" : "AGENT_RUN_FAILED",
      // Retrying is a decision for the person in Mind Atlas, not a claim this
      // overlay can make.
      retryable: false,
    });
  }

  #envelope(
    eventType: string,
    sourceSequence: number,
    at: string,
    payload: Readonly<Record<string, unknown>>,
  ): WireEnvelope {
    this.#sequence += 1;
    const runId = this.#manifest.runId;
    const when = canonicalTime(at) ?? canonicalTime(this.#manifest.createdAt);
    return {
      schemaVersion: 1,
      // Derived from the Mind Atlas event, so a replay of the same run yields
      // the same identifier and deduplicates instead of counting twice.
      eventId: `ma:${runId}:${String(sourceSequence)}`,
      eventType,
      aggregateType: "run",
      aggregateId: runId,
      sequence: this.#sequence,
      occurredAt: when,
      recordedAt: when,
      correlationId: `ma-run:${runId}`,
      causationId: `ma-event:${runId}:${String(sourceSequence)}`,
      traceId: traceOf(runId),
      source: "agent-runtime",
      employmentId: this.#employment.employmentId,
      visibility: "user",
      payload,
    };
  }
}

/** The activity a non-lifecycle Mind Atlas event reports, if any. */
function observedFrom(
  kind: string,
  event: Readonly<Record<string, unknown>>,
): { activity: Observed; tool: string | null } | null {
  switch (kind) {
    case "message_delta":
    case "message_completed":
      return { activity: "responding", tool: null };
    case "reasoning_summary":
      return { activity: "reasoning", tool: null };
    case "command_started":
      return { activity: "running_command", tool: null };
    case "file_change":
      return { activity: "editing", tool: null };
    case "approval_requested":
      return {
        activity: "waiting_for_approval",
        tool: labelOf(event["toolName"]),
      };
    case "user_input_requested":
      return { activity: "waiting_for_input", tool: null };
    case "tool_started": {
      const tool = labelOf(event["tool"]);
      return { activity: toolActivity(tool), tool };
    }
    default:
      // Output chunks, usage, diffs, plans, warnings, retries, diagnostics,
      // and completions of things already reported: nothing new to draw.
      return null;
  }
}

const READING_TOOLS = new Set([
  "Read",
  "Grep",
  "Glob",
  "LS",
  "NotebookRead",
  "WebFetch",
  "WebSearch",
  "web_search",
]);
const EDITING_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const COMMAND_TOOLS = new Set(["Bash", "PowerShell"]);

function toolActivity(tool: string | null): Observed {
  if (tool === null) return "using_tool";
  if (READING_TOOLS.has(tool)) return "reading";
  if (EDITING_TOOLS.has(tool)) return "editing";
  if (COMMAND_TOOLS.has(tool)) return "running_command";
  if (tool === "AskUserQuestion") return "waiting_for_input";
  return "using_tool";
}

function labelOf(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed.slice(0, LABEL_LIMIT);
}

function canonicalTime(value: string): string {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed)
    ? new Date(parsed).toISOString()
    : "1970-01-01T00:00:00.000Z";
}

function durationOf(manifest: RunManifest, at: string): number {
  const start = Date.parse(manifest.createdAt);
  const end = Date.parse(manifest.completedAt || at);
  return Number.isFinite(start) && Number.isFinite(end) && end >= start
    ? Math.floor(end - start)
    : 0;
}

/**
 * A trace identifier for a run.
 *
 * A Mind Atlas run identifier is a UUID, which is already thirty-two hex digits
 * once its hyphens are gone. Anything else is folded to the same width so the
 * envelope still validates without inventing a random value.
 */
function traceOf(runId: string): string {
  const hex = runId.replace(/-/g, "").toLowerCase();
  if (/^[0-9a-f]{32}$/.test(hex)) return hex;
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
