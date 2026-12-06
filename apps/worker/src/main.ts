import { runTemporalWorker } from "./worker.ts";
import {
  DEFAULT_TEMPORAL_ADDRESS,
  DEFAULT_TEMPORAL_NAMESPACE,
  TEMPORAL_TASK_QUEUE,
} from "./protocol.ts";

await runTemporalWorker({
  address: process.env["OPENCEO_TEMPORAL_ADDRESS"] ?? DEFAULT_TEMPORAL_ADDRESS,
  namespace:
    process.env["OPENCEO_TEMPORAL_NAMESPACE"] ?? DEFAULT_TEMPORAL_NAMESPACE,
  taskQueue: process.env["OPENCEO_TEMPORAL_TASK_QUEUE"] ?? TEMPORAL_TASK_QUEUE,
});
