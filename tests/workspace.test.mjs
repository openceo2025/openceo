import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  expandWorkspaceGlobs,
  parseWorkspacePackageGlobs,
} from "../scripts/lib/workspace.mjs";

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

test("the repository workspace file parses to its declared globs", () => {
  const globs = parseWorkspacePackageGlobs(
    fs.readFileSync(path.join(repositoryRoot, "pnpm-workspace.yaml"), "utf8"),
  );
  assert.deepEqual(globs, ["apps/*", "packages/*", "packages/integrations/*"]);
});

test("comments, blank lines, and quoting styles are handled", () => {
  const globs = parseWorkspacePackageGlobs(
    [
      "# leading comment",
      "packages:",
      "  # a comment inside the list",
      '  - "apps/*"',
      "",
      "  - 'packages/*'",
      "  - tools/cli",
      "",
      "onlyBuiltDependencies: []",
      "  - never/reached",
    ].join("\n"),
  );
  assert.deepEqual(globs, ["apps/*", "packages/*", "tools/cli"]);
});

test("a missing or empty packages list fails closed", () => {
  assert.throws(
    () => parseWorkspacePackageGlobs("onlyBuiltDependencies: []\n"),
    /top-level `packages:` sequence/,
  );
  assert.throws(
    () => parseWorkspacePackageGlobs("packages:\n\nother: 1\n"),
    /declares no workspace packages/,
  );
});

test("an unsupported entry shape fails closed instead of being skipped", () => {
  assert.throws(
    () => parseWorkspacePackageGlobs("packages:\n  - name: apps/*\n"),
    /Unsupported entry/,
  );
});

test("globs expand to directories that exist", () => {
  const listDirectories = (parent) =>
    ({ packages: ["domain", "contracts"], apps: [] })[parent] ?? [];

  assert.deepEqual(
    expandWorkspaceGlobs(
      ["apps/*", "packages/*", "tools/cli"],
      listDirectories,
    ),
    ["packages/contracts", "packages/domain", "tools/cli"],
  );
});

test("a glob deeper than one level is rejected rather than guessed", () => {
  assert.throws(
    () => expandWorkspaceGlobs(["packages/**/src"], () => []),
    /Unsupported workspace glob/,
  );
});
