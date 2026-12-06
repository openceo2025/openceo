import { Buffer } from "node:buffer";
import {
  SandboxError,
  type ArtifactRecord,
  type AuditEntry,
  type RunCommandRequest,
  type RunCommandResult,
  type Sandbox,
  type Workspace,
  type WorkspaceRequest,
  type WriteFileRequest,
  type WriteFileResult,
} from "@openceo/sandbox";
import {
  createDaytonaArtifactPlan,
  createDaytonaCreatePlan,
  createDaytonaDeletePlan,
  createDaytonaExecutePlan,
  createDaytonaWritePlan,
  digest,
  remotePath,
  shellQuote,
  type DaytonaAdapterConfiguration,
} from "./plan.ts";
import type { DaytonaSandboxHandle, DaytonaTransport } from "./transport.ts";

export interface DaytonaSandboxAdapterOptions extends DaytonaAdapterConfiguration {
  readonly transport: DaytonaTransport;
}

interface WorkspaceState {
  readonly workspace: Workspace;
  readonly handle: DaytonaSandboxHandle;
  readonly workspacePath: string;
  readonly auditEntries: AuditEntry[];
  disposed: boolean;
}

function providerFailure(
  state: WorkspaceState | undefined,
  operation: AuditEntry["operation"],
  detail: string,
): never {
  state?.auditEntries.push({
    operation,
    detail,
    outcome: "refused",
    failureCode: "PROVIDER_FAILURE",
  });
  throw new SandboxError("PROVIDER_FAILURE", "The sandbox provider failed.");
}

function safePath(
  state: WorkspaceState,
  path: string,
  operation: AuditEntry["operation"],
): string {
  try {
    return remotePath(state.workspacePath, path);
  } catch {
    state.auditEntries.push({
      operation,
      detail: path,
      outcome: "refused",
      failureCode: "PATH_OUTSIDE_WORKSPACE",
    });
    throw new SandboxError(
      "PATH_OUTSIDE_WORKSPACE",
      "The sandbox refused a path outside the workspace.",
    );
  }
}

export class DaytonaSandboxAdapter implements Sandbox {
  readonly #transport: DaytonaTransport;
  readonly #configuration: DaytonaAdapterConfiguration;
  readonly #states = new Map<string, WorkspaceState>();

  constructor(options: DaytonaSandboxAdapterOptions) {
    if (options.transport === undefined) {
      throw new Error("Daytona adapter requires a transport");
    }
    this.#transport = options.transport;
    this.#configuration = Object.freeze({
      ...(options.image !== undefined ? { image: options.image } : {}),
      ...(options.snapshot !== undefined ? { snapshot: options.snapshot } : {}),
      workspacePath: options.workspacePath ?? "workspace",
      ...(options.createTimeoutSeconds !== undefined
        ? { createTimeoutSeconds: options.createTimeoutSeconds }
        : {}),
      ...(options.autoDeleteIntervalMinutes !== undefined
        ? { autoDeleteIntervalMinutes: options.autoDeleteIntervalMinutes }
        : {}),
    });
  }

  async create(request: WorkspaceRequest): Promise<Workspace> {
    let plan;
    try {
      plan = createDaytonaCreatePlan(request, this.#configuration);
    } catch {
      throw new SandboxError(
        "PROVIDER_FAILURE",
        "The sandbox provider rejected its create plan.",
      );
    }
    let handle: DaytonaSandboxHandle;
    try {
      handle = await this.#transport.create(plan);
    } catch {
      return providerFailure(undefined, "create", request.runId);
    }
    const workspace = Object.freeze({
      workspaceId: handle.sandboxId,
      runId: request.runId,
      projectId: request.projectId,
      policy: Object.freeze({ ...request.policy }),
    });
    const state: WorkspaceState = {
      workspace,
      handle,
      workspacePath: this.#configuration.workspacePath ?? "workspace",
      disposed: false,
      auditEntries: [
        {
          operation: "create",
          detail: request.runId,
          outcome: "allowed",
          failureCode: null,
        },
      ],
    };
    this.#states.set(workspace.workspaceId, state);
    return workspace;
  }

  async writeFile(
    workspace: Workspace,
    request: WriteFileRequest,
  ): Promise<WriteFileResult> {
    const state = this.#state(workspace, "write", request.projectRelativePath);
    const sizeBytes = Buffer.byteLength(request.contents, "utf8");
    if (sizeBytes > workspace.policy.maximumFileBytes) {
      return this.#refuse(
        state,
        "write",
        request.projectRelativePath,
        "FILE_LIMIT_EXCEEDED",
      );
    }
    const path = safePath(state, request.projectRelativePath, "write");
    const plan = createDaytonaWritePlan(
      state.handle.sandboxId,
      path,
      digest(request.contents),
      sizeBytes,
    );
    let result;
    try {
      result = await this.#transport.writeFile(
        state.handle,
        plan,
        request.contents,
      );
    } catch {
      return providerFailure(state, "write", request.projectRelativePath);
    }
    state.auditEntries.push({
      operation: "write",
      detail: request.projectRelativePath,
      outcome: "allowed",
      failureCode: null,
    });
    return Object.freeze({
      ...result,
      projectRelativePath: request.projectRelativePath,
    });
  }

  async runCommand(
    workspace: Workspace,
    request: RunCommandRequest,
  ): Promise<RunCommandResult> {
    const state = this.#state(workspace, "command", request.program);
    if (!workspace.policy.allowedPrograms.includes(request.program)) {
      return this.#refuse(
        state,
        "command",
        request.program,
        "PROGRAM_NOT_ALLOWED",
      );
    }
    const workingDirectory = safePath(
      state,
      request.workingDirectory,
      "command",
    );
    const command = [request.program, ...request.commandArguments]
      .map(shellQuote)
      .join(" ");
    const plan = createDaytonaExecutePlan(
      state.handle.sandboxId,
      command,
      workingDirectory,
      workspace.policy.commandTimeoutMilliseconds,
    );
    let result;
    try {
      result = await this.#transport.execute(state.handle, plan);
    } catch {
      return providerFailure(state, "command", request.program);
    }
    const durationMilliseconds = Math.max(0, result.durationMilliseconds);
    if (
      result.timedOut === true ||
      result.exitCode === null ||
      durationMilliseconds > workspace.policy.commandTimeoutMilliseconds
    ) {
      state.auditEntries.push({
        operation: "command",
        detail: request.program,
        outcome: "refused",
        failureCode: "COMMAND_TIMED_OUT",
      });
      return Object.freeze({
        commandDigest: digest(command),
        outcome: "killed",
        exitCode: null,
        durationMilliseconds: workspace.policy.commandTimeoutMilliseconds,
        outputDigest: null,
      });
    }
    if (
      Buffer.byteLength(result.output, "utf8") >
      workspace.policy.maximumOutputBytes
    ) {
      state.auditEntries.push({
        operation: "command",
        detail: request.program,
        outcome: "refused",
        failureCode: "OUTPUT_LIMIT_EXCEEDED",
      });
      return Object.freeze({
        commandDigest: digest(command),
        outcome: "killed",
        exitCode: null,
        durationMilliseconds,
        outputDigest: null,
      });
    }
    state.auditEntries.push({
      operation: "command",
      detail: request.program,
      outcome: "allowed",
      failureCode: null,
    });
    return Object.freeze({
      commandDigest: digest(command),
      outcome: result.exitCode === 0 ? "succeeded" : "failed",
      exitCode: result.exitCode,
      durationMilliseconds,
      outputDigest: digest(result.output),
    });
  }

  async recordArtifact(
    workspace: Workspace,
    projectRelativePath: string,
    kind: ArtifactRecord["kind"],
    sourceCommit: string,
  ): Promise<ArtifactRecord> {
    const state = this.#state(workspace, "artifact", projectRelativePath);
    const path = safePath(state, projectRelativePath, "artifact");
    const plan = createDaytonaArtifactPlan(
      state.handle.sandboxId,
      path,
      kind,
      sourceCommit,
    );
    let result;
    try {
      result = await this.#transport.readArtifact(state.handle, plan);
    } catch {
      return providerFailure(state, "artifact", projectRelativePath);
    }
    if (result === null) {
      return this.#refuse(state, "artifact", projectRelativePath, "NOT_FOUND");
    }
    state.auditEntries.push({
      operation: "artifact",
      detail: projectRelativePath,
      outcome: "allowed",
      failureCode: null,
    });
    return Object.freeze({
      artifactId: `artifact_${digest(`${workspace.workspaceId}:${path}:${sourceCommit}`).slice(7, 31)}`,
      kind,
      contentDigest: result.contentDigest,
      sizeBytes: result.sizeBytes,
      sourceCommit,
    });
  }

  async dispose(workspace: Workspace): Promise<void> {
    const state = this.#state(workspace, "dispose", workspace.runId);
    const plan = createDaytonaDeletePlan(state.handle.sandboxId);
    try {
      await this.#transport.delete(state.handle, plan);
    } catch {
      return providerFailure(state, "dispose", workspace.runId);
    }
    state.auditEntries.push({
      operation: "dispose",
      detail: workspace.runId,
      outcome: "allowed",
      failureCode: null,
    });
    state.disposed = true;
  }

  audit(workspace: Workspace): readonly AuditEntry[] {
    return Object.freeze([
      ...(this.#states.get(workspace.workspaceId)?.auditEntries ?? []),
    ]);
  }

  #state(
    workspace: Workspace,
    operation: AuditEntry["operation"],
    detail: string,
  ): WorkspaceState {
    const state = this.#states.get(workspace.workspaceId);
    if (state === undefined) {
      throw new SandboxError(
        "NOT_FOUND",
        "The sandbox workspace was not found.",
      );
    }
    if (state.disposed) {
      throw new SandboxError(
        "WORKSPACE_DISPOSED",
        "The workspace has been disposed.",
      );
    }
    if (
      state.workspace.runId !== workspace.runId ||
      state.workspace.projectId !== workspace.projectId
    ) {
      state.auditEntries.push({
        operation,
        detail,
        outcome: "refused",
        failureCode: "NOT_FOUND",
      });
      throw new SandboxError(
        "NOT_FOUND",
        "The sandbox workspace was not found.",
      );
    }
    return state;
  }

  #refuse(
    state: WorkspaceState,
    operation: AuditEntry["operation"],
    detail: string,
    failureCode: Exclude<AuditEntry["failureCode"], null>,
  ): never {
    state.auditEntries.push({
      operation,
      detail,
      outcome: "refused",
      failureCode,
    });
    throw new SandboxError(failureCode, "The sandbox refused the operation.");
  }
}
