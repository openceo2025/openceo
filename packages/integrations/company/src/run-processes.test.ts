import assert from "node:assert/strict";
import test from "node:test";

import { windowsRunProcesses } from "./run-processes.ts";

// Nothing here reads or ends a real process: only what is refused before
// PowerShell would be started (ADR 0114).

test("a run id that is not one Mind Atlas makes finds nothing", async () => {
  assert.deepEqual(await windowsRunProcesses.find(""), []);
  assert.deepEqual(await windowsRunProcesses.find("x"), []);
  assert.deepEqual(
    await windowsRunProcesses.find("run-0001'; Stop-Process -Id 4 #"),
    [],
  );
});

test("this server and its parent are never ended", async () => {
  assert.equal(await windowsRunProcesses.end([]), 0);
  assert.equal(
    await windowsRunProcesses.end([process.pid, process.ppid, 0, -1, 1.5]),
    0,
  );
});
