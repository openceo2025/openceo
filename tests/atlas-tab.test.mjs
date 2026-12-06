import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  atlasTabFor,
  atlasTabLine,
  decideAtlasTab,
} from "../scripts/lib/atlas-tab.mjs";

const kept = {
  browserOnline: false,
  openIsSpace: true,
  writesWithoutBrowser: true,
  copy: { rootId: "atlas-root", title: "メモ", nodeCount: 346, updatedAt: "" },
};

test("a notebook kept on this PC: the Mind Atlas tab is not opened", () => {
  assert.deepEqual(atlasTabFor({}, kept), { open: false, reason: "kept" });
});

test("no notebook yet, a company's first start: the tab opens as before", () => {
  assert.deepEqual(atlasTabFor({}, { browserOnline: false, copy: null }), {
    open: true,
    reason: "no_notebook",
  });
  assert.equal(
    atlasTabFor({}, { ...kept, copy: { ...kept.copy, nodeCount: 0 } }).open,
    true,
    "an empty copy is no notebook",
  );
  assert.equal(
    atlasTabFor({}, { browserOnline: false, copy: kept.copy }).open,
    true,
    "a notebook not kept as a space still needs a browser for writes",
  );
});

test("a bridge that never answers: the tab opens as before", () => {
  assert.deepEqual(atlasTabFor({}, null), { open: true, reason: "no_bridge" });
});

test("OPENCEO_OPEN_BROWSER=0 still opens nothing, notebook or not", () => {
  for (const status of [kept, { copy: null }, null]) {
    assert.deepEqual(atlasTabFor({ OPENCEO_OPEN_BROWSER: " 0 " }, status), {
      open: false,
      reason: "turned_off",
    });
  }
  assert.equal(atlasTabFor({ OPENCEO_OPEN_BROWSER: "1" }, null).open, true);
});

test("the bridge is asked until it answers, then the answer decides", async () => {
  let asked = 0;
  const decision = await decideAtlasTab({
    env: {},
    readStatus: async () => {
      asked += 1;
      if (asked === 1) throw new Error("ECONNREFUSED");
      if (asked === 2) return null;
      return kept;
    },
    pause: async () => {},
  });
  assert.equal(asked, 3);
  assert.deepEqual(decision, { open: false, reason: "kept" });
});

test("a bridge silent through every try: the tab opens", async () => {
  let asked = 0;
  const decision = await decideAtlasTab({
    env: {},
    readStatus: async () => {
      asked += 1;
      throw new Error("ECONNREFUSED");
    },
    tries: 3,
    pause: async () => {},
  });
  assert.equal(asked, 3);
  assert.deepEqual(decision, { open: true, reason: "no_bridge" });
});

test("turned off, the bridge is not even asked", async () => {
  const decision = await decideAtlasTab({
    env: { OPENCEO_OPEN_BROWSER: "0" },
    readStatus: async () => assert.fail("asked"),
  });
  assert.deepEqual(decision, { open: false, reason: "turned_off" });
});

test("a launcher stopping stops asking", async () => {
  let asked = 0;
  await decideAtlasTab({
    env: {},
    readStatus: async () => {
      asked += 1;
      throw new Error("ECONNREFUSED");
    },
    pause: async () => {},
    stopped: () => asked >= 2,
  });
  assert.equal(asked, 2);
});

test("the window says why, except when turned off", () => {
  assert.match(atlasTabLine({ reason: "kept" }), /開きません/u);
  assert.match(atlasTabLine({ reason: "no_notebook" }), /最初の1回/u);
  assert.match(atlasTabLine({ reason: "no_bridge" }), /開きます/u);
  assert.equal(atlasTabLine({ reason: "turned_off" }), "");
});

test("the launcher decides with this, and still opens the office's way back", () => {
  const source = readFileSync(
    new URL("../scripts/company.mjs", import.meta.url),
    "utf8",
  );
  assert.match(source, /decideAtlasTab\(/u);
  assert.match(source, /\/api\/atlas-link\/status/u);
  assert.match(source, /if \(!decision\.open \|\| stopping\) return;/u);
  assert.match(source, /\?from=openceo&return=/u);
});
