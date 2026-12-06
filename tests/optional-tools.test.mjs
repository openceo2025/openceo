import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import { atlasFolder, optionalTools } from "../scripts/lib/optional-tools.mjs";

const sibling = join("C:", "work");
const root = join(sibling, "OpenCEO");
const r10Script = join(sibling, "r10", "tools", "r10_memory_mcp.py");
const astraScript = (folder) => join(folder, "tools", "r10_knowledge.py");
const own = join(sibling, "r10_conpe", "astra");
const published = join(sibling, "desktop-task-memory");

/** A PC that has exactly these files. */
const pc = (files) => (file) => files.includes(file);

test("a PC with neither folder has neither integration (ADR 0152)", () => {
  assert.deepEqual(optionalTools(root, {}, pc([])), { r10: "", astra: "" });
});

test("each integration is here when its script is (ADR 0152)", () => {
  assert.deepEqual(optionalTools(root, {}, pc([r10Script])), {
    r10: join(sibling, "r10"),
    astra: "",
  });
  assert.deepEqual(optionalTools(root, {}, pc([astraScript(own)])), {
    r10: "",
    astra: own,
  });
});

test("Desktop Task Memory is found by its published name, after its development folder (ADR 0152)", () => {
  assert.equal(
    optionalTools(root, {}, pc([astraScript(published)])).astra,
    published,
  );
  assert.equal(
    optionalTools(root, {}, pc([astraScript(own), astraScript(published)]))
      .astra,
    own,
  );
});

test("a variable names another folder, and a folder without the script is absent (ADR 0152)", () => {
  const elsewhere = join("D:", "tools", "dtm");
  assert.equal(
    optionalTools(
      root,
      { OPENCEO_ASTRA_DIR: elsewhere },
      pc([astraScript(elsewhere)]),
    ).astra,
    elsewhere,
  );
  // Named, and half-copied: off, instead of failing every run.
  assert.deepEqual(
    optionalTools(
      root,
      { OPENCEO_ASTRA_DIR: elsewhere, OPENCEO_R10_DIR: join("D:", "r10") },
      pc([]),
    ),
    { r10: "", astra: "" },
  );
});

test("Mind Atlas is found under its own name and under the name a clone gets (ADR 0152)", () => {
  const made = join(sibling, "mind_atlas");
  const cloned = join(sibling, "mind-atlas");
  const packageOf = (folder) => join(folder, "package.json");
  assert.equal(atlasFolder(root, {}, pc([packageOf(cloned)])), cloned);
  assert.equal(
    atlasFolder(root, {}, pc([packageOf(made), packageOf(cloned)])),
    made,
  );
  // Neither: one folder to name in what is said.
  assert.equal(atlasFolder(root, {}, pc([])), made);
  // A variable wins, there or not.
  const elsewhere = join("D:", "tools", "atlas");
  assert.equal(
    atlasFolder(root, { MIND_ATLAS_DIR: elsewhere }, pc([packageOf(made)])),
    elsewhere,
  );
});
