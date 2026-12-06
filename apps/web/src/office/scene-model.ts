import type { OfficeActivity, OfficeState } from "./projection.ts";

/**
 * What the office looks like, as data.
 *
 * This is the whole decision layer of the office view, kept apart so it can be
 * tested without a canvas, a WebGL context, or a browser. The renderer does
 * nothing but apply what this returns, which means every rule about what the
 * office shows is checked by an ordinary offline test (INV-018).
 *
 * It is also where the accessibility requirement is satisfied rather than
 * bolted on: the textual mirror is produced from the same value as the
 * animation, so the two cannot describe different things.
 */

/** Where the employee stands for a given activity. */
export const STATIONS = ["desk", "shelf", "terminal", "build", "door"] as const;
export type Station = (typeof STATIONS)[number];

export interface ScenePresentation {
  readonly station: Station;
  /** Sprite animation key. `idle` for anything with no motion of its own. */
  readonly animation: string;
  /** Screen-reader text. Never omitted, and never a duplicate of a sprite. */
  readonly announcement: string;
  /** Whether a badge is showing that the run is blocked on a person. */
  readonly waitingBadge: boolean;
}

/**
 * A total map, so a new activity fails to compile until someone decides how it
 * looks. A default would render an unmapped activity as whatever the fallback
 * is, silently.
 */
const PRESENTATION: Readonly<Record<OfficeActivity, ScenePresentation>> = {
  idle: {
    station: "desk",
    animation: "idle",
    announcement: "Idle at the desk",
    waitingBadge: false,
  },
  reading: {
    station: "shelf",
    animation: "reading",
    announcement: "Reading project context",
    waitingBadge: false,
  },
  typing: {
    station: "desk",
    animation: "typing",
    announcement: "Writing code at the desk",
    waitingBadge: false,
  },
  running_command: {
    station: "terminal",
    animation: "terminal",
    announcement: "Running a command",
    waitingBadge: false,
  },
  building: {
    station: "build",
    animation: "building",
    announcement: "Building the project",
    waitingBadge: false,
  },
  waiting_for_approval: {
    station: "desk",
    animation: "idle",
    announcement: "Waiting for your approval",
    waitingBadge: true,
  },
  carrying_artifact: {
    station: "door",
    animation: "carrying",
    announcement: "Carrying a finished artifact",
    waitingBadge: false,
  },
  finished: {
    station: "desk",
    animation: "idle",
    announcement: "Work finished",
    waitingBadge: false,
  },
  failed: {
    station: "desk",
    animation: "idle",
    announcement: "Work failed",
    waitingBadge: false,
  },
  starting: {
    station: "desk",
    animation: "idle",
    announcement: "Starting a piece of work",
    waitingBadge: false,
  },
  thinking: {
    station: "desk",
    animation: "idle",
    announcement: "Thinking before acting",
    waitingBadge: false,
  },
  responding: {
    station: "desk",
    animation: "typing",
    announcement: "Writing an answer",
    waitingBadge: false,
  },
  using_tool: {
    station: "terminal",
    animation: "terminal",
    announcement: "Using a tool",
    waitingBadge: false,
  },
  waiting_for_input: {
    station: "desk",
    animation: "idle",
    announcement: "Waiting for an answer to a question",
    // A question is blocked on a person just as an approval is.
    waitingBadge: true,
  },
  unknown: {
    station: "desk",
    animation: "idle",
    // Says that something happened and that this build cannot name it, rather
    // than describing an activity nobody verified.
    announcement: "Unrecognised activity",
    waitingBadge: false,
  },
};

export interface SceneDirective {
  readonly presentation: ScenePresentation;
  /**
   * Whether motion should be suppressed. Reduced motion is a stated preference,
   * so the scene holds a still frame; the announcement is unchanged, because
   * the information must not depend on the animation.
   */
  readonly motion: boolean;
  /** The textual mirror of everything essential currently on screen. */
  readonly mirror: readonly string[];
}

export interface SceneOptions {
  /** From `prefers-reduced-motion`, read by the caller, never assumed here. */
  readonly prefersReducedMotion: boolean;
}

export function sceneDirectiveFor(
  state: OfficeState,
  options: SceneOptions,
): SceneDirective {
  const presentation = PRESENTATION[state.activity];
  const mirror: string[] = [presentation.announcement];

  if (state.approvalPending !== null) {
    mirror.push("An approval is waiting for you.");
  }
  if (state.replayNeeded) {
    // Being behind is a state the operator must be able to see. Hiding it would
    // make a stale office indistinguishable from an idle one.
    mirror.push("Some activity is missing and is being requested again.");
  }
  if (state.artifacts.length > 0) {
    mirror.push(`Artifacts ready: ${state.artifacts.length}.`);
  }
  if (state.diagnostics.length > 0) {
    mirror.push(`Unreadable updates: ${state.diagnostics.length}.`);
  }

  return Object.freeze({
    presentation,
    motion: !options.prefersReducedMotion,
    mirror: Object.freeze(mirror),
  });
}
