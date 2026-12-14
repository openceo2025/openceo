import assert from "node:assert/strict";
import test from "node:test";

import { ARTIFACT_TOOLS, roomSettingsWith } from "./room-settings.ts";

/**
 * The room's Claude Code settings carry the owner's choice of the Artifact
 * tools (CO-139, ADR 0165), and leave everything else as it was.
 */

test("off denies the Artifact tools; on takes them back out, keeping the rest (ADR 0165)", () => {
  // No file and on: nothing is written.
  assert.equal(roomSettingsWith(null, "on"), null);
  const off = roomSettingsWith(null, "off");
  assert.deepEqual(off, { permissions: { deny: [...ARTIFACT_TOOLS] } });
  // Somebody else's settings stay; the tools are not listed twice.
  const theirs = {
    model: "x",
    permissions: { deny: ["WebFetch", "Artifact"], allow: ["Read"] },
  };
  assert.deepEqual(roomSettingsWith(theirs, "off"), {
    model: "x",
    permissions: { deny: ["WebFetch", ...ARTIFACT_TOOLS], allow: ["Read"] },
  });
  assert.deepEqual(roomSettingsWith(off, "on"), { permissions: { deny: [] } });
  assert.deepEqual(roomSettingsWith(theirs, "on"), {
    model: "x",
    permissions: { deny: ["WebFetch"], allow: ["Read"] },
  });
  // Not an object: written as new.
  assert.deepEqual(roomSettingsWith([1, 2], "off"), {
    permissions: { deny: [...ARTIFACT_TOOLS] },
  });
});
