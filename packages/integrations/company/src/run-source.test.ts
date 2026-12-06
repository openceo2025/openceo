import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runSource } from "./run-source.ts";
test("source identity includes dirty and same-name untracked content, excluding the generated index", async () => {
  const root = await mkdtemp(join(tmpdir(), "openceo-source-"));
  const git = (args: string[]) =>
    execFileSync("git", args, { cwd: root, windowsHide: true, stdio: "pipe" });
  try {
    assert.equal((await runSource(root)).status, "unknown");
    git(["init"]);
    await writeFile(join(root, "source.ts"), "export const value=1;\n");
    git(["add", "source.ts"]);
    git([
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=fixture@example.invalid",
      "commit",
      "-m",
      "fixture",
    ]);
    const clean = await runSource(root);
    assert.equal(clean.status, "known");
    await writeFile(join(root, "source.ts"), "export const value=2;\n");
    const dirty = await runSource(root);
    assert.notEqual(clean.digest, dirty.digest);
    await writeFile(join(root, "new.ts"), "one");
    const first = await runSource(root);
    await writeFile(join(root, "new.ts"), "two");
    const second = await runSource(root);
    assert.notEqual(first.digest, second.digest);
    await mkdir(join(root, ".codegraph-openceo"));
    await writeFile(
      join(root, ".codegraph-openceo", "index.json"),
      "generated",
    );
    assert.equal((await runSource(root)).digest, second.digest);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
