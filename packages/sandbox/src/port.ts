/**
 * The sandbox port.
 *
 * A sandbox is where a run's file and command work happens, isolated from every
 * other run (INV-009). The port describes what the Control Plane needs — a
 * workspace it can open, write in, run declared commands in, take artifacts
 * from, and dispose of — and says nothing about how any provider achieves it.
 * `SBX-002` implements this with Daytona; nothing here may mention it.
 *
 * Every operation is scoped to a workspace handle. There is no ambient "current
 * sandbox": two runs must not be able to reach each other's state by omitting
 * an argument.
 */

/** What a workspace is allowed to do, fixed when it is created. */
export interface WorkspacePolicy {
  /**
   * The programs that may be run, by exact name. An allowlist rather than a
   * denylist: a denylist has to anticipate every way to spell a dangerous
   * command, and it only has to be wrong once.
   */
  readonly allowedPrograms: readonly string[];
  /** Wall-clock ceiling for one command, in milliseconds. */
  readonly commandTimeoutMilliseconds: number;
  /** Largest captured output, in bytes. Beyond this a command is killed. */
  readonly maximumOutputBytes: number;
  /** Largest single file that may be written, in bytes. */
  readonly maximumFileBytes: number;
  /**
   * Whether the workspace may reach the network. `false` everywhere in the
   * offline slice, and stated rather than assumed so an adapter cannot quietly
   * default it the other way.
   */
  readonly networkAccess: false;
}

export interface WorkspaceRequest {
  /** The run this workspace belongs to. One workspace per run, never shared. */
  readonly runId: string;
  readonly projectId: string;
  readonly policy: WorkspacePolicy;
}

export interface Workspace {
  readonly workspaceId: string;
  readonly runId: string;
  readonly projectId: string;
  readonly policy: WorkspacePolicy;
}

export type SandboxFailureCode =
  /** The path left the workspace, by traversal, absolute form, or a link. */
  | "PATH_OUTSIDE_WORKSPACE"
  | "PROGRAM_NOT_ALLOWED"
  | "COMMAND_TIMED_OUT"
  | "OUTPUT_LIMIT_EXCEEDED"
  | "FILE_LIMIT_EXCEEDED"
  | "WORKSPACE_DISPOSED"
  | "NOT_FOUND"
  /** The provider failed; provider details never cross the sandbox port. */
  | "PROVIDER_FAILURE";

export class SandboxError extends Error {
  readonly code: SandboxFailureCode;

  constructor(code: SandboxFailureCode, message: string) {
    super(message);
    this.name = "SandboxError";
    this.code = code;
  }
}

export function isSandboxError(value: unknown): value is SandboxError {
  return value instanceof SandboxError;
}

export interface WriteFileRequest {
  readonly projectRelativePath: string;
  readonly contents: string;
}

export interface WriteFileResult {
  readonly projectRelativePath: string;
  readonly operation: "created" | "updated";
  readonly contentDigest: string;
  readonly sizeBytes: number;
}

export interface RunCommandRequest {
  readonly program: string;
  readonly commandArguments: readonly string[];
  readonly workingDirectory: string;
}

export interface RunCommandResult {
  /** Identifies the command across its started and completed events. */
  readonly commandDigest: string;
  readonly outcome: "succeeded" | "failed" | "killed";
  /** `null` when the command was killed and never returned a status. */
  readonly exitCode: number | null;
  readonly durationMilliseconds: number;
  /** Digest of the captured output. The output itself is never in an event. */
  readonly outputDigest: string | null;
}

/** Immutable metadata about something the run produced. */
export interface ArtifactRecord {
  readonly artifactId: string;
  readonly kind:
    "build" | "report" | "screenshot" | "package" | "source_bundle";
  readonly contentDigest: string;
  readonly sizeBytes: number;
  readonly sourceCommit: string;
}

/** One line of the workspace audit trail. Content never appears in it. */
export interface AuditEntry {
  readonly operation: "create" | "write" | "command" | "artifact" | "dispose";
  readonly detail: string;
  readonly outcome: "allowed" | "refused";
  readonly failureCode: SandboxFailureCode | null;
}

export interface Sandbox {
  create(request: WorkspaceRequest): Promise<Workspace>;
  writeFile(
    workspace: Workspace,
    request: WriteFileRequest,
  ): Promise<WriteFileResult>;
  runCommand(
    workspace: Workspace,
    request: RunCommandRequest,
  ): Promise<RunCommandResult>;
  recordArtifact(
    workspace: Workspace,
    projectRelativePath: string,
    kind: ArtifactRecord["kind"],
    sourceCommit: string,
  ): Promise<ArtifactRecord>;
  /** Removes everything. A disposed workspace must not be usable again. */
  dispose(workspace: Workspace): Promise<void>;
  audit(workspace: Workspace): readonly AuditEntry[];
}
