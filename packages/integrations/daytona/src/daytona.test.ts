import assert from "node:assert/strict";
import test from "node:test";
import {
  DaytonaSandboxAdapter,
  RecordingDaytonaTransport,
  createDaytonaLiveTransport,
  type DaytonaTransport,
} from "./index.ts";
import {
  isSandboxError,
  type Workspace,
  type WorkspacePolicy,
} from "@openceo/sandbox";

const POLICY: WorkspacePolicy = Object.freeze({
  allowedPrograms: ["pnpm", "node"],
  commandTimeoutMilliseconds: 5_000,
  maximumOutputBytes: 1_024,
  maximumFileBytes: 4_096,
  networkAccess: false,
});

const PROGRAMS = Object.freeze({
  "pnpm test": {
    exitCode: 0,
    output: "ok\n",
    durationMilliseconds: 1200,
  },
  "pnpm slow": {
    exitCode: null,
    output: "partial\n",
    durationMilliseconds: 6000,
    timedOut: true,
  },
  "pnpm loud": {
    exitCode: 0,
    output: "x".repeat(4096),
    durationMilliseconds: 100,
  },
  "node broken.js": {
    exitCode: 1,
    output: "failed\n",
    durationMilliseconds: 300,
  },
});

const CREATE_REQUEST = Object.freeze({
  runId: "run_daytona_0001",
  projectId: "project_daytona_01",
  policy: POLICY,
});

function adapter(transport: RecordingDaytonaTransport): DaytonaSandboxAdapter {
  return new DaytonaSandboxAdapter({
    transport,
    image: "recording-image",
    workspacePath: "workspace",
  });
}

function assertSandboxCode(
  action: () => Promise<unknown>,
  code: string,
): Promise<void> {
  return action().then(
    () => {
      throw new Error(`expected ${code}`);
    },
    (error: unknown) => {
      assert.ok(isSandboxError(error), String(error));
      assert.equal(error.code, code);
    },
  );
}

async function createFixture(): Promise<{
  readonly sandbox: DaytonaSandboxAdapter;
  readonly transport: RecordingDaytonaTransport;
  readonly workspace: Workspace;
}> {
  const transport = new RecordingDaytonaTransport({ programs: PROGRAMS });
  const sandbox = adapter(transport);
  const workspace = await sandbox.create(CREATE_REQUEST);
  return { sandbox, transport, workspace };
}

test("create emits an exact credential-free Daytona plan", async () => {
  const { sandbox, transport, workspace } = await createFixture();
  const [plan] = transport.plans();
  assert.equal(plan?.operation, "create");
  assert.equal(plan?.provider, "daytona");
  assert.equal(plan?.providerSdkVersion, "0.202.0");
  assert.equal(plan?.apiUrl, "https://app.daytona.io/api");
  assert.equal(plan?.networkBlockAll, true);
  assert.equal(plan?.ephemeral, true);
  assert.equal(workspace.runId, CREATE_REQUEST.runId);
  assert.equal(JSON.stringify(plan).includes("credential"), false);
  assert.deepEqual(
    sandbox.audit(workspace).map((entry) => entry.operation),
    ["create"],
  );
});

test("recording transport covers write, execute, artifact, and teardown", async () => {
  const { sandbox, transport, workspace } = await createFixture();
  const written = await sandbox.writeFile(workspace, {
    projectRelativePath: "src/scene.ts",
    contents: "export const scene = 1;\n",
  });
  assert.equal(written.operation, "created");
  assert.match(written.contentDigest, /^sha256:[0-9a-f]{64}$/);

  const command = await sandbox.runCommand(workspace, {
    program: "pnpm",
    commandArguments: ["test"],
    workingDirectory: ".",
  });
  assert.equal(command.outcome, "succeeded");
  assert.equal(command.exitCode, 0);
  assert.match(command.outputDigest ?? "", /^sha256:[0-9a-f]{64}$/);
  assert.equal(JSON.stringify(command).includes("ok"), false);

  const artifact = await sandbox.recordArtifact(
    workspace,
    "src/scene.ts",
    "build",
    "0f1e2d3c4b5a69788796a5b4c3d2e1f001234567",
  );
  assert.match(artifact.artifactId, /^artifact_[0-9a-f]{24}$/);
  assert.equal(artifact.contentDigest, written.contentDigest);

  await sandbox.dispose(workspace);
  assert.deepEqual(
    transport.plans().map((plan) => plan.operation),
    ["create", "write_file", "execute_command", "read_artifact", "delete"],
  );
  await assertSandboxCode(
    () =>
      sandbox.writeFile(workspace, {
        projectRelativePath: "src/after.ts",
        contents: "x",
      }),
    "WORKSPACE_DISPOSED",
  );
});

test("limits, allowlist, containment, and provider failures fail closed", async () => {
  const { sandbox, workspace } = await createFixture();
  await assertSandboxCode(
    () =>
      sandbox.writeFile(workspace, {
        projectRelativePath: "large.txt",
        contents: "x".repeat(4097),
      }),
    "FILE_LIMIT_EXCEEDED",
  );
  await assertSandboxCode(
    () =>
      sandbox.writeFile(workspace, {
        projectRelativePath: "../escape.txt",
        contents: "x",
      }),
    "PATH_OUTSIDE_WORKSPACE",
  );
  await assertSandboxCode(
    () =>
      sandbox.writeFile(workspace, {
        projectRelativePath: "C:/escape.txt",
        contents: "x",
      }),
    "PATH_OUTSIDE_WORKSPACE",
  );
  await assertSandboxCode(
    () =>
      sandbox.runCommand(workspace, {
        program: "curl",
        commandArguments: ["example.invalid"],
        workingDirectory: ".",
      }),
    "PROGRAM_NOT_ALLOWED",
  );
  const timedOut = await sandbox.runCommand(workspace, {
    program: "pnpm",
    commandArguments: ["slow"],
    workingDirectory: ".",
  });
  assert.equal(timedOut.outcome, "killed");
  assert.equal(timedOut.exitCode, null);
  const tooLoud = await sandbox.runCommand(workspace, {
    program: "pnpm",
    commandArguments: ["loud"],
    workingDirectory: ".",
  });
  assert.equal(tooLoud.outcome, "killed");
  assert.equal(tooLoud.outputDigest, null);

  const failingTransport = new RecordingDaytonaTransport({
    programs: PROGRAMS,
    failures: ["execute_command"],
  });
  const failingSandbox = adapter(failingTransport);
  const failingWorkspace = await failingSandbox.create(CREATE_REQUEST);
  await assertSandboxCode(
    () =>
      failingSandbox.runCommand(failingWorkspace, {
        program: "pnpm",
        commandArguments: ["test"],
        workingDirectory: ".",
      }),
    "PROVIDER_FAILURE",
  );
  assert.equal(
    failingSandbox.audit(failingWorkspace).at(-1)?.failureCode,
    "PROVIDER_FAILURE",
  );
});

test("a live transport requires an unexpired approved execution context", async () => {
  const remote = new RecordingDaytonaTransport();
  assert.throws(() =>
    createDaytonaLiveTransport({
      remote,
      approvedExecution: undefined,
    } as never),
  );

  const sandbox = adapter(remote);
  const plannedWorkspace = await sandbox.create(CREATE_REQUEST);
  const [plan] = remote.plans();
  assert.equal(plan?.operation, "create");
  if (plan?.operation !== "create") {
    throw new Error("create plan was not recorded");
  }
  const live = createDaytonaLiveTransport({
    remote,
    approvedExecution: {
      approvalId: "approval_daytona_0001",
      actorId: "actor_daytona_0001",
      credentialReference: "DAYTONA_API_KEY",
      planFingerprint: plan.planFingerprint,
      expiresAt: "2099-01-01T00:00:00.000Z",
    },
    nowUtc: () => "2026-08-14T00:00:00.000Z",
  });
  const created = await live.create(plan);
  assert.match(created.sandboxId, /^dt_sbx_/);
  await live.delete(created, {
    ...plan,
    operation: "delete",
    sandboxId: created.sandboxId,
    wait: true,
    planFingerprint: plan.planFingerprint,
  });
  await assert.rejects(() =>
    createDaytonaLiveTransport({
      remote,
      approvedExecution: {
        approvalId: "approval_daytona_0001",
        actorId: "actor_daytona_0001",
        credentialReference: "DAYTONA_API_KEY",
        planFingerprint: plan.planFingerprint,
        expiresAt: "2020-01-01T00:00:00.000Z",
      },
      nowUtc: () => "2026-08-14T00:00:00.000Z",
    }).create(plan),
  );
  assert.equal(plannedWorkspace.runId, CREATE_REQUEST.runId);
});

test("the transport port stays SDK-neutral", () => {
  const typeCheck: DaytonaTransport | null = null;
  assert.equal(typeCheck, null);
});
