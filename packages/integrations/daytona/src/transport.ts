import type {
  DaytonaArtifactPlan,
  DaytonaCreatePlan,
  DaytonaDeletePlan,
  DaytonaExecutePlan,
  DaytonaWritePlan,
} from "./plan.ts";

/** A provider result contains no credentials and no unbounded execution log. */
export interface DaytonaCommandResponse {
  readonly exitCode: number | null;
  readonly output: string;
  readonly durationMilliseconds: number;
  readonly timedOut?: boolean;
}

export interface DaytonaFileResponse {
  readonly operation: "created" | "updated";
  readonly contentDigest: string;
  readonly sizeBytes: number;
}

export interface DaytonaArtifactResponse {
  readonly contentDigest: string;
  readonly sizeBytes: number;
}

export interface DaytonaSandboxHandle {
  readonly sandboxId: string;
}

/**
 * The smallest provider-shaped port used by the adapter. A real SDK binding
 * may implement it later; the normal test path uses RecordingDaytonaTransport.
 */
export interface DaytonaTransport {
  create(plan: DaytonaCreatePlan): Promise<DaytonaSandboxHandle>;
  writeFile(
    handle: DaytonaSandboxHandle,
    plan: DaytonaWritePlan,
    contents: string,
  ): Promise<DaytonaFileResponse>;
  execute(
    handle: DaytonaSandboxHandle,
    plan: DaytonaExecutePlan,
  ): Promise<DaytonaCommandResponse>;
  readArtifact(
    handle: DaytonaSandboxHandle,
    plan: DaytonaArtifactPlan,
  ): Promise<DaytonaArtifactResponse | null>;
  delete(handle: DaytonaSandboxHandle, plan: DaytonaDeletePlan): Promise<void>;
}

export interface DaytonaApprovedExecutionContext {
  readonly approvalId: string;
  readonly actorId: string;
  /** A reference to a secret-manager entry, never the credential itself. */
  readonly credentialReference: string;
  readonly planFingerprint: string;
  readonly expiresAt: string;
}

export interface ApprovedDaytonaTransportOptions {
  readonly remote: DaytonaTransport;
  readonly approvedExecution: DaytonaApprovedExecutionContext;
  readonly nowUtc?: () => string;
}

function activeContext(
  context: DaytonaApprovedExecutionContext,
  nowUtc: () => string,
): void {
  if (
    !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(context.approvalId) ||
    !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(context.actorId) ||
    !/^[A-Z][A-Z0-9_]{0,63}$/.test(context.credentialReference) ||
    !/^sha256:[0-9a-f]{64}$/.test(context.planFingerprint)
  ) {
    throw new Error("approved Daytona execution context is malformed");
  }
  const expires = Date.parse(context.expiresAt);
  const now = Date.parse(nowUtc());
  if (!Number.isFinite(expires) || !Number.isFinite(now) || now >= expires) {
    throw new Error("approved Daytona execution context is expired");
  }
}

/**
 * Adds the approval/expiry guard required before a live provider binding can
 * be used. The remote object is injected so this package still has no SDK or
 * network dependency; the caller owns credential lookup and provider binding.
 */
export function createDaytonaLiveTransport(
  options: ApprovedDaytonaTransportOptions,
): DaytonaTransport {
  if (options.remote === undefined || options.approvedExecution === undefined) {
    throw new Error(
      "Daytona live transport requires approved execution context",
    );
  }
  const nowUtc = options.nowUtc ?? (() => new Date().toISOString());
  const check = (): void => activeContext(options.approvedExecution, nowUtc);
  const transport: DaytonaTransport = {
    create: async (plan: DaytonaCreatePlan) => {
      check();
      if (plan.planFingerprint !== options.approvedExecution.planFingerprint) {
        throw new Error("Daytona plan does not match approved fingerprint");
      }
      return options.remote.create(plan);
    },
    writeFile: async (
      handle: DaytonaSandboxHandle,
      plan: DaytonaWritePlan,
      contents: string,
    ) => {
      check();
      return options.remote.writeFile(handle, plan, contents);
    },
    execute: async (handle: DaytonaSandboxHandle, plan: DaytonaExecutePlan) => {
      check();
      return options.remote.execute(handle, plan);
    },
    readArtifact: async (
      handle: DaytonaSandboxHandle,
      plan: DaytonaArtifactPlan,
    ) => {
      check();
      return options.remote.readArtifact(handle, plan);
    },
    delete: async (handle: DaytonaSandboxHandle, plan: DaytonaDeletePlan) => {
      check();
      return options.remote.delete(handle, plan);
    },
  };
  return Object.freeze(transport);
}
