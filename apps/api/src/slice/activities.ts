import type {
  AgentEventSink,
  AgentScript,
  AgentToolEffect,
  AgentToolExecutor,
  FixtureAgentRuntime,
} from "@openceo/agent-runtime";
import type {
  LocalSandbox,
  Workspace,
  WorkspacePolicy,
} from "@openceo/sandbox";
import type {
  ActivityExecution,
  ActivityExecutor,
  ActivityRequest,
  WorkItemRunInput,
} from "@openceo/workflows";

/**
 * Where the workflow's abstract activities become the fake agent and the fake
 * sandbox.
 *
 * This is the only file that knows both. The workflow knows it schedules
 * `execute_agent`; it does not know an agent exists. The agent knows it calls
 * `write_file`; it does not know a sandbox exists. Binding them here is what
 * lets `SBX-002` and `LLM-001` each replace one side without the other
 * noticing (INV-007).
 */

/** The one policy the offline slice runs under. Stated, never defaulted. */
export const SLICE_POLICY: WorkspacePolicy = Object.freeze({
  allowedPrograms: ["pnpm"],
  commandTimeoutMilliseconds: 30000,
  maximumOutputBytes: 65536,
  maximumFileBytes: 262144,
  networkAccess: false,
});

/** A commit the synthetic run pretends to have built from. */
export const SLICE_COMMIT = "0f1e2d3c4b5a69788796a5b4c3d2e1f001234567";

export interface SliceActivityOptions {
  readonly sandbox: LocalSandbox;
  readonly agent: FixtureAgentRuntime;
  readonly agentScripts: Readonly<Record<string, AgentScript>>;
  /** Forces the verification step to fail, for the failure scenario. */
  readonly failVerification?: boolean;
  /** Makes recording the artifact require an approval first. */
  readonly requireArtifactApproval?: boolean;
  readonly approvalId?: string;
  readonly argumentsFingerprint?: string;
}

/**
 * Turns a sandbox result into the facts a tool call produced.
 *
 * The agent never constructs an event: it asks for a tool, the sandbox reports
 * what happened, and the events are derived from that report. An agent that
 * could author its own events would be able to claim work nothing performed,
 * which is the substitution INV-001 exists to prevent.
 */
function toolExecutor(
  sandbox: LocalSandbox,
  workspace: Workspace,
): AgentToolExecutor {
  return {
    invoke: async (tool, toolArguments): Promise<AgentToolEffect> => {
      if (tool === "read_context") {
        return {
          events: [
            {
              eventType: "context.read",
              payload: {
                resourceKind: toolArguments["resourceKind"],
                resourceRef: toolArguments["resourceRef"],
                contentDigest: null,
              },
            },
          ],
        };
      }

      if (tool === "write_file") {
        const written = await sandbox.writeFile(workspace, {
          projectRelativePath: String(toolArguments["projectRelativePath"]),
          contents: String(toolArguments["contents"]),
        });
        return {
          events: [
            {
              eventType: "file.written",
              payload: {
                projectRelativePath: written.projectRelativePath,
                operation: written.operation,
                // The body stays in the workspace. The stream carries the
                // digest, which is enough to prove provenance later.
                contentIncluded: false,
                contentDigest: written.contentDigest,
              },
            },
          ],
        };
      }

      if (tool === "run_command") {
        const commandArguments = (
          toolArguments["commandArguments"] as readonly string[]
        ).map(String);
        const program = String(toolArguments["program"]);
        const result = await sandbox.runCommand(workspace, {
          program,
          commandArguments,
          workingDirectory: ".",
        });
        return {
          events: [
            {
              eventType: "command.started",
              payload: {
                program,
                argumentCount: commandArguments.length,
                commandDigest: result.commandDigest,
                workingDirectory: ".",
              },
            },
            {
              eventType: "command.completed",
              payload: {
                commandDigest: result.commandDigest,
                outcome: result.outcome,
                exitCode: result.exitCode,
                durationMilliseconds: result.durationMilliseconds,
                outputDigest: result.outputDigest,
              },
            },
          ],
        };
      }

      // `finish` never reaches an executor: the agent runtime answers it.
      return { events: [] };
    },
  };
}

export function sliceActivityExecutor(
  options: SliceActivityOptions,
): ActivityExecutor {
  const workspaces = new Map<string, Workspace>();

  return {
    execute: async (
      request: ActivityRequest,
      input: WorkItemRunInput,
    ): Promise<ActivityExecution> => {
      if (request.activity === "provision_sandbox") {
        const workspace = await options.sandbox.create({
          runId: input.runId,
          projectId: input.projectId,
          policy: SLICE_POLICY,
        });
        workspaces.set(input.runId, workspace);
        return { outcome: { kind: "succeeded" }, events: [] };
      }

      const workspace = workspaces.get(input.runId);
      if (workspace === undefined) {
        return {
          outcome: {
            kind: "failed",
            failureCode: "SANDBOX_NOT_PROVISIONED",
            retryable: false,
          },
          events: [],
        };
      }

      if (request.activity === "execute_agent") {
        const events: ActivityExecution["events"][number][] = [];
        const sink: AgentEventSink = {
          emit: (eventType, payload) => {
            events.push({
              eventType,
              source: "sandbox",
              payload: payload as Readonly<Record<string, unknown>>,
            });
          },
        };
        const result = await options.agent.execute(
          {
            runId: input.runId,
            workItemId: input.workItemId,
            correlationId: input.correlationId,
            objective: "Add the office scene skeleton.",
          },
          {
            // Deny by default: `finish` plus exactly the tools this run needs.
            tools: ["read_context", "write_file", "run_command", "finish"],
            maximumToolCalls: 12,
          },
          toolExecutor(options.sandbox, workspace),
          sink,
        );

        return {
          outcome:
            result.outcome === "succeeded"
              ? { kind: "succeeded" }
              : {
                  kind: "failed",
                  failureCode: result.failureCode,
                  retryable: result.retryable,
                },
          events,
        };
      }

      if (request.activity === "verify_build") {
        if (options.failVerification === true) {
          return {
            outcome: {
              kind: "failed",
              failureCode: "BUILD_VERIFICATION_FAILED",
              retryable: false,
            },
            events: [
              {
                eventType: "build.started",
                source: "sandbox",
                payload: { target: "godot:web", sourceCommit: SLICE_COMMIT },
              },
              {
                eventType: "build.completed",
                source: "sandbox",
                payload: {
                  target: "godot:web",
                  outcome: "failed",
                  durationMilliseconds: 1200,
                  logDigest: null,
                },
              },
            ],
          };
        }
        return {
          outcome: { kind: "succeeded" },
          events: [
            {
              eventType: "build.started",
              source: "sandbox",
              payload: { target: "godot:web", sourceCommit: SLICE_COMMIT },
            },
            {
              eventType: "build.completed",
              source: "sandbox",
              payload: {
                target: "godot:web",
                outcome: "succeeded",
                durationMilliseconds: 4200,
                logDigest: null,
              },
            },
          ],
        };
      }

      // record_artifact.
      if (
        options.requireArtifactApproval === true &&
        request.attempt === 1 &&
        options.approvalId !== undefined &&
        options.argumentsFingerprint !== undefined
      ) {
        // The approval is asked for *before* the artifact is recorded, not
        // after. An approval that arrives after the effect has happened is a
        // record, not an authorization (INV-010).
        return {
          outcome: {
            kind: "approval_required",
            approvalId: options.approvalId,
            operation: "artifact.record",
            argumentsFingerprint: options.argumentsFingerprint,
          },
          events: [],
        };
      }

      const artifact = await options.sandbox.recordArtifact(
        workspace,
        "src/office/scene.ts",
        "build",
        SLICE_COMMIT,
      );
      return {
        outcome: { kind: "succeeded" },
        events: [
          {
            eventType: "artifact.produced",
            source: "workflow-worker",
            payload: {
              artifactId: artifact.artifactId,
              kind: artifact.kind,
              contentDigest: artifact.contentDigest,
              sizeBytes: artifact.sizeBytes,
              sourceCommit: artifact.sourceCommit,
            },
          },
        ],
      };
    },
  };
}
