import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

/** Touching a notification, as the service worker answers it. */

interface Window {
  readonly url: string;
  readonly said: unknown[];
  focused: boolean;
  focus(): Promise<void>;
  postMessage(message: unknown): void;
}

function windowAt(url: string): Window {
  const said: unknown[] = [];
  return {
    url,
    said,
    focused: false,
    async focus() {
      this.focused = true;
    },
    postMessage: (message) => said.push(message),
  };
}

async function touch(data: unknown, windows: Window[]): Promise<string[]> {
  const opened: string[] = [];
  const listeners = new Map<string, (event: unknown) => void>();
  runInNewContext(
    readFileSync(new URL("../../public/notify-sw.js", import.meta.url), "utf8"),
    {
      URL,
      self: {
        addEventListener: (name: string, run: (event: unknown) => void) =>
          listeners.set(name, run),
        clients: {
          matchAll: async () => windows,
          openWindow: async (url: string) => opened.push(url),
        },
      },
    },
  );
  let done: Promise<unknown> = Promise.resolve();
  listeners.get("notificationclick")?.({
    notification: { data, close: () => undefined },
    waitUntil: (work: Promise<unknown>) => {
      done = work;
    },
  });
  await done;
  return opened;
}

test("a decision opens its page and leaves the office as it is (ADR 0175)", async () => {
  const office = windowAt("http://localhost:3000/");
  const data = { call: "decision:e1:d-1", page: "/report/d-1/" };
  assert.deepEqual(await touch(data, [office]), ["/report/d-1/"]);
  assert.deepEqual([office.focused, office.said], [false, []]);
  // Its page already open comes back instead of a second one.
  const page = windowAt("http://localhost:3000/report/d-1/");
  assert.deepEqual(await touch(data, [office, page]), []);
  assert.equal(page.focused, true);
});

test("any other call comes back to the office, and no other address is opened", async () => {
  const office = windowAt("http://localhost:3000/");
  const data = { call: "reply:e1:t1", page: "https://example.com/" };
  assert.deepEqual(await touch(data, [office]), []);
  assert.equal(office.focused, true);
  assert.equal(JSON.stringify(office.said), '[{"call":"reply:e1:t1"}]');
  assert.deepEqual(await touch(data, []), ["/#call=reply%3Ae1%3At1"]);
});
