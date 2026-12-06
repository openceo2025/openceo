export { isSandboxError, SandboxError } from "./port.ts";
export type {
  ArtifactRecord,
  AuditEntry,
  RunCommandRequest,
  RunCommandResult,
  Sandbox,
  SandboxFailureCode,
  Workspace,
  WorkspacePolicy,
  WorkspaceRequest,
  WriteFileRequest,
  WriteFileResult,
} from "./port.ts";

export { LocalSandbox } from "./local-fake.ts";
export type { LocalSandboxOptions, SimulatedProgram } from "./local-fake.ts";
