import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { processIdentity, sameProcess } from "../scripts/lib/child-process.mjs";

test("process identity is stable and rejects PID reuse and legacy PID files", () => {
  const current = processIdentity(process.pid);
  assert.ok(current);
  assert.equal(sameProcess(current, processIdentity(process.pid)), true);
  assert.equal(sameProcess(process.pid, current), false);
  assert.equal(
    sameProcess({ ...current, fingerprint: "0".repeat(64) }, current),
    false,
  );
  assert.equal(sameProcess(current, null), false);
  assert.equal(processIdentity(-1), null);
});

test("child:stop never kills an unrelated process named in an old PID file", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "openceo-child-stop-"));
  try {
    for (const saved of [
      process.pid,
      { pid: process.pid, fingerprint: "0".repeat(64) },
    ]) {
      writeFileSync(path.join(directory, "child.pid"), JSON.stringify(saved));
      const result = spawnSync(process.execPath, ["scripts/child-stop.mjs"], {
        env: { ...process.env, OPENCEO_CHILD_DATA_DIR: directory },
        encoding: "utf8",
        timeout: 20_000,
      });
      assert.equal(result.status, 1);
      assert.match(result.stderr, /何も止めませんでした/u);
      assert.doesNotThrow(() => process.kill(process.pid, 0));
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("child:stop stops the recorded process while leaving its sibling alive", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "openceo-child-owned-"));
  const fixture = spawn(
    process.execPath,
    ["-e", "setInterval(() => {}, 1000)"],
    { stdio: "ignore" },
  );
  const sibling = spawn(
    process.execPath,
    ["-e", "setInterval(() => {}, 1000)"],
    { stdio: "ignore" },
  );
  const exited = once(fixture, "exit");
  try {
    await Promise.all([once(fixture, "spawn"), once(sibling, "spawn")]);
    const identity = processIdentity(fixture.pid);
    assert.ok(identity);
    writeFileSync(path.join(directory, "child.pid"), JSON.stringify(identity));
    const result = spawnSync(process.execPath, ["scripts/child-stop.mjs"], {
      env: { ...process.env, OPENCEO_CHILD_DATA_DIR: directory },
      encoding: "utf8",
      timeout: 20_000,
    });
    assert.equal(result.status, 0, result.stderr);
    await exited;
    assert.doesNotThrow(() => process.kill(sibling.pid, 0));
    assert.equal(existsSync(path.join(directory, "child.pid")), false);
  } finally {
    fixture.kill();
    sibling.kill();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("child:start refuses an occupied port without spawning or writing a PID", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "openceo-child-port-"));
  const listener = createServer();
  try {
    await new Promise((resolve, reject) => {
      listener.once("error", (error) => {
        if (error.code === "EADDRINUSE") resolve();
        else reject(error);
      });
      listener.listen(3100, "127.0.0.1", resolve);
    });
    writeFileSync(
      path.join(directory, "child.json"),
      JSON.stringify({ company: "fixture" }),
    );
    writeFileSync(path.join(directory, "package.json"), "{}");
    const result = spawnSync(process.execPath, ["scripts/child.mjs"], {
      env: {
        ...process.env,
        OPENCEO_CHILD_DATA_DIR: directory,
        MIND_ATLAS_DIR: directory,
        DEEPSEEK_API_KEY: "offline-fixture",
      },
      encoding: "utf8",
      timeout: 20_000,
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /ポート 3100/u);
    assert.equal(existsSync(path.join(directory, "child.pid")), false);
  } finally {
    await new Promise((resolve) => listener.close(resolve));
    rmSync(directory, { recursive: true, force: true });
  }
});
