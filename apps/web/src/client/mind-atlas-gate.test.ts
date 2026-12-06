import assert from "node:assert/strict";
import { test } from "node:test";

import { addressedToThisMachine, mindAtlasGate } from "./mind-atlas-gate.ts";

/**
 * The gate in front of Mind Atlas.
 *
 * Every refusal here stands between a browser and a bridge that can run shell
 * commands. What these fix is that nothing but a read of a run gets through,
 * whatever the method or the path is dressed up as (ADR 0044).
 */

const RUN = "5581f4f5-245c-45c3-a4db-ad41ff853aa4";

test("the three reads pass", () => {
  for (const path of [
    "/api/mind-atlas/agent-runs",
    `/api/mind-atlas/agent-runs/${RUN}`,
    `/api/mind-atlas/agent-runs/${RUN}/events`,
  ]) {
    assert.deepEqual(mindAtlasGate("GET", path), { allow: true }, path);
    assert.deepEqual(mindAtlasGate("HEAD", path), { allow: true }, path);
  }
});

test("no method but a read passes, even on a readable path", () => {
  for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS", "post"]) {
    assert.deepEqual(
      mindAtlasGate(method, "/api/mind-atlas/agent-runs"),
      { allow: false, status: 405 },
      method,
    );
  }
});

test("the routes that change Mind Atlas are refused as writes", () => {
  // Starting a run, stopping one, approving, answering, and acknowledging all
  // live under the same prefix on the bridge.
  for (const suffix of [
    "agent-runs",
    `agent-runs/${RUN}/interrupt`,
    `agent-runs/${RUN}/approvals/request-1`,
    `agent-runs/${RUN}/user-input/request-1`,
    "agent-runs/ack",
    "agent-runtime/ack",
  ]) {
    assert.deepEqual(
      mindAtlasGate("POST", `/api/mind-atlas/${suffix}`),
      { allow: false, status: 405 },
      suffix,
    );
  }
});

test("a read of anything else is not found", () => {
  for (const path of [
    "/api/mind-atlas",
    "/api/mind-atlas/agent-runtime/inbox",
    "/api/mind-atlas/agent-capabilities",
    "/api/mind-atlas/agent-workspace/inspect",
    "/api/mind-atlas/git/push",
    "/api/mind-atlas/ai/respond",
    `/api/mind-atlas/agent-runs/${RUN}/`,
    "/api/mind-atlas/agent-runs/..%2Fack/events",
    "/api/mind-atlas/agent-runs/short/events",
  ]) {
    assert.deepEqual(
      mindAtlasGate("GET", path),
      { allow: false, status: 404 },
      path,
    );
  }
});

test("requests outside the prefix are none of this gate's business", () => {
  assert.deepEqual(mindAtlasGate("POST", "/api/control/v1/commands"), {
    allow: true,
  });
  assert.deepEqual(mindAtlasGate("GET", "/api/mind-atlasx/agent-runs"), {
    allow: true,
  });
});

test("only a request addressed to this machine is forwarded at all", () => {
  for (const host of [
    "localhost:3000",
    "127.0.0.1:3000",
    "[::1]:3000",
    "LOCALHOST",
  ]) {
    assert.equal(addressedToThisMachine(host), true, host);
  }
  for (const host of [
    "192.168.1.20:3000",
    "10.0.0.5",
    "[fd00::1]:3000",
    "localhost.example.com",
    "127.0.0.1.nip.io:3000",
    "",
    null,
  ]) {
    assert.equal(addressedToThisMachine(host), false, String(host));
  }
});
