import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { defaultToolProfiles } from "./default-tools.ts";
import { parseProfiles, scopedRunTools } from "./scoped-tools.ts";
import { fixtureWindow } from "./managed-desktop.ts";

// This file's own process: what the PC running the tests names is not
// part of what is tested.
delete process.env["OPENCEO_R10_DIR"];
delete process.env["OPENCEO_ASTRA_DIR"];

/**
 * Puts the adapters' scripts next to a repository at `root/OpenCEO`, as
 * their folders sit on a PC that has them (ADR 0152).
 */
async function adapters(
  root: string,
  which: readonly ("r10" | "astra" | "published")[],
): Promise<void> {
  const folders = {
    r10: join(root, "r10", "tools"),
    astra: join(root, "r10_conpe", "astra", "tools"),
    published: join(root, "desktop-task-memory", "tools"),
  };
  for (const one of which) {
    await mkdir(folders[one], { recursive: true });
    await writeFile(
      join(
        folders[one],
        one === "r10" ? "r10_memory_mcp.py" : "r10_knowledge.py",
      ),
      "",
    );
  }
}

/** The kinds a run of a repository at `root/OpenCEO` is given. */
function kindsAt(root: string, python: string): string[] {
  return defaultToolProfiles("employee", "project", root, {
    repository: join(root, "OpenCEO"),
    data: join(root, "data"),
    python,
  }).map((profile) => profile.kind);
}

test("normal work receives all four exact-run adapters without a per-employee config file", async () => {
  const root = await mkdtemp(join(tmpdir(), "openceo-defaults-"));
  try {
    await adapters(root, ["r10", "astra"]);
    const paths = {
      repository: join(root, "OpenCEO"),
      data: join(root, "data"),
      python: process.execPath,
    };
    const automatic = (employee: string, project: string, folder: string) =>
      defaultToolProfiles(employee, project, folder, paths);
    const select = scopedRunTools("", join(root, "measures"), automatic);
    assert.deepEqual(await select("employee", undefined, "run-1"), []);
    const servers = await select(
      "employee",
      { id: "project", folder: root },
      "run-1",
    );
    assert.equal(servers.length, 4);
    const profiles = servers.map((server) =>
      JSON.parse(server.env!["OPENCEO_SCOPED_PROFILE"]!),
    );
    assert.deepEqual(
      profiles.map((profile) => profile.kind),
      ["codegraph", "r10-pet", "r10-astra", "desktop-fixture"],
    );
    for (const profile of profiles) {
      assert.deepEqual(profile.employees, ["employee"]);
      assert.deepEqual(profile.projects, ["project"]);
      assert.equal(profile.root, root);
    }
    assert.equal(profiles[0].autoIndex, true);
    assert.equal(profiles[3].managedFixture, true);
    assert(!JSON.stringify(profiles).includes("start-embedding"));
    assert.equal(parseProfiles({ schemaVersion: 1, profiles }).length, 4);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("managed desktop binds only one exact fixture title and never an unrelated or ambiguous document", () => {
  const filename = "OpenCEO-agent-desktop-fixture-example.txt";
  assert.equal(
    fixtureWindow(
      { data: [{ id: "w-a1", title: filename + " - Notepad" }] },
      filename,
    ),
    "w-a1",
  );
  assert.equal(
    fixtureWindow(
      { data: [{ id: "w-a1", title: "private notes - Notepad" }] },
      filename,
    ),
    null,
  );
  assert.equal(
    fixtureWindow(
      {
        data: [
          { id: "w-a1", title: filename },
          { id: "w-b2", title: filename },
        ],
      },
      filename,
    ),
    null,
  );
});

test("native desktop observations keep usable refs inside the context budget", async () => {
  const { compactDesktopObservation } =
    await import("./desktop-observation.ts");
  const native = {
    ok: true,
    data: {
      complete: true,
      snapshot_id: "sexample",
      tree: {
        children: Array.from({ length: 80 }, (_, index) => ({
          ref_id: `@sexample:e${index}`,
          role: "textfield",
          name: `field ${index}`,
          value: "x".repeat(1000),
        })),
      },
    },
  };
  const output = compactDesktopObservation({
    content: [{ type: "text", text: JSON.stringify(native) }],
    structuredContent: native,
  });
  assert(JSON.stringify(output).length < 8000);
  assert(JSON.stringify(output).includes("@sexample:e0"));
  const data = JSON.parse(
    (output as { content: { text: string }[] }).content[0]!.text,
  ).data;
  assert.equal(data.complete, false);
  assert(data.omitted > 0);
});

test("a PC without R10 and Desktop Task Memory gives the other two adapters, and no failure (ADR 0152)", async () => {
  const root = await mkdtemp(join(tmpdir(), "openceo-defaults-"));
  try {
    assert.deepEqual(kindsAt(root, process.execPath), [
      "codegraph",
      "desktop-fixture",
    ]);
    // Each is given as soon as its script is there.
    await adapters(root, ["r10"]);
    assert.deepEqual(kindsAt(root, process.execPath), [
      "codegraph",
      "r10-pet",
      "desktop-fixture",
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Desktop Task Memory is found under the name it is published by (ADR 0152)", async () => {
  const root = await mkdtemp(join(tmpdir(), "openceo-defaults-"));
  try {
    await adapters(root, ["published"]);
    const astra = defaultToolProfiles("employee", "project", root, {
      repository: join(root, "OpenCEO"),
      data: join(root, "data"),
      python: process.execPath,
    }).find((profile) => profile.kind === "r10-astra");
    assert.ok(astra);
    const folder = join(root, "desktop-task-memory");
    assert.ok(astra.args?.includes(join(folder, "tools", "r10_knowledge.py")));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("without Python the adapters that need it are left out (ADR 0152)", async () => {
  const root = await mkdtemp(join(tmpdir(), "openceo-defaults-"));
  try {
    await adapters(root, ["r10", "astra"]);
    assert.deepEqual(kindsAt(root, ""), ["codegraph", "desktop-fixture"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
