import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { defaultToolProfiles } from "./default-tools.ts";
import { parseProfiles, scopedRunTools } from "./scoped-tools.ts";
import { fixtureWindow } from "./managed-desktop.ts";

test("normal work receives all four exact-run adapters without a per-employee config file", async () => {
  const root = await mkdtemp(join(tmpdir(), "openceo-defaults-"));
  try {
    const paths = {
      repository: root,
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
