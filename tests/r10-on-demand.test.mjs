import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { r10OnDemandEnv } from "../scripts/start-r10-pet.mjs";

test("company R10 startup requires lifecycle support and always selects on-demand", () => {
  const dir = mkdtempSync(join(tmpdir(), "r10-start-"));
  try {
    assert.throws(() => r10OnDemandEnv(dir, {}), /on-demand/u);
    const source = join(dir, "src", "r10", "judge");
    mkdirSync(source, { recursive: true });
    writeFileSync(join(source, "lifecycle.py"), "support");
    writeFileSync(join(source, "server.py"), "OnDemandLlama");
    const env = { PATH: "kept", R10_GPU_LIFECYCLE: "resident" };
    assert.deepEqual(r10OnDemandEnv(dir, env), {
      PATH: "kept",
      R10_GPU_LIFECYCLE: "on-demand",
    });
    assert.equal(env.R10_GPU_LIFECYCLE, "resident");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
