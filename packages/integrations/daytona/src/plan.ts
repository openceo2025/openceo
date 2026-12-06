import { createHash } from "node:crypto";
import type { WorkspacePolicy } from "@openceo/sandbox";

/** Verified against the official Daytona TypeScript SDK listing on 2026-08-14. */
export const DAYTONA_VERIFIED_SDK_VERSION = "0.202.0" as const;
export const DAYTONA_API_URL = "https://app.daytona.io/api" as const;

export interface DaytonaCreatePlan {
  readonly provider: "daytona";
  readonly providerSdkVersion: typeof DAYTONA_VERIFIED_SDK_VERSION;
  readonly apiUrl: typeof DAYTONA_API_URL;
  readonly operation: "create";
  readonly sandboxName: string;
  readonly image?: string;
  readonly snapshot?: string;
  readonly workspacePath: string;
  readonly timeoutSeconds: number;
  readonly networkBlockAll: true;
  readonly ephemeral: true;
  readonly autoDeleteIntervalMinutes: number;
  readonly labels: Readonly<Record<string, string>>;
  readonly planFingerprint: string;
}

export interface DaytonaWritePlan {
  readonly provider: "daytona";
  readonly providerSdkVersion: typeof DAYTONA_VERIFIED_SDK_VERSION;
  readonly operation: "write_file";
  readonly sandboxId: string;
  readonly path: string;
  readonly contentDigest: string;
  readonly sizeBytes: number;
  readonly planFingerprint: string;
}

export interface DaytonaExecutePlan {
  readonly provider: "daytona";
  readonly providerSdkVersion: typeof DAYTONA_VERIFIED_SDK_VERSION;
  readonly operation: "execute_command";
  readonly sandboxId: string;
  readonly command: string;
  readonly workingDirectory: string;
  readonly timeoutSeconds: number;
  readonly planFingerprint: string;
}

export interface DaytonaArtifactPlan {
  readonly provider: "daytona";
  readonly providerSdkVersion: typeof DAYTONA_VERIFIED_SDK_VERSION;
  readonly operation: "read_artifact";
  readonly sandboxId: string;
  readonly path: string;
  readonly kind:
    "build" | "report" | "screenshot" | "package" | "source_bundle";
  readonly sourceCommit: string;
  readonly planFingerprint: string;
}

export interface DaytonaDeletePlan {
  readonly provider: "daytona";
  readonly providerSdkVersion: typeof DAYTONA_VERIFIED_SDK_VERSION;
  readonly operation: "delete";
  readonly sandboxId: string;
  readonly wait: true;
  readonly planFingerprint: string;
}

export type DaytonaPlan =
  | DaytonaCreatePlan
  | DaytonaWritePlan
  | DaytonaExecutePlan
  | DaytonaArtifactPlan
  | DaytonaDeletePlan;

export interface DaytonaAdapterConfiguration {
  readonly image?: string;
  readonly snapshot?: string;
  readonly workspacePath?: string;
  readonly createTimeoutSeconds?: number;
  readonly autoDeleteIntervalMinutes?: number;
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableJson).join(",")}]`;
  }
  if (typeof value !== "object" || value === null) {
    return JSON.stringify(value);
  }
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`)
    .join(",")}}`;
}

export function digest(value: string): string {
  return `sha256:${createHash("sha256").update(value, "utf8").digest("hex")}`;
}

export function fingerprintPlan(
  plan: Omit<DaytonaPlan, "planFingerprint">,
): string {
  return digest(stableJson(plan));
}

function withFingerprint<T extends Omit<DaytonaPlan, "planFingerprint">>(
  plan: T,
): T & { readonly planFingerprint: string } {
  return Object.freeze({ ...plan, planFingerprint: fingerprintPlan(plan) });
}

function positiveInteger(value: number, field: string): number {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(`${field} must be a positive integer`);
  }
  return value;
}

function nonNegativeInteger(value: number, field: string): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${field} must be a non-negative integer`);
  }
  return value;
}

function safeSegment(value: string, field: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value)) {
    throw new Error(`${field} has an invalid identity shape`);
  }
  return value;
}

function safeRemotePath(value: string): string {
  if (
    value.length === 0 ||
    value.includes("\\") ||
    value.startsWith("/") ||
    /^[A-Za-z]:\//.test(value) ||
    value.split("/").some((part) => part === "..")
  ) {
    throw new Error("remote path must be relative and contained");
  }
  const normalized = value
    .split("/")
    .filter((part) => part.length > 0 && part !== ".")
    .join("/");
  if (normalized.length === 0) {
    throw new Error("remote path must name a file or directory");
  }
  return normalized;
}

export function createDaytonaCreatePlan(
  request: {
    readonly runId: string;
    readonly projectId: string;
    readonly policy: WorkspacePolicy;
  },
  configuration: DaytonaAdapterConfiguration,
): DaytonaCreatePlan {
  if (request.policy.networkAccess !== false) {
    throw new Error("Daytona adapter requires networkAccess=false");
  }
  const image = configuration.image;
  const snapshot = configuration.snapshot;
  if ((image === undefined) === (snapshot === undefined)) {
    throw new Error("configure exactly one Daytona image or snapshot");
  }
  const workspacePath = configuration.workspacePath ?? "workspace";
  const common = {
    provider: "daytona" as const,
    providerSdkVersion: DAYTONA_VERIFIED_SDK_VERSION,
    apiUrl: DAYTONA_API_URL,
    operation: "create" as const,
    sandboxName: `openceo-${safeSegment(request.runId, "runId")}`,
    workspacePath: safeRemotePath(workspacePath),
    timeoutSeconds: positiveInteger(
      configuration.createTimeoutSeconds ?? 60,
      "createTimeoutSeconds",
    ),
    networkBlockAll: true as const,
    ephemeral: true as const,
    autoDeleteIntervalMinutes: positiveInteger(
      configuration.autoDeleteIntervalMinutes ?? 60,
      "autoDeleteIntervalMinutes",
    ),
    labels: Object.freeze({
      "openceo.run_id": safeSegment(request.runId, "runId"),
      "openceo.project_id": safeSegment(request.projectId, "projectId"),
    }),
  };
  if (image !== undefined) {
    return withFingerprint({ ...common, image });
  }
  return withFingerprint({ ...common, snapshot: snapshot as string });
}

export function createDaytonaWritePlan(
  sandboxId: string,
  projectRelativePath: string,
  contentDigest: string,
  sizeBytes: number,
): DaytonaWritePlan {
  const plan = {
    provider: "daytona" as const,
    providerSdkVersion: DAYTONA_VERIFIED_SDK_VERSION,
    operation: "write_file" as const,
    sandboxId: safeSegment(sandboxId, "sandboxId"),
    path: safeRemotePath(projectRelativePath),
    contentDigest,
    sizeBytes: nonNegativeInteger(sizeBytes, "sizeBytes"),
  };
  return withFingerprint(plan);
}

export function createDaytonaExecutePlan(
  sandboxId: string,
  command: string,
  workingDirectory: string,
  timeoutMilliseconds: number,
): DaytonaExecutePlan {
  const plan = {
    provider: "daytona" as const,
    providerSdkVersion: DAYTONA_VERIFIED_SDK_VERSION,
    operation: "execute_command" as const,
    sandboxId: safeSegment(sandboxId, "sandboxId"),
    command,
    workingDirectory: safeRemotePath(workingDirectory),
    timeoutSeconds: positiveInteger(
      Math.max(1, Math.ceil(timeoutMilliseconds / 1000)),
      "timeoutSeconds",
    ),
  };
  return withFingerprint(plan);
}

export function createDaytonaArtifactPlan(
  sandboxId: string,
  projectRelativePath: string,
  kind: DaytonaArtifactPlan["kind"],
  sourceCommit: string,
): DaytonaArtifactPlan {
  const plan = {
    provider: "daytona" as const,
    providerSdkVersion: DAYTONA_VERIFIED_SDK_VERSION,
    operation: "read_artifact" as const,
    sandboxId: safeSegment(sandboxId, "sandboxId"),
    path: safeRemotePath(projectRelativePath),
    kind,
    sourceCommit,
  };
  return withFingerprint(plan);
}

export function createDaytonaDeletePlan(sandboxId: string): DaytonaDeletePlan {
  const plan = {
    provider: "daytona" as const,
    providerSdkVersion: DAYTONA_VERIFIED_SDK_VERSION,
    operation: "delete" as const,
    sandboxId: safeSegment(sandboxId, "sandboxId"),
    wait: true as const,
  };
  return withFingerprint(plan);
}

export function remotePath(
  workspacePath: string,
  projectRelativePath: string,
): string {
  const workspace = safeRemotePath(workspacePath);
  if (projectRelativePath === ".") {
    return workspace;
  }
  return `${workspace}/${safeRemotePath(projectRelativePath)}`;
}

export function shellQuote(value: string): string {
  if (/^[A-Za-z0-9_./:@%+,=-]+$/.test(value)) {
    return value;
  }
  return `'${value.replaceAll("'", `'"'"'`)}'`;
}
