import { createDaytonaCreatePlan, digest, type DaytonaPlan } from "./plan.ts";
import type {
  DaytonaArtifactPlan,
  DaytonaCreatePlan,
  DaytonaDeletePlan,
  DaytonaExecutePlan,
  DaytonaWritePlan,
} from "./plan.ts";
import type {
  DaytonaCommandResponse,
  DaytonaFileResponse,
  DaytonaSandboxHandle,
  DaytonaTransport,
} from "./transport.ts";

export interface RecordingDaytonaProgram {
  readonly exitCode: number | null;
  readonly output: string;
  readonly durationMilliseconds: number;
  readonly timedOut?: boolean;
}

export interface RecordingDaytonaTransportOptions {
  readonly identifiers?: () => string;
  readonly programs?: Readonly<Record<string, RecordingDaytonaProgram>>;
  readonly failures?: readonly DaytonaPlan["operation"][];
}

interface FileRecord {
  readonly contents: string;
  readonly contentDigest: string;
  readonly sizeBytes: number;
}

/** Deterministic, network-free provider transport for conformance tests. */
export class RecordingDaytonaTransport implements DaytonaTransport {
  readonly #identifiers: () => string;
  readonly #programs: Readonly<Record<string, RecordingDaytonaProgram>>;
  readonly #failures: ReadonlySet<DaytonaPlan["operation"]>;
  readonly #plans: DaytonaPlan[] = [];
  readonly #files = new Map<string, Map<string, FileRecord>>();

  constructor(options: RecordingDaytonaTransportOptions = {}) {
    let counter = 0;
    this.#identifiers =
      options.identifiers ??
      (() => {
        counter += 1;
        return `dt_sbx_${String(counter).padStart(6, "0")}`;
      });
    this.#programs = options.programs ?? {};
    this.#failures = new Set(options.failures ?? []);
  }

  async create(plan: DaytonaCreatePlan): Promise<DaytonaSandboxHandle> {
    this.#record(plan);
    this.#maybeFail(plan);
    const sandboxId = this.#identifiers();
    this.#files.set(sandboxId, new Map());
    return Object.freeze({ sandboxId });
  }

  async writeFile(
    handle: DaytonaSandboxHandle,
    plan: DaytonaWritePlan,
    contents: string,
  ): Promise<DaytonaFileResponse> {
    this.#record(plan);
    this.#maybeFail(plan);
    const files = this.#files.get(handle.sandboxId);
    if (files === undefined) {
      throw new Error("recording sandbox does not exist");
    }
    const contentDigest = digest(contents);
    if (contentDigest !== plan.contentDigest) {
      throw new Error("recording write digest does not match plan");
    }
    const record: FileRecord = {
      contents,
      contentDigest,
      sizeBytes: Buffer.byteLength(contents, "utf8"),
    };
    const operation = files.has(plan.path) ? "updated" : "created";
    files.set(plan.path, record);
    return Object.freeze({
      operation,
      contentDigest,
      sizeBytes: record.sizeBytes,
    });
  }

  async execute(
    handle: DaytonaSandboxHandle,
    plan: DaytonaExecutePlan,
  ): Promise<DaytonaCommandResponse> {
    this.#record(plan);
    this.#maybeFail(plan);
    if (!this.#files.has(handle.sandboxId)) {
      throw new Error("recording sandbox does not exist");
    }
    return Object.freeze(
      this.#programs[plan.command] ?? {
        exitCode: 0,
        output: "ok\n",
        durationMilliseconds: 1,
      },
    );
  }

  async readArtifact(
    handle: DaytonaSandboxHandle,
    plan: DaytonaArtifactPlan,
  ): Promise<{
    readonly contentDigest: string;
    readonly sizeBytes: number;
  } | null> {
    this.#record(plan);
    this.#maybeFail(plan);
    const record = this.#files.get(handle.sandboxId)?.get(plan.path);
    return record === undefined
      ? null
      : Object.freeze({
          contentDigest: record.contentDigest,
          sizeBytes: record.sizeBytes,
        });
  }

  async delete(
    handle: DaytonaSandboxHandle,
    plan: DaytonaDeletePlan,
  ): Promise<void> {
    this.#record(plan);
    this.#maybeFail(plan);
    this.#files.delete(handle.sandboxId);
  }

  plans(): readonly DaytonaPlan[] {
    return Object.freeze([...this.#plans]);
  }

  #record(plan: DaytonaPlan): void {
    this.#plans.push(Object.freeze({ ...plan }));
  }

  #maybeFail(plan: DaytonaPlan): void {
    if (this.#failures.has(plan.operation)) {
      throw new Error(`recording failure for ${plan.operation}`);
    }
  }
}

export function recordingCreatePlan(): DaytonaCreatePlan {
  return createDaytonaCreatePlan(
    {
      runId: "run_recording_0001",
      projectId: "project_recording_01",
      policy: {
        allowedPrograms: ["pnpm"],
        commandTimeoutMilliseconds: 5_000,
        maximumOutputBytes: 1_024,
        maximumFileBytes: 4_096,
        networkAccess: false,
      },
    },
    { image: "recording-image" },
  );
}
