import type {
  BridgeCapability,
  BridgePort,
  RunDescription,
  RunEvent,
  StartRunRequest,
} from "./bridge.ts";
import { relativeInside, shortThoughts } from "./redact.ts";

/**
 * The Mind Atlas bridge, played back from recordings (CO-003).
 *
 * Where no bridge runs — a cloud session, a test, a machine without Claude Code
 * or Codex — the room still needs somebody to answer, so the office can be
 * built and seen. This answers every conversation from a recorded run journal:
 * the same events, in the same order, at the same pace, as the bridge sent
 * them when the run was recorded.
 *
 * It is never the default. The server uses it only when
 * `OPENCEO_COMPANY_BRIDGE=recorded` is set, and the office says on screen that
 * what it shows is a recording (ADR 0050). Nothing here opens a socket or calls
 * a provider.
 *
 * A recording holds only what the office may show (INV-016). What a person or
 * a model wrote — the owner's words, the reply, command lines, command output,
 * file contents, diffs — is not in it. `recordingFrom` is what strips a real
 * journal down to that before it is saved.
 */

export const RECORDING_FORMAT = "openceo.bridge-recording/1";

/** What the reply of every recording says instead of what was really said. */
export const RECORDED_REPLY =
  "（録画の再生です。本物の社員は答えていません。返事の中身は録画していません）";

/** One event of a recorded run, with how long after the start it came. */
export interface RecordedEvent {
  readonly atMs: number;
  readonly kind: string;
  readonly [key: string]: unknown;
}

export interface Recording {
  readonly format: typeof RECORDING_FORMAT;
  /** A short name, used in the run id and nowhere the owner reads it. */
  readonly name: string;
  readonly provider: "claude" | "codex";
  readonly route: string;
  /**
   * Whether this came from a real run on the owner's machine or was written
   * by hand in the shape of one. Written ones are what exists until the owner
   * records real runs (`record-cli.ts`).
   */
  readonly source: "hand-written" | "recorded";
  readonly recordedAt: string | null;
  readonly events: readonly RecordedEvent[];
  readonly final: {
    readonly status: string;
    readonly text: string;
    readonly error: string;
  };
}

// ------------------------------------------------------------- recording

/** A run as the bridge reported it, before anything is stripped. */
export interface RawJournal {
  readonly name: string;
  readonly provider: string;
  readonly route: string;
  /** The run's working directory, so paths inside it can be kept relative. */
  readonly workspace: string | null;
  readonly events: readonly Readonly<Record<string, unknown>>[];
  readonly final: {
    readonly status: string;
    readonly text: string;
    readonly error: string;
  };
  readonly recordedAt: string;
}

/** The longest pause kept between two recorded events. */
const MAX_RECORDED_GAP_MS = 60_000;

const USAGE_KEYS = [
  "inputTokens",
  "outputTokens",
  "totalTokens",
  "lastTurnTokens",
  "cachedInputTokens",
  // What one run used is counted from these too (ADR 0112).
  "cacheWriteInputTokens",
  "numTurns",
];

/**
 * A recording of a real run, holding nothing INV-016 keeps out.
 *
 * Kept: the kind of every event, its timing, lifecycle statuses, a tool's
 * registered name, a path relative to the run's workspace, approval and
 * question identifiers, warning codes, token counts, and the short heading
 * lines of a reasoning summary that the office shows in a bubble.
 *
 * Replaced: the reply, by {@link RECORDED_REPLY}. Dropped: everything else,
 * including any path outside the workspace, every command line and its output,
 * and every field this function does not name.
 */
export function recordingFrom(raw: RawJournal): Recording {
  const provider = raw.provider === "codex" ? "codex" : "claude";
  const events: RecordedEvent[] = [];
  let first: number | null = null;
  let previous = 0;
  let replied = false;
  let reasoning: { at: number; text: string } | null = null;

  const timeOf = (event: Readonly<Record<string, unknown>>): number => {
    const parsed = Date.parse(String(event["createdAt"] ?? ""));
    if (!Number.isFinite(parsed)) return previous;
    first ??= parsed;
    const at = Math.max(previous, parsed - first);
    previous = Math.min(at, previous + MAX_RECORDED_GAP_MS);
    return previous;
  };

  const flushReasoning = (): void => {
    if (!reasoning) return;
    const lines = shortThoughts(reasoning.text);
    if (lines.length > 0) {
      events.push({
        atMs: reasoning.at,
        kind: "reasoning_summary",
        delta: lines.map((line) => `**${line}**\n`).join(""),
      });
    }
    reasoning = null;
  };

  for (const event of raw.events) {
    const kind = typeof event["kind"] === "string" ? event["kind"] : "";
    if (!kind) continue;
    const atMs = timeOf(event);
    if (kind === "reasoning_summary") {
      const delta = typeof event["delta"] === "string" ? event["delta"] : "";
      reasoning ??= { at: atMs, text: "" };
      reasoning.text += delta;
      continue;
    }
    flushReasoning();
    const kept = keptFields(kind, event, raw.workspace);
    if (kept === null) continue;
    if (kind === "message_delta") {
      // One placeholder for the whole reply, where the reply began.
      if (replied) continue;
      replied = true;
    }
    events.push({ atMs, kind, ...kept });
  }
  flushReasoning();

  return {
    format: RECORDING_FORMAT,
    name: safeName(raw.name),
    provider,
    route:
      safeLabel(raw.route) ||
      (provider === "codex" ? "codex-app-server" : "claude-stream-json"),
    source: "recorded",
    recordedAt: raw.recordedAt,
    events,
    final: {
      status: safeLabel(raw.final.status) || "completed",
      text: raw.final.text ? RECORDED_REPLY : "",
      // An error is the provider's text and may quote the prompt (INV-008).
      error: raw.final.error ? "録画された run は失敗で終わりました。" : "",
    },
  };
}

/** The fields one event keeps, or null when the event is dropped whole. */
function keptFields(
  kind: string,
  event: Readonly<Record<string, unknown>>,
  workspace: string | null,
): Record<string, unknown> | null {
  switch (kind) {
    case "lifecycle":
      return { status: safeLabel(event["status"]) };
    case "message_delta":
      return { delta: RECORDED_REPLY };
    case "message_completed":
      return { text: RECORDED_REPLY };
    case "tool_started":
    case "tool_completed": {
      const tool = safeLabel(event["tool"]);
      if (!tool) return {};
      const named = namedPath(event["detail"], workspace);
      return named === null
        ? { tool }
        : { tool, detail: JSON.stringify({ [named.key]: named.path }) };
    }
    case "file_change": {
      const changes = Array.isArray(event["changes"]) ? event["changes"] : [];
      return {
        changes: changes
          .map((one) =>
            relativeInside(
              String((one as Record<string, unknown> | null)?.["path"] ?? ""),
              workspace,
            ),
          )
          .filter((one): one is string => one !== null)
          .map((path) => ({ path })),
      };
    }
    case "command_started":
      // The command line and its directory are content.
      return {};
    case "command_output":
      return null;
    case "usage_updated": {
      const usage = (event["usage"] ?? {}) as Record<string, unknown>;
      const kept: Record<string, unknown> = {};
      for (const key of USAGE_KEYS) {
        if (typeof usage[key] === "number" && Number.isFinite(usage[key])) {
          kept[key] = usage[key];
        }
      }
      if (typeof usage["scope"] === "string") {
        kept["scope"] = safeLabel(usage["scope"]);
      }
      return { usage: kept };
    }
    case "approval_requested":
      return {
        requestId: safeLabel(event["requestId"]),
        toolName: safeLabel(event["toolName"]),
      };
    case "user_input_requested":
      return { requestId: safeLabel(event["requestId"]) };
    case "warning":
      return { code: safeLabel(event["code"]) };
    default:
      // Diagnostics, plans, diffs and the rest: that it happened, nothing more.
      return {};
  }
}

/** A path named in a tool's arguments, relative to the workspace, or null. */
export function pathOfDetail(
  detail: unknown,
  workspace: string | null,
): string | null {
  return namedPath(detail, workspace)?.path ?? null;
}

function namedPath(
  detail: unknown,
  workspace: string | null,
): { key: string; path: string } | null {
  let input: unknown = detail;
  if (typeof detail === "string") {
    try {
      input = JSON.parse(detail) as unknown;
    } catch {
      return null;
    }
  }
  if (!input || typeof input !== "object") return null;
  const fields = input as Record<string, unknown>;
  for (const key of ["file_path", "notebook_path", "path"]) {
    const value = fields[key];
    if (typeof value === "string" && value.trim() !== "") {
      const path = relativeInside(value, workspace);
      return path === null ? null : { key, path };
    }
  }
  return null;
}

function safeLabel(value: unknown): string {
  return typeof value === "string"
    ? value.replace(/[^A-Za-z0-9._:-]/gu, "-").slice(0, 80)
    : "";
}

function safeName(value: string): string {
  return (
    value
      .replace(/[^A-Za-z0-9-]/gu, "-")
      .replace(/-+/gu, "-")
      .replace(/^-|-$/gu, "")
      .slice(0, 40) || "recording"
  );
}

/** Reads a recording from JSON, or null when it is not one. */
export function readRecording(value: unknown): Recording | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (raw["format"] !== RECORDING_FORMAT) return null;
  if (raw["provider"] !== "claude" && raw["provider"] !== "codex") return null;
  if (!Array.isArray(raw["events"])) return null;
  const final = (raw["final"] ?? {}) as Record<string, unknown>;
  const events: RecordedEvent[] = [];
  for (const one of raw["events"] as unknown[]) {
    if (!one || typeof one !== "object") return null;
    const event = one as Record<string, unknown>;
    if (typeof event["kind"] !== "string") return null;
    const atMs = Number(event["atMs"] ?? 0);
    events.push({
      ...event,
      kind: event["kind"],
      atMs: Number.isFinite(atMs) && atMs >= 0 ? atMs : 0,
    });
  }
  return {
    format: RECORDING_FORMAT,
    name: safeName(String(raw["name"] ?? "")),
    provider: raw["provider"],
    route: safeLabel(raw["route"]),
    source: raw["source"] === "recorded" ? "recorded" : "hand-written",
    recordedAt:
      typeof raw["recordedAt"] === "string" ? raw["recordedAt"] : null,
    events,
    final: {
      status: safeLabel(final["status"]) || "completed",
      text: typeof final["text"] === "string" ? final["text"] : "",
      error: typeof final["error"] === "string" ? final["error"] : "",
    },
  };
}

// --------------------------------------------------------------- playback

export interface RecordedBridgeOptions {
  readonly recordings: readonly Recording[];
  /**
   * How fast to play: 1 is the recorded pace, 0 is at once. Tests play at
   * once; the development server plays at the recorded pace so the office has
   * time to show each step.
   */
  readonly pace?: number;
  /** The longest pause between two events while playing. */
  readonly maxGapMs?: number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => Date;
}

interface Playback {
  readonly recording: Recording;
  readonly request: StartRunRequest;
  interrupted: boolean;
  played: boolean;
}

export class RecordedBridge implements BridgePort {
  readonly mode = "recorded" as const;
  /** What each conversation asked for, in order. */
  readonly started: StartRunRequest[] = [];
  /** Every approval the company answered, and how. */
  readonly answered: { runId: string; requestId: string; decision: string }[] =
    [];
  readonly interrupted: string[] = [];
  private readonly recordings: readonly Recording[];
  private readonly pace: number;
  private readonly maxGapMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => Date;
  private readonly runs = new Map<string, Playback>();
  private readonly turns = new Map<string, number>();

  constructor(options: RecordedBridgeOptions) {
    this.recordings = options.recordings;
    this.pace = Math.max(0, options.pace ?? 1);
    this.maxGapMs = options.maxGapMs ?? 1500;
    this.sleep =
      options.sleep ??
      ((ms) => new Promise((done) => setTimeout(done, Math.max(0, ms))));
    this.now = options.now ?? (() => new Date());
  }

  async capabilities(): Promise<readonly BridgeCapability[]> {
    const seen = new Map<string, BridgeCapability>();
    for (const recording of this.recordings) {
      if (seen.has(recording.provider)) continue;
      seen.set(recording.provider, {
        provider: recording.provider,
        route: recording.route,
        available: true,
        reason: "",
      });
    }
    return [...seen.values()];
  }

  async startRun(request: StartRunRequest): Promise<{ runId: string }> {
    const choices = this.recordings.filter(
      (one) => one.provider === request.provider,
    );
    if (choices.length === 0) {
      throw new Error("録画に、この道具の会話がありません。");
    }
    // In turn, per provider, so a second conversation plays the next one.
    const turn = this.turns.get(request.provider) ?? 0;
    this.turns.set(request.provider, turn + 1);
    const recording = choices[turn % choices.length] as Recording;
    this.started.push(request);
    const runId =
      `recorded-${String(this.started.length).padStart(4, "0")}-${recording.name}`.slice(
        0,
        80,
      );
    this.runs.set(runId, {
      recording,
      request,
      interrupted: false,
      played: false,
    });
    return { runId };
  }

  async follow(
    runId: string,
    onEvent: (event: RunEvent) => Promise<void> | void,
    since = 0,
  ): Promise<void> {
    const run = this.runs.get(runId);
    if (!run) throw new Error("その録画の run はありません。");
    let previous = 0;
    let sequence = 0;
    for (const recorded of run.recording.events) {
      if (run.interrupted) break;
      const gap = Math.min(this.maxGapMs, recorded.atMs - previous) * this.pace;
      previous = recorded.atMs;
      if (gap > 0) await this.sleep(gap);
      if (run.interrupted) break;
      sequence += 1;
      if (sequence <= since) continue;
      const { atMs, ...event } = recorded;
      void atMs;
      await onEvent({
        ...event,
        kind: recorded.kind,
        sequence,
        createdAt: this.now().toISOString(),
      });
    }
    run.played = true;
  }

  async describe(runId: string): Promise<RunDescription | null> {
    const run = this.runs.get(runId);
    if (!run) return null;
    const { recording } = run;
    return {
      runId,
      status: run.interrupted ? "interrupted" : recording.final.status,
      route: recording.route,
      text: run.interrupted ? "" : recording.final.text,
      error: run.interrupted ? "" : recording.final.error,
      session: {
        provider: recording.provider,
        threadId: recording.provider === "codex" ? `thread-${runId}` : "",
        sessionId: recording.provider === "claude" ? `session-${runId}` : "",
      },
    };
  }

  async resolveApproval(
    runId: string,
    requestId: string,
    decision: string,
  ): Promise<void> {
    this.answered.push({ runId, requestId, decision });
  }

  async answerQuestion(runId: string, requestId: string): Promise<void> {
    this.answered.push({ runId, requestId, decision: "answered-empty" });
  }

  async interrupt(runId: string): Promise<void> {
    this.interrupted.push(runId);
    const run = this.runs.get(runId);
    if (run) run.interrupted = true;
  }
}
