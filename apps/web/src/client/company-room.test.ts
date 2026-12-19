import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DEFAULT_ATLAS_URL,
  addressOfRoom,
  atlasLink,
  atlasUrl,
  officeSource,
  roomInAddress,
  seenStore,
  type StorageLike,
} from "./company-room.ts";

function memory(): StorageLike & { items: Map<string, string> } {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
  };
}

const refusing: StorageLike = {
  getItem() {
    throw new Error("blocked");
  },
  setItem() {
    throw new Error("blocked");
  },
  removeItem() {
    throw new Error("blocked");
  },
};

test("the owner's room is the office unless another is chosen by name", () => {
  assert.equal(officeSource(undefined), "company");
  assert.equal(officeSource(""), "company");
  assert.equal(officeSource("company"), "company");
  assert.equal(officeSource(" mind-atlas "), "mind-atlas");
  assert.equal(officeSource("events"), "events");
  assert.equal(officeSource("something else"), "company");
});

test("the PC only ever leads to this machine", () => {
  assert.equal(atlasUrl(undefined), DEFAULT_ATLAS_URL);
  assert.equal(atlasUrl("http://localhost:5174/"), "http://localhost:5174/");
  assert.equal(
    atlasUrl("http://127.0.0.1:5173/atlas"),
    "http://127.0.0.1:5173/atlas",
  );
  assert.equal(atlasUrl("https://example.com/"), DEFAULT_ATLAS_URL);
  assert.equal(atlasUrl("javascript:alert(1)"), DEFAULT_ATLAS_URL);
  assert.equal(atlasUrl("not a url"), DEFAULT_ATLAS_URL);
});

test("storage the browser refuses is storage with nothing in it", () => {
  const seen = seenStore(refusing);
  seen.add("t1");
  assert.equal(seen.has("t1"), true, "still read for the rest of the visit");
});

test("read replies are remembered across a reload, and the list stays bounded", () => {
  const storage = memory();
  const first = seenStore(storage);
  first.add("t1");
  assert.equal(seenStore(storage).has("t1"), true);
  for (let n = 0; n < 250; n += 1) first.add(`x${n}`);
  const reloaded = seenStore(storage);
  assert.equal(reloaded.has("t1"), false, "the oldest is forgotten first");
  assert.equal(reloaded.has("x249"), true);
});

test("Mind Atlas is opened with the way back to this office", () => {
  const link = new URL(
    atlasLink("http://127.0.0.1:5173/", "http://localhost:3000/"),
  );
  assert.equal(link.origin, "http://127.0.0.1:5173");
  assert.equal(link.searchParams.get("from"), "openceo");
  assert.equal(link.searchParams.get("return"), "http://localhost:3000/");
});

test("the room looked at is in the address, and the default one is not (CO-178)", () => {
  const at = "http://localhost:3000/?x=1#call=a";
  assert.equal(roomInAddress(at), null);
  const there = addressOfRoom(at, "works");
  assert.equal(there, "/?x=1&room=works#call=a");
  const full = new URL(there, at).href;
  assert.equal(roomInAddress(full), "works");
  assert.equal(addressOfRoom(full, null), "/?x=1#call=a");
});
