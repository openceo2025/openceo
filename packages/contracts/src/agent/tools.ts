import { Type } from "@sinclair/typebox";
import type { TObject, TProperties } from "@sinclair/typebox";
import {
  Label,
  NonNegativeInteger,
  ProjectRelativePath,
  Reference,
} from "../schema/primitives.ts";

/**
 * The tools an agent may ask for, and the exact shape of their arguments.
 *
 * Model output is untrusted input (INV-008). A tool call arrives as a proposal:
 * a name the model chose and an object it assembled, possibly from text that a
 * third party wrote into a file the agent was reading. Both are checked against
 * a schema before anything runs, and a name that is not in this registry is not
 * a tool.
 *
 * The contracts live here, beside the event contracts, rather than inside the
 * agent package. They cross a trust boundary, which makes them wire contracts,
 * and putting them here is what lets the agent runtime validate arguments
 * without depending on a schema library of its own (ADR 0007).
 */

function toolArguments<TShape extends TProperties>(
  properties: TShape,
): TObject<TShape> {
  return Type.Object(properties, { additionalProperties: false });
}

/** Read a registered context resource. Never an arbitrary URL or path. */
export const ReadContextArguments = toolArguments({
  resourceKind: Type.Union([
    Type.Literal("mind_atlas_node"),
    Type.Literal("repository_file"),
    Type.Literal("artifact"),
    Type.Literal("work_item"),
  ]),
  resourceRef: Reference,
});

/**
 * Write a file inside the run's workspace.
 *
 * `contents` is bounded, and it is the only tool argument that carries content
 * rather than a reference. The event this produces carries a digest, not the
 * bytes: what an agent wrote belongs to the workspace and the artifact store,
 * not to a stream that reaches a browser.
 */
export const WriteFileArguments = toolArguments({
  projectRelativePath: ProjectRelativePath,
  contents: Type.String({ maxLength: 262144 }),
});

/**
 * Run a command in the workspace.
 *
 * The program is named separately from its arguments so that policy can be
 * expressed over the program alone. A single string would have to be parsed to
 * be checked, and a parser that disagrees with the shell is how an allowlist
 * gets bypassed.
 */
export const RunCommandArguments = toolArguments({
  program: Label,
  commandArguments: Type.Array(Type.String({ maxLength: 4096 }), {
    maxItems: 32,
  }),
});

/** Report that the assigned work is finished, with a stable summary code. */
export const FinishArguments = toolArguments({
  summaryCode: Type.String({
    pattern: "^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$",
    maxLength: 64,
  }),
  filesChanged: NonNegativeInteger,
});

export const AGENT_TOOL_SCHEMAS = {
  read_context: ReadContextArguments,
  write_file: WriteFileArguments,
  run_command: RunCommandArguments,
  finish: FinishArguments,
} as const satisfies Record<string, TObject>;

export type AgentToolName = keyof typeof AGENT_TOOL_SCHEMAS;

export const AGENT_TOOL_NAMES = Object.freeze(
  Object.keys(AGENT_TOOL_SCHEMAS) as AgentToolName[],
);

export function isAgentToolName(value: unknown): value is AgentToolName {
  return typeof value === "string" && Object.hasOwn(AGENT_TOOL_SCHEMAS, value);
}

/**
 * The event types an agent is allowed to cause.
 *
 * `release.published` is absent and must stay absent. It is a fact reported by
 * a publishing provider after it accepted a release; an agent asserting it
 * would let model output stand in for a confirmed external effect, which is the
 * exact substitution INV-001 exists to prevent.
 */
export const AGENT_EMITTABLE_EVENT_TYPES = [
  "context.read",
  "file.written",
  "command.started",
  "command.completed",
] as const;

export type AgentEmittableEventType =
  (typeof AGENT_EMITTABLE_EVENT_TYPES)[number];

export function isAgentEmittableEventType(
  value: unknown,
): value is AgentEmittableEventType {
  return (
    typeof value === "string" &&
    (AGENT_EMITTABLE_EVENT_TYPES as readonly string[]).includes(value)
  );
}
