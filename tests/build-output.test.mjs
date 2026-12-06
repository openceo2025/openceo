import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("source checkers ignore child build output and still reject real source violations", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "openceo-source-check-"));
  try {
    for (const folder of [
      "scripts/lib",
      "config",
      "apps/web/src",
      "apps/web/.next-child",
    ]) {
      mkdirSync(path.join(directory, folder), { recursive: true });
    }
    symlinkSync(
      path.join(root, "node_modules"),
      path.join(directory, "node_modules"),
      "junction",
    );
    for (const file of [
      "scripts/check-boundaries.mjs",
      "scripts/check-external-io.mjs",
      "scripts/lib/backlog.mjs",
      "scripts/lib/boundaries.mjs",
      "scripts/lib/workspace.mjs",
      "scripts/lib/external-io.mjs",
      "config/architecture-boundaries.json",
    ])
      copyFileSync(path.join(root, file), path.join(directory, file));
    writeFileSync(
      path.join(directory, "pnpm-workspace.yaml"),
      'packages:\n  - "apps/*"\n',
    );
    writeFileSync(
      path.join(directory, "apps/web/package.json"),
      JSON.stringify({ name: "@openceo/web", openceo: { owner: "fixture" } }),
    );
    const source = path.join(directory, "apps/web/src/index.ts");
    writeFileSync(source, "export {};\n");
    writeFileSync(
      path.join(directory, "apps/web/.next-child/compiled.js"),
      'import "stripe";\nimport "node:child_process";\nfetch("https://example.invalid");\n',
    );
    for (const checker of ["check-boundaries.mjs", "check-external-io.mjs"]) {
      const run = () =>
        spawnSync(process.execPath, [`scripts/${checker}`], {
          cwd: directory,
          encoding: "utf8",
          timeout: 20_000,
        });
      const clean = run();
      assert.equal(clean.status, 0, clean.stderr);
      writeFileSync(source, 'import "stripe";\nimport "node:child_process";\n');
      const violation = run();
      assert.equal(violation.status, 1);
      assert.match(violation.stderr, /apps\/web\/src\/index\.ts/u);
      writeFileSync(source, "export {};\n");
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
