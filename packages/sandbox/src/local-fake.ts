import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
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
} from "./port.ts";

/**
 * A disposable sandbox rooted in a real directory on this machine.
 *
 * Two things about it are real, deliberately: the filesystem and the path
 * resolution. Containment is the property this whole port exists to provide,
 * and a fake that only pretended to resolve paths would let a traversal or a
 * symlink escape survive all the way to `SBX-002`, where it would first be
 * tested against a provider holding real credentials.
 *
 * One thing is simulated, equally deliberately: command execution. Commands are
 * answered from a declared table rather than spawned, so a test is
 * deterministic, needs no toolchain, and cannot be turned into arbitrary code
 * execution by a fixture (INV-018). The policy checks around them — allowlist,
 * timeout, output ceiling — are enforced against the declared behaviour, which
 * is what the workflow above actually branches on.
 */

/** A command this sandbox knows how to answer, and what it does. */
export interface SimulatedProgram {
  readonly exitCode: number;
  readonly output: string;
  /** How long the command claims to take. Checked against the timeout. */
  readonly durationMilliseconds: number;
}

export interface LocalSandboxOptions {
  /** Directory the workspaces are created under. Must already exist. */
  readonly rootDirectory: string;
  /** Answers for `program argument argument`, keyed by the full command line. */
  readonly programs: Readonly<Record<string, SimulatedProgram>>;
  /** Mints workspace and artifact identifiers. Injected to stay reproducible. */
  readonly identifiers: () => string;
}

function digestOf(value: string): string {
  return `sha256:${createHash("sha256").update(value, "utf8").digest("hex")}`;
}

export class LocalSandbox implements Sandbox {
  readonly #root: string;
  readonly #programs: Readonly<Record<string, SimulatedProgram>>;
  readonly #identifiers: () => string;
  readonly #audits = new Map<string, AuditEntry[]>();
  readonly #disposed = new Set<string>();

  constructor(options: LocalSandboxOptions) {
    this.#root = path.resolve(options.rootDirectory);
    this.#programs = options.programs;
    this.#identifiers = options.identifiers;
  }

  async create(request: WorkspaceRequest): Promise<Workspace> {
    const workspaceId = this.#identifiers();
    const directory = path.join(this.#root, workspaceId);
    fs.mkdirSync(directory, { recursive: true });
    this.#audits.set(workspaceId, []);

    const workspace: Workspace = Object.freeze({
      workspaceId,
      runId: request.runId,
      projectId: request.projectId,
      policy: Object.freeze({ ...request.policy }),
    });
    this.#record(workspace, {
      operation: "create",
      detail: request.runId,
      outcome: "allowed",
      failureCode: null,
    });
    return workspace;
  }

  async writeFile(
    workspace: Workspace,
    request: WriteFileRequest,
  ): Promise<WriteFileResult> {
    this.#assertUsable(workspace);
    const sizeBytes = Buffer.byteLength(request.contents, "utf8");
    if (sizeBytes > workspace.policy.maximumFileBytes) {
      this.#refuse(
        workspace,
        "write",
        request.projectRelativePath,
        "FILE_LIMIT_EXCEEDED",
      );
    }

    const target = this.#resolve(
      workspace,
      request.projectRelativePath,
      "write",
    );
    const existed = fs.existsSync(target);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, request.contents, "utf8");

    // Resolved again after writing. A path can become an escape between the
    // check and the write if a component is a link, and the only safe answer to
    // discovering that is to remove what was written.
    const confirmed = this.#realPathInside(workspace, target);
    if (!confirmed) {
      fs.rmSync(target, { force: true });
      this.#refuse(
        workspace,
        "write",
        request.projectRelativePath,
        "PATH_OUTSIDE_WORKSPACE",
      );
    }

    this.#record(workspace, {
      operation: "write",
      detail: request.projectRelativePath,
      outcome: "allowed",
      failureCode: null,
    });
    return Object.freeze({
      projectRelativePath: request.projectRelativePath,
      operation: existed ? ("updated" as const) : ("created" as const),
      contentDigest: digestOf(request.contents),
      sizeBytes,
    });
  }

  async runCommand(
    workspace: Workspace,
    request: RunCommandRequest,
  ): Promise<RunCommandResult> {
    this.#assertUsable(workspace);
    // The working directory is resolved even though nothing is spawned, so a
    // fixture cannot describe a command that runs outside the workspace.
    this.#resolve(workspace, request.workingDirectory, "command");

    if (!workspace.policy.allowedPrograms.includes(request.program)) {
      this.#refuse(
        workspace,
        "command",
        request.program,
        "PROGRAM_NOT_ALLOWED",
      );
    }

    const line = [request.program, ...request.commandArguments].join(" ");
    const commandDigest = digestOf(line);
    const simulated = this.#programs[line];
    if (simulated === undefined) {
      this.#refuse(workspace, "command", request.program, "NOT_FOUND");
    }

    if (
      simulated.durationMilliseconds >
      workspace.policy.commandTimeoutMilliseconds
    ) {
      // A timeout is a kill, not a failure: nothing is known about what the
      // command had already done, so it cannot report an exit status.
      this.#record(workspace, {
        operation: "command",
        detail: request.program,
        outcome: "refused",
        failureCode: "COMMAND_TIMED_OUT",
      });
      return Object.freeze({
        commandDigest,
        outcome: "killed" as const,
        exitCode: null,
        durationMilliseconds: workspace.policy.commandTimeoutMilliseconds,
        outputDigest: null,
      });
    }

    const outputBytes = Buffer.byteLength(simulated.output, "utf8");
    if (outputBytes > workspace.policy.maximumOutputBytes) {
      this.#record(workspace, {
        operation: "command",
        detail: request.program,
        outcome: "refused",
        failureCode: "OUTPUT_LIMIT_EXCEEDED",
      });
      return Object.freeze({
        commandDigest,
        outcome: "killed" as const,
        exitCode: null,
        durationMilliseconds: simulated.durationMilliseconds,
        // Deliberately absent. Recording a digest of output that was truncated
        // would attach provenance to something nobody has.
        outputDigest: null,
      });
    }

    this.#record(workspace, {
      operation: "command",
      detail: request.program,
      outcome: "allowed",
      failureCode: null,
    });
    return Object.freeze({
      commandDigest,
      outcome:
        simulated.exitCode === 0 ? ("succeeded" as const) : ("failed" as const),
      exitCode: simulated.exitCode,
      durationMilliseconds: simulated.durationMilliseconds,
      outputDigest: digestOf(simulated.output),
    });
  }

  async recordArtifact(
    workspace: Workspace,
    projectRelativePath: string,
    kind: ArtifactRecord["kind"],
    sourceCommit: string,
  ): Promise<ArtifactRecord> {
    this.#assertUsable(workspace);
    const target = this.#resolve(workspace, projectRelativePath, "artifact");
    if (!fs.existsSync(target)) {
      this.#refuse(workspace, "artifact", projectRelativePath, "NOT_FOUND");
    }
    const contents = fs.readFileSync(target, "utf8");

    this.#record(workspace, {
      operation: "artifact",
      detail: projectRelativePath,
      outcome: "allowed",
      failureCode: null,
    });
    return Object.freeze({
      artifactId: this.#identifiers(),
      kind,
      contentDigest: digestOf(contents),
      sizeBytes: Buffer.byteLength(contents, "utf8"),
      sourceCommit,
    });
  }

  async dispose(workspace: Workspace): Promise<void> {
    const directory = path.join(this.#root, workspace.workspaceId);
    // Never follows a link out of the workspace: only the directory this
    // sandbox created is removed, and only if it is still where it was put.
    if (fs.existsSync(directory)) {
      fs.rmSync(directory, { recursive: true, force: true });
    }
    this.#record(workspace, {
      operation: "dispose",
      detail: workspace.runId,
      outcome: "allowed",
      failureCode: null,
    });
    this.#disposed.add(workspace.workspaceId);
  }

  audit(workspace: Workspace): readonly AuditEntry[] {
    return Object.freeze([...(this.#audits.get(workspace.workspaceId) ?? [])]);
  }

  #assertUsable(workspace: Workspace): void {
    if (this.#disposed.has(workspace.workspaceId)) {
      // A handle outlives the workspace it names. Using one after disposal is
      // how state from a finished run leaks into the next one.
      throw new SandboxError(
        "WORKSPACE_DISPOSED",
        "The workspace has been disposed.",
      );
    }
  }

  /**
   * Turns a project-relative path into an absolute one inside the workspace, or
   * refuses.
   *
   * Both forms are checked. The lexical check rejects traversal and absolute
   * paths before anything touches the disk; the real-path check rejects a
   * symlink whose target is outside, which no amount of string handling can
   * detect.
   */
  #resolve(
    workspace: Workspace,
    projectRelativePath: string,
    operation: AuditEntry["operation"],
  ): string {
    const directory = path.join(this.#root, workspace.workspaceId);
    const candidate = path.resolve(directory, projectRelativePath);
    const inside =
      candidate === directory || candidate.startsWith(directory + path.sep);

    if (!inside || path.isAbsolute(projectRelativePath)) {
      this.#refuse(
        workspace,
        operation,
        projectRelativePath,
        "PATH_OUTSIDE_WORKSPACE",
      );
    }
    if (
      fs.existsSync(candidate) &&
      !this.#realPathInside(workspace, candidate)
    ) {
      this.#refuse(
        workspace,
        operation,
        projectRelativePath,
        "PATH_OUTSIDE_WORKSPACE",
      );
    }
    return candidate;
  }

  #realPathInside(workspace: Workspace, candidate: string): boolean {
    const directory = fs.realpathSync(
      path.join(this.#root, workspace.workspaceId),
    );
    let resolved: string;
    try {
      resolved = fs.realpathSync(candidate);
    } catch {
      // A path that does not exist yet cannot be a link out; its parent was
      // already checked by the caller creating it.
      return true;
    }
    return resolved === directory || resolved.startsWith(directory + path.sep);
  }

  #record(workspace: Workspace, entry: AuditEntry): void {
    const entries = this.#audits.get(workspace.workspaceId);
    if (entries !== undefined) {
      entries.push(Object.freeze(entry));
    }
  }

  #refuse(
    workspace: Workspace,
    operation: AuditEntry["operation"],
    detail: string,
    failureCode: Exclude<AuditEntry["failureCode"], null>,
  ): never {
    this.#record(workspace, {
      operation,
      // The audit records what was attempted, which is a path or a program
      // name, never file contents or command output.
      detail,
      outcome: "refused",
      failureCode,
    });
    throw new SandboxError(failureCode, `The sandbox refused a ${operation}.`);
  }
}
