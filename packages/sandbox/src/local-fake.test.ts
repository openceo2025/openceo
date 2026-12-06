import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { LocalSandbox } from "./local-fake.ts";
import type { SimulatedProgram } from "./local-fake.ts";
import {
  isSandboxError,
  type Workspace,
  type WorkspacePolicy,
} from "./port.ts";

const POLICY: WorkspacePolicy = Object.freeze({
  allowedPrograms: ["pnpm", "node"],
  commandTimeoutMilliseconds: 5000,
  maximumOutputBytes: 1024,
  maximumFileBytes: 4096,
  networkAccess: false,
});

const PROGRAMS: Readonly<Record<string, SimulatedProgram>> = Object.freeze({
  "pnpm test": { exitCode: 0, output: "ok\n", durationMilliseconds: 1200 },
  "pnpm slow": { exitCode: 0, output: "ok\n", durationMilliseconds: 60000 },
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

const COMMIT = "0f1e2d3c4b5a69788796a5b4c3d2e1f001234567";

interface Fixture {
  readonly sandbox: LocalSandbox;
  readonly workspace: Workspace;
  readonly root: string;
}

async function fixture(
  policy: Partial<WorkspacePolicy> = {},
): Promise<Fixture> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openceo-sbx-"));
  let counter = 0;
  const sandbox = new LocalSandbox({
    rootDirectory: root,
    programs: PROGRAMS,
    identifiers: () => {
      counter += 1;
      // Shaped like a real opaque identifier: the same factory mints artifact
      // identifiers, and those cross the wire where short ones are refused.
      return `sbx_${String(counter).padStart(6, "0")}`;
    },
  });
  const workspace = await sandbox.create({
    runId: "run_demo_0001",
    projectId: "project_demo_01",
    policy: { ...POLICY, ...policy },
  });
  return { sandbox, workspace, root };
}

function cleanup(root: string): void {
  fs.rmSync(root, { recursive: true, force: true });
}

async function refusalCode(action: () => Promise<unknown>): Promise<string> {
  try {
    await action();
  } catch (error: unknown) {
    assert.ok(isSandboxError(error), String(error));
    return error.code;
  }
  throw new Error("the sandbox allowed something it should have refused");
}

test("a workspace is created under the root and belongs to one run", async () => {
  const { sandbox, workspace, root } = await fixture();
  assert.equal(workspace.runId, "run_demo_0001");
  assert.equal(fs.existsSync(path.join(root, workspace.workspaceId)), true);
  assert.equal(workspace.policy.networkAccess, false);
  assert.deepEqual(
    sandbox.audit(workspace).map((entry) => entry.operation),
    ["create"],
  );
  cleanup(root);
});

test("a written file lands inside the workspace and reports a digest", async () => {
  const { sandbox, workspace, root } = await fixture();
  const first = await sandbox.writeFile(workspace, {
    projectRelativePath: "src/office/scene.ts",
    contents: "export const scene = 1;\n",
  });

  assert.equal(first.operation, "created");
  assert.match(first.contentDigest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(
    fs.readFileSync(
      path.join(root, workspace.workspaceId, "src/office/scene.ts"),
      "utf8",
    ),
    "export const scene = 1;\n",
  );

  const second = await sandbox.writeFile(workspace, {
    projectRelativePath: "src/office/scene.ts",
    contents: "export const scene = 2;\n",
  });
  assert.equal(second.operation, "updated");
  assert.notEqual(second.contentDigest, first.contentDigest);
  cleanup(root);
});

test("the same contents always produce the same digest", async () => {
  const { sandbox, workspace, root } = await fixture();
  const a = await sandbox.writeFile(workspace, {
    projectRelativePath: "a.txt",
    contents: "same",
  });
  const b = await sandbox.writeFile(workspace, {
    projectRelativePath: "b.txt",
    contents: "same",
  });
  assert.equal(a.contentDigest, b.contentDigest);
  cleanup(root);
});

test("a path that escapes the workspace is refused", async () => {
  const { sandbox, workspace, root } = await fixture();
  const escapes = [
    "../escaped.txt",
    "src/../../escaped.txt",
    "/etc/passwd",
    "src/./../../escaped.txt",
  ];

  for (const projectRelativePath of escapes) {
    assert.equal(
      await refusalCode(() =>
        sandbox.writeFile(workspace, { projectRelativePath, contents: "x" }),
      ),
      "PATH_OUTSIDE_WORKSPACE",
      projectRelativePath,
    );
  }
  assert.equal(fs.existsSync(path.join(root, "escaped.txt")), false);
  cleanup(root);
});

test("a symlink out of the workspace is refused", async (t) => {
  const { sandbox, workspace, root } = await fixture();
  const outside = path.join(root, "outside");
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(outside, "secret.txt"), "original", "utf8");

  const linkPath = path.join(root, workspace.workspaceId, "escape");
  try {
    fs.symlinkSync(outside, linkPath, "dir");
  } catch {
    // Creating a symlink needs a privilege that is not always granted on
    // Windows. Skipping is honest; silently passing would report a containment
    // guarantee this run never checked.
    cleanup(root);
    t.skip("this environment does not permit creating symlinks");
    return;
  }

  assert.equal(
    await refusalCode(() =>
      sandbox.writeFile(workspace, {
        projectRelativePath: "escape/secret.txt",
        contents: "overwritten",
      }),
    ),
    "PATH_OUTSIDE_WORKSPACE",
  );
  assert.equal(
    fs.readFileSync(path.join(outside, "secret.txt"), "utf8"),
    "original",
    "the file outside the workspace must be untouched",
  );
  cleanup(root);
});

test("a file over the size limit is refused before it is written", async () => {
  const { sandbox, workspace, root } = await fixture({ maximumFileBytes: 16 });
  assert.equal(
    await refusalCode(() =>
      sandbox.writeFile(workspace, {
        projectRelativePath: "big.txt",
        contents: "x".repeat(64),
      }),
    ),
    "FILE_LIMIT_EXCEEDED",
  );
  assert.equal(
    fs.existsSync(path.join(root, workspace.workspaceId, "big.txt")),
    false,
  );
  cleanup(root);
});

test("only an allowlisted program may run", async () => {
  const { sandbox, workspace, root } = await fixture();
  assert.equal(
    await refusalCode(() =>
      sandbox.runCommand(workspace, {
        program: "curl",
        commandArguments: ["https://example.invalid"],
        workingDirectory: ".",
      }),
    ),
    "PROGRAM_NOT_ALLOWED",
  );
  cleanup(root);
});

test("an allowed command reports its result and a digest, never its output", async () => {
  const { sandbox, workspace, root } = await fixture();
  const result = await sandbox.runCommand(workspace, {
    program: "pnpm",
    commandArguments: ["test"],
    workingDirectory: ".",
  });

  assert.equal(result.outcome, "succeeded");
  assert.equal(result.exitCode, 0);
  assert.match(result.outputDigest ?? "", /^sha256:[0-9a-f]{64}$/);
  // The captured text is not in the result. It belongs to an artifact with its
  // own access control, not to a value that reaches a browser.
  assert.equal(JSON.stringify(result).includes("ok"), false);

  const failed = await sandbox.runCommand(workspace, {
    program: "node",
    commandArguments: ["broken.js"],
    workingDirectory: ".",
  });
  assert.equal(failed.outcome, "failed");
  assert.equal(failed.exitCode, 1);
  cleanup(root);
});

test("a command that exceeds the time limit is killed without a status", async () => {
  const { sandbox, workspace, root } = await fixture();
  const result = await sandbox.runCommand(workspace, {
    program: "pnpm",
    commandArguments: ["slow"],
    workingDirectory: ".",
  });

  assert.equal(result.outcome, "killed");
  // Nothing is known about what it had already done, so it cannot report one.
  assert.equal(result.exitCode, null);
  assert.equal(result.durationMilliseconds, POLICY.commandTimeoutMilliseconds);
  assert.equal(
    sandbox.audit(workspace).at(-1)?.failureCode,
    "COMMAND_TIMED_OUT",
  );
  cleanup(root);
});

test("a command that exceeds the output limit is killed and yields no digest", async () => {
  const { sandbox, workspace, root } = await fixture();
  const result = await sandbox.runCommand(workspace, {
    program: "pnpm",
    commandArguments: ["loud"],
    workingDirectory: ".",
  });

  assert.equal(result.outcome, "killed");
  assert.equal(
    result.outputDigest,
    null,
    "a digest of truncated output would attach provenance to nothing",
  );
  assert.equal(
    sandbox.audit(workspace).at(-1)?.failureCode,
    "OUTPUT_LIMIT_EXCEEDED",
  );
  cleanup(root);
});

test("a command working directory outside the workspace is refused", async () => {
  const { sandbox, workspace, root } = await fixture();
  assert.equal(
    await refusalCode(() =>
      sandbox.runCommand(workspace, {
        program: "pnpm",
        commandArguments: ["test"],
        workingDirectory: "../..",
      }),
    ),
    "PATH_OUTSIDE_WORKSPACE",
  );
  cleanup(root);
});

test("an artifact records immutable metadata with provenance", async () => {
  const { sandbox, workspace, root } = await fixture();
  await sandbox.writeFile(workspace, {
    projectRelativePath: "dist/game.html",
    contents: "<!doctype html>",
  });
  const artifact = await sandbox.recordArtifact(
    workspace,
    "dist/game.html",
    "build",
    COMMIT,
  );

  assert.match(artifact.contentDigest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(artifact.sizeBytes, 15);
  assert.equal(artifact.sourceCommit, COMMIT);
  // The body is not part of the record (INV-014 asks for traceability, not
  // for the bytes to travel with the metadata).
  assert.equal(JSON.stringify(artifact).includes("doctype"), false);
  cleanup(root);
});

test("an artifact from outside the workspace is refused", async () => {
  const { sandbox, workspace, root } = await fixture();
  assert.equal(
    await refusalCode(() =>
      sandbox.recordArtifact(workspace, "../outside.txt", "build", COMMIT),
    ),
    "PATH_OUTSIDE_WORKSPACE",
  );
  assert.equal(
    await refusalCode(() =>
      sandbox.recordArtifact(workspace, "dist/missing.html", "build", COMMIT),
    ),
    "NOT_FOUND",
  );
  cleanup(root);
});

test("disposal removes everything and the handle stops working", async () => {
  const { sandbox, workspace, root } = await fixture();
  await sandbox.writeFile(workspace, {
    projectRelativePath: "src/a.ts",
    contents: "x",
  });
  const directory = path.join(root, workspace.workspaceId);
  assert.equal(fs.existsSync(directory), true);

  await sandbox.dispose(workspace);
  assert.equal(fs.existsSync(directory), false);

  // A handle outlives the workspace it names, and reusing one is how state from
  // a finished run leaks into the next.
  assert.equal(
    await refusalCode(() =>
      sandbox.writeFile(workspace, {
        projectRelativePath: "src/b.ts",
        contents: "x",
      }),
    ),
    "WORKSPACE_DISPOSED",
  );
  cleanup(root);
});

test("two workspaces cannot see each other", async () => {
  const { sandbox, workspace, root } = await fixture();
  const other = await sandbox.create({
    runId: "run_demo_0002",
    projectId: "project_demo_01",
    policy: POLICY,
  });

  await sandbox.writeFile(workspace, {
    projectRelativePath: "secret.txt",
    contents: "first run only",
  });

  assert.notEqual(other.workspaceId, workspace.workspaceId);
  assert.equal(
    fs.existsSync(path.join(root, other.workspaceId, "secret.txt")),
    false,
  );
  // Reaching the sibling by name is a traversal, and it is refused as one.
  assert.equal(
    await refusalCode(() =>
      sandbox.recordArtifact(
        other,
        `../${workspace.workspaceId}/secret.txt`,
        "build",
        COMMIT,
      ),
    ),
    "PATH_OUTSIDE_WORKSPACE",
  );
  cleanup(root);
});

test("every refusal is audited with what was attempted, never with content", async () => {
  const { sandbox, workspace, root } = await fixture();
  await refusalCode(() =>
    sandbox.writeFile(workspace, {
      projectRelativePath: "../escaped.txt",
      contents: "sentinel-must-not-be-audited",
    }),
  );

  const entries = sandbox.audit(workspace);
  const refusal = entries.at(-1);
  assert.equal(refusal?.outcome, "refused");
  assert.equal(refusal?.failureCode, "PATH_OUTSIDE_WORKSPACE");
  assert.equal(refusal?.detail, "../escaped.txt");
  assert.equal(
    JSON.stringify(entries).includes("sentinel-must-not-be-audited"),
    false,
  );
  cleanup(root);
});
