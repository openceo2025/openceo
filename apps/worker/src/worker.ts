import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { NativeConnection, Worker } from "@temporalio/worker";
import {
  DEFAULT_TEMPORAL_ADDRESS,
  DEFAULT_TEMPORAL_NAMESPACE,
  TEMPORAL_TASK_QUEUE,
} from "./protocol.ts";
import { defaultActivities } from "./activities.ts";
import type { TemporalRunActivities } from "./protocol.ts";

export interface TemporalWorkerOptions {
  readonly address?: string;
  readonly namespace?: string;
  readonly taskQueue?: string;
  readonly identity?: string;
  /** Injected only by local tests or a later adapter composition root. */
  readonly activities?: TemporalRunActivities;
}

export interface TemporalWorkerHandle {
  readonly worker: Worker;
  readonly connection: NativeConnection;
}

function workflowModulePath(): string {
  const compiled = fileURLToPath(new URL("./workflows.js", import.meta.url));
  if (existsSync(compiled)) {
    return compiled;
  }
  // Node's type stripping can execute the source package directly during the
  // optional integration test. The built worker uses the branch above.
  return fileURLToPath(new URL("./workflows.ts", import.meta.url));
}

export async function createTemporalWorker(
  options: TemporalWorkerOptions = {},
): Promise<TemporalWorkerHandle> {
  const connection = await NativeConnection.connect({
    address: options.address ?? DEFAULT_TEMPORAL_ADDRESS,
  });
  try {
    const worker = await Worker.create({
      connection,
      namespace: options.namespace ?? DEFAULT_TEMPORAL_NAMESPACE,
      taskQueue: options.taskQueue ?? TEMPORAL_TASK_QUEUE,
      workflowsPath: workflowModulePath(),
      activities: options.activities ?? defaultActivities,
      identity: options.identity ?? "openceo-local-worker",
    });
    return { worker, connection };
  } catch (error) {
    await connection.close();
    throw error;
  }
}

export async function runTemporalWorker(
  options: TemporalWorkerOptions = {},
): Promise<void> {
  const handle = await createTemporalWorker(options);
  try {
    await handle.worker.run();
  } finally {
    await handle.connection.close();
  }
}
