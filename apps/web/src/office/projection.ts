import type {
  RuntimeEvent,
  RuntimeEventEnvelope,
  RuntimeEventOf,
} from "@openceo/contracts";
import type { EventDelivery } from "../client/ports.ts";

/**
 * The office projection: a pure reduction from delivered events to what the
 * office should show.
 *
 * Every rule of INV-001 lives here rather than in a scene. The projection never
 * invents activity, never reads a clock, and never starts a timer: an animation
 * that is playing is an animation for a fact that was persisted and delivered.
 * The renderer is downstream of this, and can be replaced without changing a
 * single decision about what is true. It was a Phaser scene once; it is a
 * canvas now, and this file did not have to move (ADR 0036).
 *
 * Being a pure function of the delivered sequence is also what makes it
 * testable against the recorded traces in `fixtures/traces/v1/`: feed the same
 * ordered stream, get the same state, byte for byte.
 */

/**
 * What an employee appears to be doing. Derived from event types, and drawn
 * from a closed set, so a scene can map each one to a presentation exhaustively.
 */
export const OFFICE_ACTIVITIES = [
  "idle",
  "reading",
  "typing",
  "running_command",
  "building",
  "waiting_for_approval",
  "carrying_artifact",
  "finished",
  "failed",
  /** An observed run has begun and has not yet done anything more specific. */
  "starting",
  /** An observed agent is reasoning before it acts or answers. */
  "thinking",
  /** An observed agent is writing its answer. */
  "responding",
  /** An observed agent is using a tool other than a file or a command. */
  "using_tool",
  /** An observed agent has asked a question and is waiting for the answer. */
  "waiting_for_input",
  /** Something happened that this build does not recognise. */
  "unknown",
] as const;

export type OfficeActivity = (typeof OFFICE_ACTIVITIES)[number];

export interface OfficeState {
  readonly runId: string | null;
  readonly activity: OfficeActivity;
  /**
   * The highest contiguous sequence reduced. A consumer resumes from here, and
   * a gap leaves it behind rather than advancing it past something unseen.
   */
  readonly reducedThrough: number;
  /** Sequences delivered ahead of the cursor, so a gap is visible. */
  readonly pendingSequences: readonly number[];
  /** True when a sequence arrived that is not the next one. */
  readonly replayNeeded: boolean;
  /** Events reduced, for a textual mirror and for tests. */
  readonly timeline: readonly TimelineEntry[];
  /** Undecodable or unrecognised deliveries, kept for diagnosis. */
  readonly diagnostics: readonly string[];
  readonly approvalPending: string | null;
  readonly artifacts: readonly string[];
  /**
   * Who the run belongs to, from the last event that said. The office draws
   * one figure per employment, so this is how a delivery finds its figure.
   */
  readonly employmentId: string | null;
}

export interface TimelineEntry {
  readonly sequence: number;
  readonly activity: OfficeActivity;
  /** A short description assembled from envelope fields, never from content. */
  readonly label: string;
  /**
   * Whose doing this was: one model persona working through one paying agency
   * (ADR 0038). Null when the event names nobody, which is how work the
   * Control Plane did on its own behalf reads, and how events recorded before
   * the field existed read.
   */
  readonly employmentId: string | null;
}

/**
 * The activity each known event type puts the office into.
 *
 * A total map over the event vocabulary rather than a lookup with a default.
 * A default would silently render a new event type as whatever the fallback is,
 * and nobody would find out until someone noticed the office was wrong.
 */
const ACTIVITY_BY_EVENT: Readonly<
  Record<
    Exclude<
      RuntimeEvent["eventType"],
      "agent.activity" | "agent.observed" | "agent.stepped"
    >,
    OfficeActivity
  >
> = {
  "context.read": "reading",
  "file.written": "typing",
  "command.started": "running_command",
  "command.completed": "running_command",
  "build.started": "building",
  "build.completed": "building",
  "approval.requested": "waiting_for_approval",
  "approval.resolved": "idle",
  "artifact.produced": "carrying_artifact",
  "release.published": "carrying_artifact",
  "run.completed": "finished",
  "run.failed": "failed",
};

/**
 * What an observed agent's reported activity looks like in the office.
 *
 * Mapped rather than passed through, because the office's poses are its own
 * closed set. Editing is drawn as typing and reading as reading, so an
 * observed run and an executed one look the same when they are doing the same
 * kind of thing (ADR 0044).
 */
const ACTIVITY_BY_OBSERVATION: Readonly<
  Record<
    RuntimeEventOf<"agent.activity">["payload"]["activity"],
    OfficeActivity
  >
> = {
  starting: "starting",
  reasoning: "thinking",
  responding: "responding",
  reading: "reading",
  editing: "typing",
  running_command: "running_command",
  using_tool: "using_tool",
  waiting_for_approval: "waiting_for_approval",
  waiting_for_input: "waiting_for_input",
};

/**
 * A step an observed agent took, as one of the office's poses.
 *
 * The room walks people to a place for each step (ADR 0051); a pose is coarser
 * than a place, so the web counts as reading and an MCP server as a tool.
 */
const ACTIVITY_BY_STEP: Readonly<
  Record<
    RuntimeEventOf<"agent.observed">["payload"]["activity"],
    OfficeActivity
  >
> = {
  thinking: "thinking",
  responding: "responding",
  reading: "reading",
  editing: "typing",
  running_command: "running_command",
  browsing_web: "reading",
  using_mcp: "using_tool",
  using_tool: "using_tool",
  waiting_for_approval: "waiting_for_approval",
  waiting_for_input: "waiting_for_input",
};

function activityFor(event: RuntimeEvent): OfficeActivity {
  if (event.eventType === "agent.activity") {
    return ACTIVITY_BY_OBSERVATION[event.payload.activity];
  }
  if (
    event.eventType === "agent.observed" ||
    event.eventType === "agent.stepped"
  ) {
    return ACTIVITY_BY_STEP[event.payload.activity];
  }
  return ACTIVITY_BY_EVENT[event.eventType];
}

export function initialOfficeState(): OfficeState {
  return Object.freeze({
    runId: null,
    activity: "idle" as const,
    reducedThrough: 0,
    pendingSequences: Object.freeze([]),
    replayNeeded: false,
    timeline: Object.freeze([]),
    diagnostics: Object.freeze([]),
    approvalPending: null,
    artifacts: Object.freeze([]),
    employmentId: null,
  });
}

/**
 * Folds one delivery into the office state.
 *
 * Three delivery rules are enforced here rather than assumed of the transport,
 * because a projection consuming an at-least-once stream is the last place that
 * can enforce them (INV-004):
 *
 * - a sequence at or below the cursor is a duplicate and changes nothing;
 * - a sequence beyond the next one is a gap, which asks for a replay and does
 *   not advance the cursor past what was never seen;
 * - a value that cannot be read becomes a diagnostic, not a crash.
 */
export function reduceOffice(
  state: OfficeState,
  delivery: EventDelivery,
): OfficeState {
  if (delivery.kind === "gap") {
    return Object.freeze({
      ...state,
      replayNeeded: true,
      diagnostics: Object.freeze([
        ...state.diagnostics,
        "stream gap before sequence " + String(delivery.expectedSequence),
      ]),
    });
  }
  if (delivery.kind === "undecodable") {
    return Object.freeze({
      ...state,
      diagnostics: Object.freeze([
        ...state.diagnostics,
        `undecodable: ${delivery.diagnostic.reason}`,
      ]),
    });
  }

  const envelope: RuntimeEventEnvelope =
    delivery.kind === "event" ? delivery.event : delivery.envelope;

  if (envelope.sequence <= state.reducedThrough) {
    // A duplicate. At-least-once delivery makes this normal traffic, and the
    // only correct response is to do nothing at all.
    return state;
  }
  if (envelope.sequence > state.reducedThrough + 1) {
    return Object.freeze({
      ...state,
      runId: state.runId ?? envelope.aggregateId,
      replayNeeded: true,
      pendingSequences: Object.freeze([
        ...state.pendingSequences,
        envelope.sequence,
      ]),
      diagnostics: Object.freeze([
        ...state.diagnostics,
        `gap before sequence ${envelope.sequence}`,
      ]),
    });
  }

  if (delivery.kind === "unknown_type") {
    // Neutral, not invisible. The office shows that the run did something,
    // which is honest, instead of guessing what.
    return Object.freeze({
      ...state,
      runId: state.runId ?? envelope.aggregateId,
      employmentId: envelope.employmentId ?? state.employmentId,
      activity: "unknown" as const,
      reducedThrough: envelope.sequence,
      timeline: Object.freeze([
        ...state.timeline,
        {
          sequence: envelope.sequence,
          activity: "unknown" as const,
          label: "Unrecognised activity",
          employmentId: envelope.employmentId ?? null,
        },
      ]),
      diagnostics: Object.freeze([
        ...state.diagnostics,
        `unknown event type at sequence ${envelope.sequence}`,
      ]),
    });
  }

  const event = delivery.event;
  const activity = activityFor(event);

  return Object.freeze({
    ...state,
    runId: state.runId ?? event.aggregateId,
    employmentId: event.employmentId ?? state.employmentId,
    activity,
    reducedThrough: event.sequence,
    timeline: Object.freeze([
      ...state.timeline,
      {
        sequence: event.sequence,
        activity,
        label: labelFor(event),
        employmentId: event.employmentId ?? null,
      },
    ]),
    approvalPending: approvalAfter(state.approvalPending, event),
    artifacts:
      event.eventType === "artifact.produced"
        ? Object.freeze([...state.artifacts, event.payload.artifactId])
        : state.artifacts,
  });
}

export function reduceOfficeAll(
  state: OfficeState,
  deliveries: readonly EventDelivery[],
): OfficeState {
  return deliveries.reduce(reduceOffice, state);
}

function approvalAfter(
  current: string | null,
  event: RuntimeEvent,
): string | null {
  if (event.eventType === "approval.requested") {
    return event.payload.approvalId;
  }
  if (
    event.eventType === "approval.resolved" &&
    current === event.payload.approvalId
  ) {
    return null;
  }
  return current;
}

/**
 * A short description of an event, assembled from fields the contract bounds.
 *
 * Never from a payload's free content and never from anything a model wrote:
 * a label is rendered in a browser, and an event stream is not a trusted
 * source of display text (INV-016).
 */
function labelFor(event: RuntimeEvent): string {
  switch (event.eventType) {
    case "context.read":
      return `Read ${event.payload.resourceKind}`;
    case "file.written":
      return `${capitalize(event.payload.operation)} ${event.payload.projectRelativePath}`;
    case "command.started":
      return `Started ${event.payload.program}`;
    case "command.completed":
      return `Command ${event.payload.outcome}`;
    case "build.started":
      return `Building ${event.payload.target}`;
    case "build.completed":
      return `Build ${event.payload.outcome}`;
    case "approval.requested":
      return `Approval needed: ${event.payload.operation}`;
    case "approval.resolved":
      return `Approval ${event.payload.resolution}`;
    case "artifact.produced":
      return `Produced a ${event.payload.kind} artifact`;
    case "release.published":
      return `Published to ${event.payload.channel}`;
    case "run.completed":
      return "Run completed";
    case "run.failed":
      return `Run failed: ${event.payload.failureCode}`;
    case "agent.activity":
      return event.payload.tool === null
        ? `Observed: ${event.payload.activity}`
        : `Observed: ${event.payload.activity} (${event.payload.tool})`;
    case "agent.observed":
    case "agent.stepped":
      // The thought is model text and the path is a reference: neither is a
      // label. The tool's registered name is.
      return event.payload.tool === null
        ? `Observed: ${event.payload.activity}`
        : `Observed: ${event.payload.activity} (${event.payload.tool})`;
  }
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}
