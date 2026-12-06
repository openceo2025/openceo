import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FixtureAgentRuntime } from "@openceo/agent-runtime";
import type { AgentScript } from "@openceo/agent-runtime";
import {
  CAPABILITIES,
  createInMemoryAuthorizationPolicy,
  createMembershipRecord,
  InMemoryCommandService,
} from "@openceo/application";
import type { Clock, IdentifierFactory } from "@openceo/application";
import type { CommandResultEnvelope } from "@openceo/contracts";
import { LocalSandbox } from "@openceo/sandbox";
import { LocalWorkflowRunner } from "@openceo/workflows";
import type { RuntimeEventSink } from "@openceo/workflows";
import { FakeIdentityProvider } from "../identity.ts";
import { buildServer } from "../server.ts";
import { sliceActivityExecutor } from "./activities.ts";

/**
 * The whole offline vertical slice, wired once.
 *
 * A command enters through the real HTTP boundary, is authorized and
 * deduplicated by the real application service, starts the real workflow
 * decision function, which drives the fake agent inside the fake sandbox, and
 * every fact that results is published as a versioned runtime event that the
 * office projection reduces.
 *
 * Nothing in it is a mock of the thing next to it. What is fake is exactly the
 * two boundaries that would otherwise need a provider — the agent and the
 * sandbox — and both are the same fakes their own tests exercise. That is what
 * makes this a slice rather than a demonstration (INV-018).
 *
 * It runs with a fixed clock and counter-based identifiers, so the same
 * scenario produces the same bytes, which is what lets the golden trace be
 * compared rather than eyeballed.
 */

export const SLICE_SCENARIOS = [
  "success",
  "approval-required",
  "approval-rejected",
  "duplicate-command",
  "duplicate-event",
  "agent-failure",
] as const;

export type SliceScenario = (typeof SLICE_SCENARIOS)[number];

const COMPANY_ID = "company_demo_01";
const PROJECT_ID = "project_demo_01";
const WORK_ITEM_ID = "work_demo_0001";
const ACTOR_ID = "user_demo_0001";
/**
 * Who does the work in this scenario.
 *
 * An employment is one model persona working through one paying agency
 * (ADR 0038). The slice runs one of them, so every event it produces carries
 * this id and a consumer can tell whose doing it was. The value is fixed
 * because the whole slice is fixed: a changing id would change every trace.
 */
const EMPLOYMENT_ID = "emp_demo_0001";
const APPROVAL_ID = "approval_demo_01";
const FINGERPRINT =
  "sha256:0000000200000002000000020000000200000002000000020000000200000002";

/** The tool calls the fake agent makes. Fixed, so the run is reproducible. */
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

/** An agent that stops without finishing, for the failure scenario. */
const ABANDONING_SCRIPT: AgentScript = {
  name: "abandoned",
  calls: [
    {
      tool: "read_context",
      arguments: { resourceKind: "work_item", resourceRef: WORK_ITEM_ID },
    },
  ],
};

export interface SliceTrace {
  readonly scenario: SliceScenario;
  readonly notice: string;
  /** Every command response, in the order the client received them. */
  readonly commandResults: readonly CommandResultEnvelope[];
  /** Every runtime event published, in publication order. */
  readonly events: readonly Readonly<Record<string, unknown>>[];
  readonly workflow: {
    readonly status: string;
    readonly failureCode: string | null;
  } | null;
  /** Whether an artifact was recorded. The question approval exists to gate. */
  readonly artifactProduced: boolean;
}

export const SYNTHETIC_NOTICE =
  "Synthetic trace produced by the offline vertical slice. No provider, model, network, or real project is involved. Do not cite it as evidence of a real run.";

function fixedClock(): Clock {
  let counter = 0;
  return {
    nowUtc(): string {
      const instant = new Date(
        Date.parse("2026-08-09T00:00:00.000Z") + counter * 250,
      );
      counter += 1;
      return instant.toISOString();
    },
  };
}

function countingIdentifiers(): IdentifierFactory {
  const counters = new Map<string, number>();
  return {
    next(kind): string {
      const value = (counters.get(kind) ?? 0) + 1;
      counters.set(kind, value);
      return `${kind}_${String(value).padStart(4, "0")}`;
    },
  };
}

function startCommand(commandId: string): Record<string, unknown> {
  return {
    schemaVersion: 1,
    commandId,
    commandType: "work_item.start",
    companyId: COMPANY_ID,
    projectId: PROJECT_ID,
    requestedAt: "2026-08-09T00:00:00.000Z",
    correlationId: "corr_demo_0001",
    idempotencyKey: "demo-start-work-item-0001",
    actor: { kind: "human", id: ACTOR_ID },
    payload: { workItemId: WORK_ITEM_ID },
  };
}

/**
 * Runs one scenario end to end and returns everything it produced.
 *
 * The sandbox root is a fresh temporary directory that is removed afterwards,
 * and its path never reaches the trace: a machine-specific path would make the
 * golden file differ on every machine while proving nothing.
 */
export async function runSlice(scenario: SliceScenario): Promise<SliceTrace> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openceo-slice-"));
  try {
    return await runSliceIn(root, scenario);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

async function runSliceIn(
  root: string,
  scenario: SliceScenario,
): Promise<SliceTrace> {
  const clock = fixedClock();
  const identifiers = countingIdentifiers();
  const published: Readonly<Record<string, unknown>>[] = [];
  const events: RuntimeEventSink = {
    publish: (event) => published.push(event),
  };

  let workspaceCounter = 0;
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
      workspaceCounter += 1;
      // Long enough to be a valid opaque identifier on the wire. The sandbox
      // mints artifact identifiers from the same factory, and those travel in
      // `artifact.produced`, where a short one is refused by the contract.
      return `sbx_${String(workspaceCounter).padStart(6, "0")}`;
    },
  });

  const agent = new FixtureAgentRuntime({
    scripts: {
      [WORK_ITEM_ID]:
        scenario === "agent-failure" ? ABANDONING_SCRIPT : AGENT_SCRIPT,
    },
  });

  const needsApproval =
    scenario === "approval-required" || scenario === "approval-rejected";

  const workflows = new LocalWorkflowRunner({
    clock,
    identifiers,
    events,
    activities: sliceActivityExecutor({
      sandbox,
      agent,
      agentScripts: {},
      failVerification: false,
      requireArtifactApproval: needsApproval,
      approvalId: APPROVAL_ID,
      argumentsFingerprint: FINGERPRINT,
    }),
  });

  const workflowIds: string[] = [];
  const authorization = createInMemoryAuthorizationPolicy([
    createMembershipRecord({
      companyId: COMPANY_ID,
      actorId: ACTOR_ID,
      role: "owner",
      capabilities: CAPABILITIES,
    }),
  ]);
  const commands = new InMemoryCommandService({
    clock,
    identifiers,
    authorization,
    onAccepted: (recorded, command) => {
      // The workflow identity is derived from the idempotency key, so a resent
      // command addresses the execution the first one started rather than
      // beginning a second (INV-006).
      const workflowId = `wf_${recorded.idempotencyKey}`;
      workflowIds.push(workflowId);
      void workflows.start({
        workflowType: "work_item_run",
        workflowId,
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

  let requestCounter = 0;
  const app = buildServer({
    commands,
    identity: new FakeIdentityProvider({
      profile: "test",
      authentication: "fake",
      adapters: { agentRuntime: "fake", sandbox: "fake", workflow: "fake" },
    }),
    authorization,
    release: "offline-slice",
    isReady: () => true,
    requestId: () => {
      requestCounter += 1;
      return `req_${String(requestCounter).padStart(4, "0")}`;
    },
  });

  const headers = {
    "x-openceo-actor": ACTOR_ID,
    "x-openceo-company": COMPANY_ID,
  };
  const commandResults: CommandResultEnvelope[] = [];

  const first = await app.inject({
    method: "POST",
    url: "/v1/commands",
    headers,
    payload: startCommand("cmd_demo_0001"),
  });
  commandResults.push(first.json() as CommandResultEnvelope);

  if (scenario === "duplicate-command") {
    // What a client does after a timeout: a new command id, the same key.
    const resent = await app.inject({
      method: "POST",
      url: "/v1/commands",
      headers,
      payload: startCommand("cmd_demo_0002"),
    });
    commandResults.push(resent.json() as CommandResultEnvelope);
  }

  const workflowId = workflowIds.at(0) ?? null;
  if (needsApproval && workflowId !== null) {
    await workflows.signal(workflowId, {
      kind: "approval_resolved",
      approvalId: APPROVAL_ID,
      resolution: scenario === "approval-rejected" ? "rejected" : "approved",
      resolvedBy: ACTOR_ID,
      argumentsFingerprint: FINGERPRINT,
    });
  }

  if (scenario === "duplicate-event") {
    // A redelivery of an event that was already published, byte for byte.
    const repeat = published.at(2);
    if (repeat !== undefined) {
      published.push(repeat);
    }
  }

  const description =
    workflowId === null ? null : await workflows.describe(workflowId);
  await app.close();

  return Object.freeze({
    scenario,
    notice: SYNTHETIC_NOTICE,
    commandResults: Object.freeze(commandResults),
    events: Object.freeze([...published]),
    workflow:
      description === null
        ? null
        : {
            status: description.status,
            failureCode: description.failureCode,
          },
    artifactProduced: published.some(
      (event) => event["eventType"] === "artifact.produced",
    ),
  });
}
