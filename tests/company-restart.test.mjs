import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  RESTART,
  afterFall,
  atlasDevCommand,
} from "../scripts/lib/company-restart.mjs";

test("a part that stops on its own starts again; five falls in ten minutes stop the company", () => {
  let falls = [];
  const start = 1_000_000;
  for (let n = 1; n <= RESTART.limit; n += 1) {
    const next = afterFall(falls, start + n * 1000);
    assert.equal(next.restart, true, `fall ${String(n)} starts again`);
    assert.equal(next.delayMs, 5000);
    falls = next.falls;
  }
  assert.equal(afterFall(falls, start + 10_000).restart, false);
  // Falls older than the window are forgotten.
  assert.equal(
    afterFall(falls, start + RESTART.windowMs + 10_000).restart,
    true,
  );
});

test("Mind Atlas's dev server gets OpenCEO's config only where it has its own", () => {
  const atlas = mkdtempSync(path.join(tmpdir(), "openceo-atlas-"));
  const root = path.join(tmpdir(), "OpenCEO");
  try {
    assert.equal(
      atlasDevCommand(atlas, root),
      "npm run dev -- --port 5173 --strictPort",
    );
    writeFileSync(path.join(atlas, "vite.config.ts"), "export default {};");
    assert.equal(
      atlasDevCommand(atlas, root),
      `npm run dev -- --config "${path.join(root, "scripts", "atlas-vite.config.mjs")}" --port 5173 --strictPort`,
    );
  } finally {
    rmSync(atlas, { recursive: true, force: true });
  }
});
