import assert from "node:assert/strict";
import { test } from "node:test";

import { SseReader } from "./sse.ts";

/** Server-sent events cut wherever the network cuts them. */

test("a frame split across chunks arrives once, whole", () => {
  const reader = new SseReader();
  assert.deepEqual(reader.push("id: 3\nevent: ru"), []);
  assert.deepEqual(reader.push('n\ndata: {"a":1}\n\n'), [
    { event: "run", id: "3", data: '{"a":1}' },
  ]);
});

test("several frames in one chunk all arrive, in order", () => {
  const reader = new SseReader();
  const frames = reader.push(
    'event: manifest\ndata: {}\n\nid: 1\nevent: run\ndata: {"s":1}\n\n',
  );
  assert.deepEqual(
    frames.map((one) => one.event),
    ["manifest", "run"],
  );
});

test("a heartbeat comment is not a frame", () => {
  const reader = new SseReader();
  assert.deepEqual(reader.push(": keep-alive\n\n"), []);
});

test("windows line endings read the same", () => {
  const reader = new SseReader();
  assert.deepEqual(reader.push("event: end\r\ndata: {}\r\n\r\n"), [
    { event: "end", id: null, data: "{}" },
  ]);
});

test("half a frame at the end is held, not delivered", () => {
  const reader = new SseReader();
  assert.deepEqual(reader.push('event: run\ndata: {"partial":'), []);
});
