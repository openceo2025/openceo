import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FixtureAgentRuntime } from "@openceo/agent-runtime";
import type { AgentScript } from "@openceo/agent-runtime";
import {
  CAPABILITIES,
  InMemoryCommandService,
  ProjectEventStream,
  createInMemoryAuthorizationPolicy,
  createMembershipRecord,
  systemClock,
} from "@openceo/application";
import type { AuthorizationPolicy, IdentifierKind } from "@openceo/application";
import type { Configuration } from "@openceo/config";
import { parseRuntimeEvent } from "@openceo/contracts";
import { LocalSandbox } from "@openceo/sandbox";
import { LocalWorkflowRunner } from "@openceo/workflows";
import type { FastifyInstance } from "fastify";
import { DevelopmentEventStore } from "./development-events.ts";
import { FakeIdentityProvider } from "./identity.ts";
import { buildServer } from "./server.ts";
import { sliceActivityExecutor } from "./slice/activities.ts";

/**
 * The development composition, wired once and testable.
 *
 * It is the offline vertical slice with the event stream attached, so what a
 * browser subscribes to is what the real workflow actually published. Two
 * boundaries are fakes and both are labelled: the agent, and the sandbox.
 * Everything between the command and the browser — authorization,
 * deduplication, the workflow decision function, the event contracts, the
 * consumer cursor, the NDJSON route — is the real thing (INV-018).
 *
 * It is separate from `main.ts` so that it can be tested. `main.ts` binds a
 * socket and is therefore the one file nothing exercises; keeping the wiring
 * out of it means a mistake here is caught before it is deployed.
 */

export const DEVELOPMENT_COMPANY_ID = "company_demo_01";
export const DEVELOPMENT_PROJECT_ID = "project_demo_01";
export const DEVELOPMENT_ACTOR_ID = "user_demo_0001";
const WORK_ITEM_ID = "work_demo_0001";
/**
 * Who does the work on the development server.
 *
 * The same identifier the office's own employment list uses, so a browser
 * pointed at this server sees somebody stand up rather than work attributed
 * to a stranger. The slice keeps its own id: its traces are golden, and
 * changing them to make a demo read better would be changing evidence.
 */
const EMPLOYMENT_ID = "opus-api";

/**
 * What the fake agent does.
 *
 * Fixed, and fixed on purpose: this is a development server, and a run whose
 * shape changed between restarts would make the office impossible to read.
 */
const AGENT_SCRIPT: AgentScript = {
  name: "office-scene-skeleton",
  calls: [
    {
      tool: "read_context",
      arguments: { resourceKind: "work_item", resourceRef: WORK_ITEM_ID },
    },
    {
      tool: "write_file",
      arguments: {
        projectRelativePath: "src/office/scene.ts",
        contents: "export const officeScene = { version: 1 };\n",
      },
    },
    {
      tool: "run_command",
      arguments: { program: "pnpm", commandArguments: ["test"] },
    },
    {
      tool: "finish",
      arguments: { summaryCode: "SCENE_SKELETON_ADDED", filesChanged: 1 },
    },
  ],
};

export interface DevelopmentServer {
  readonly app: FastifyInstance;
  readonly events: ProjectEventStream;
  readonly store: DevelopmentEventStore;
  /**
   * Starts one run, the way a player pressing a button will.
   *
   * Returns the run identifier so a caller can say which aggregate the office
   * should subscribe to. An office pointed at an aggregate nobody is working
   * on is an office that correctly shows nothing.
   */
  start(input?: { idempotencyKey?: string }): Promise<string | null>;
  /** Removes the sandbox directory this server wrote into. */
  close(): Promise<void>;
}

export interface DevelopmentServerOptions {
  readonly configuration: Configuration;
  readonly release: string;
  /** Where the fake sandbox writes. A temporary directory when omitted. */
  readonly sandboxRoot?: string | undefined;
}

export function buildDevelopmentServer(
  options: DevelopmentServerOptions,
): DevelopmentServer {
  const owned = options.sandboxRoot === undefined;
  const root =
    options.sandboxRoot ??
    fs.mkdtempSync(path.join(os.tmpdir(), "openceo-development-"));

  const clock = systemClock();
  const identifiers = counting();
  const authorization: AuthorizationPolicy = createInMemoryAuthorizationPolicy([
    createMembershipRecord({
      companyId: DEVELOPMENT_COMPANY_ID,
      actorId: DEVELOPMENT_ACTOR_ID,
      role: "owner",
      capabilities: CAPABILITIES,
    }),
  ]);

  const store = new DevelopmentEventStore();
  const events = new ProjectEventStream({ authorization, store });

  let sandboxCounter = 0;
  const sandbox = new LocalSandbox({
    rootDirectory: root,
    programs: {
      "pnpm test": {
        exitCode: 0,
        output: "1 passing\n",
        durationMilliseconds: 1840,
      },
    },
    identifiers: () => {
      sandboxCounter += 1;
      return `sbx_${String(sandboxCounter).padStart(6, "0")}`;
    },
  });

  const workflows = new LocalWorkflowRunner({
    clock,
    identifiers,
    events: {
      publish: (event) => {
        // Parsed rather than trusted. What reaches a subscriber must be a
        // value the contract accepts, or the browser is handed something it
        // will only be able to report as undecodable.
        const envelope = parseRuntimeEvent(event);
        store.append(envelope);
        events.publish({
          target: {
            companyId: DEVELOPMENT_COMPANY_ID,
            projectId: DEVELOPMENT_PROJECT_ID,
            aggregateType: envelope.aggregateType,
            aggregateId: envelope.aggregateId,
          },
          event: envelope,
        });
      },
    },
    activities: developmentActivities(sandbox),
  });

  const started: string[] = [];
  const commands = new InMemoryCommandService({
    clock,
    identifiers,
    authorization,
    onAccepted: (recorded, command) => {
      started.push(recorded.aggregateId);
      void workflows.start({
        workflowType: "work_item_run",
        // Derived from the idempotency key, so a resent command addresses the
        // execution the first one started rather than beginning a second.
        workflowId: `wf_${recorded.idempotencyKey}`,
        input: {
          companyId: command.companyId,
          projectId: command.projectId,
          workItemId: (command.payload as { workItemId: string }).workItemId,
          runId: recorded.aggregateId,
          correlationId: command.correlationId,
          actorId: command.actor.id,
          employmentId: EMPLOYMENT_ID,
        },
      });
    },
  });

  let requests = 0;
  const app = buildServer({
    commands,
    authorization,
    identity: new FakeIdentityProvider(options.configuration),
    release: options.release,
    isReady: () => true,
    eventStream: events,
    requestId: () => {
      requests += 1;
      return `req_${String(requests).padStart(6, "0")}`;
    },
  });

  let runs = 0;
  return {
    app,
    events,
    store,
    async start(input = {}) {
      runs += 1;
      const idempotencyKey = input.idempotencyKey ?? `development-run-${runs}`;
      const response = await app.inject({
        method: "POST",
        url: "/v1/commands",
        headers: {
          "x-openceo-actor": DEVELOPMENT_ACTOR_ID,
          "x-openceo-company": DEVELOPMENT_COMPANY_ID,
        },
        payload: {
          schemaVersion: 1,
          commandId: `cmd_development_${String(runs).padStart(4, "0")}`,
          commandType: "work_item.start",
          companyId: DEVELOPMENT_COMPANY_ID,
          projectId: DEVELOPMENT_PROJECT_ID,
          requestedAt: clock.nowUtc(),
          correlationId: `corr_development_${String(runs).padStart(4, "0")}`,
          idempotencyKey,
          actor: { kind: "human", id: DEVELOPMENT_ACTOR_ID },
          payload: { workItemId: WORK_ITEM_ID },
        },
      });
      if (response.statusCode >= 400) return null;
      return started.at(-1) ?? null;
    },
    async close() {
      events.close();
      await app.close();
      if (owned) fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

function counting(): { next(kind: IdentifierKind): string } {
  const counters = new Map<IdentifierKind, number>();
  return {
    next(kind: IdentifierKind): string {
      const value = (counters.get(kind) ?? 0) + 1;
      counters.set(kind, value);
      return `${kind}_${String(value).padStart(6, "0")}`;
    },
  };
}

/**
 * The activity executor, shared with the golden traces.
 *
 * The development server runs the activities the slice runs, so what a browser
 * sees during development is the same sequence of facts the recorded traces
 * fix. Two executors would be two behaviours wearing one name.
 */
function developmentActivities(sandbox: LocalSandbox) {
  return sliceActivityExecutor({
    sandbox,
    agent: new FixtureAgentRuntime({
      scripts: { [WORK_ITEM_ID]: AGENT_SCRIPT },
    }),
    agentScripts: {},
    failVerification: false,
    // Nothing is gated here. Approval has its own scenario in the slice, and a
    // development server that stopped on every run would show an office that
    // never finishes anything.
    requireArtifactApproval: false,
    approvalId: "approval_development_01",
    argumentsFingerprint:
      "sha256:0000000200000002000000020000000200000002000000020000000200000002",
  });
}
