import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findPrivate } from "./lib/public-check.mjs";

/**
 * Fails when a tracked text file names somebody's account, PC, private
 * address or mailbox (ADR 0151). This repository is public: what is
 * committed is published.
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
/** Files whose text is not ours to write. */
const SKIP = new Set([
  "pnpm-lock.yaml",
  "LICENSE",
  // The check's own examples of what it must find.
  "tests/public-check.test.mjs",
]);

const listed = spawnSync("git", ["ls-files", "-z"], {
  cwd: root,
  encoding: "utf8",
  maxBuffer: 64 * 1024 * 1024,
});
if (listed.status !== 0) {
  console.error("check:public could not list the tracked files.");
  process.exit(1);
}

let files = 0;
const errors = [];
for (const name of listed.stdout.split("\0")) {
  if (!name || SKIP.has(name)) continue;
  let raw;
  try {
    raw = fs.readFileSync(path.join(root, name));
  } catch {
    continue; // Deleted and not yet committed.
  }
  if (raw.subarray(0, 8000).includes(0)) continue;
  files += 1;
  for (const one of findPrivate(raw.toString("utf8"))) {
    errors.push(`${name}:${String(one.line)} ${one.kind}: ${one.found}`);
  }
}

if (errors.length > 0) {
  console.error(
    `check:public found ${String(errors.length)} thing(s) that must not be published:\n`,
  );
  for (const error of errors) console.error(`  ${error}`);
  console.error(
    "\nWrite a placeholder instead (C:\\Users\\owner, home-pc.netbird.cloud, 100.72.x.y, name@example.com).",
  );
  process.exit(1);
}
console.log(`Public check passed: ${String(files)} text file(s).`);
