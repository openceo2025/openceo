import assert from "node:assert/strict";
import test from "node:test";
import { findPrivate } from "../scripts/lib/public-check.mjs";

const kinds = (text) => findPrivate(text).map((one) => one.kind);

test("an account name in a path is found, a placeholder is not (ADR 0151)", () => {
  assert.deepEqual(kinds(String.raw`cd C:\Users\tarou\work\OpenCEO`), [
    "account name in a path",
  ]);
  assert.deepEqual(kinds(String.raw`"C:\\Users\\tarou\\AppData"`), [
    "account name in a path",
  ]);
  assert.deepEqual(kinds("open /Users/hanako/notes and /home/jirou/x"), [
    "account name in a path",
    "account name in a path",
  ]);
  assert.deepEqual(
    kinds(String.raw`C:\Users\owner\x C:/Users/you/y /home/owner/z`),
    [],
  );
  // A route in an application is not somebody's home.
  assert.deepEqual(kinds("GET /api/home/feed and docs/home/index.md"), []);
});

test("a PC or an address on a private network is found, the examples are not (ADR 0151)", () => {
  assert.deepEqual(kinds("https://my-desktop.netbird.cloud:3443/"), [
    "host on a private network",
  ]);
  assert.deepEqual(kinds("the PC is 100.91.12.7 on wt0"), [
    "address on a private network",
  ]);
  assert.deepEqual(
    kinds(
      "home-pc.netbird.cloud 100.72.10.5 100.64.0.1 100.127.255.254 100.128.0.1",
    ),
    [],
  );
  // Outside the range, and a version that only looks like an address.
  assert.deepEqual(kinds("192.168.0.12 and 8.8.8.8 and 1100.70.1.2"), []);
});

test("a mailbox is found; reserved domains and package versions are not (ADR 0151)", () => {
  assert.deepEqual(kinds("ask someone@gmail.com"), ["mail address"]);
  assert.deepEqual(
    kinds(
      "person@example.com t@example.invalid noreply@anthropic.com next@16.3.0 @openceo/web 1234+bot@users.noreply.github.com",
    ),
    [],
  );
});

test("each finding says where (ADR 0151)", () => {
  assert.deepEqual(findPrivate("ok\nmail a@b.co\n"), [
    { line: 2, kind: "mail address", found: "a@b.co" },
  ]);
});
