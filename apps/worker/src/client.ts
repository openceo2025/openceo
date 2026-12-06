import {
  Client,
  Connection,
  WorkflowExecutionAlreadyStartedError,
  WorkflowNotFoundError,
} from "@temporalio/client";
import type {
  WorkflowClient,
  WorkflowDescription,
  WorkflowSignal,
  WorkflowStartRequest,
  WorkflowStartResult,
} from "@openceo/workflows";
import {
  DEFAULT_TEMPORAL_ADDRESS,
  DEFAULT_TEMPORAL_NAMESPACE,
  TEMPORAL_DESCRIPTION_QUERY,
  TEMPORAL_SIGNAL_NAME,
  TEMPORAL_TASK_QUEUE,
  TEMPORAL_WORKFLOW_TYPE,
} from "./protocol.ts";

export interface TemporalClientOptions {
  readonly address?: string;
  readonly namespace?: string;
  readonly taskQueue?: string;
}

export interface ConnectedTemporalClient {
  readonly client: TemporalWorkflowClient;
  close(): Promise<void>;
}

/**
 * Adapter from the plain provider-neutral WorkflowClient port to Temporal.
 * Callers see only stable IDs and domain statuses; Temporal handles never
 * escape this file (INV-007).
 */
export class TemporalWorkflowClient implements WorkflowClient {
  readonly #client: Client;
  readonly #taskQueue: string;

  constructor(client: Client, taskQueue: string = TEMPORAL_TASK_QUEUE) {
    this.#client = client;
    this.#taskQueue = taskQueue;
  }

  static async connect(
    options: TemporalClientOptions = {},
  ): Promise<ConnectedTemporalClient> {
    const connection = await Connection.connect({
      address: options.address ?? DEFAULT_TEMPORAL_ADDRESS,
    });
    const client = new Client({
      connection,
      namespace: options.namespace ?? DEFAULT_TEMPORAL_NAMESPACE,
    });
    return {
      client: new TemporalWorkflowClient(
        client,
        options.taskQueue ?? TEMPORAL_TASK_QUEUE,
      ),
      close: () => connection.close(),
    };
  }

  async start(request: WorkflowStartRequest): Promise<WorkflowStartResult> {
    try {
      const handle = await this.#client.workflow.start(TEMPORAL_WORKFLOW_TYPE, {
        workflowId: request.workflowId,
        taskQueue: this.#taskQueue,
        args: [request.input],
      });
      return Object.freeze({
        workflowId: handle.workflowId,
        runId: handle.firstExecutionRunId,
        started: true,
      });
    } catch (error) {
      if (error instanceof WorkflowExecutionAlreadyStartedError) {
        // The application command's idempotency key is the source identity.
        // Returning the input run ID is safe and avoids a second server call;
        // describe() remains available when the actual Temporal run ID is
        // needed for diagnostics.
        return Object.freeze({
          workflowId: request.workflowId,
          runId: request.input.runId,
          started: false,
        });
      }
      throw error;
    }
  }

  async signal(workflowId: string, signal: WorkflowSignal): Promise<void> {
    try {
      await this.#client.workflow
        .getHandle(workflowId)
        .signal(TEMPORAL_SIGNAL_NAME, signal);
    } catch (error) {
      // The caller cannot know whether a signal races with completion. Both a
      // missing execution and a completed execution are an intentional no-op
      // at this port boundary; transport and authorization errors still throw.
      if (error instanceof WorkflowNotFoundError) {
        return;
      }
      throw error;
    }
  }

  async describe(workflowId: string): Promise<WorkflowDescription | null> {
    try {
      return await this.#client.workflow
        .getHandle(workflowId)
        .query<WorkflowDescription>(TEMPORAL_DESCRIPTION_QUERY);
    } catch (error) {
      if (error instanceof WorkflowNotFoundError) {
        return null;
      }
      throw error;
    }
  }

  /** Test/operations hook; the provider-neutral port intentionally omits it. */
  async fetchHistory(workflowId: string): Promise<unknown> {
    return this.#client.workflow.getHandle(workflowId).fetchHistory();
  }
}
