import path from "node:path";
import { fileURLToPath } from "node:url";

import { handedOut, nextId } from "./lib/next-id.mjs";

/**
 * New task ids and ADR numbers, from one place for every worktree.
 *
 *   corepack pnpm run id next CO [--for <who>]
 *   corepack pnpm run id next ADR [--for <who>]
 *   corepack pnpm run id list
 *
 * `next` prints the number to use and records it, so nobody else in another
 * worktree or branch takes it. Take the number before writing the task or the
 * ADR, and use exactly what it prints.
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [command, kind, ...rest] = process.argv.slice(2);
const forAt = rest.indexOf("--for");
const who = forAt >= 0 ? (rest[forAt + 1] ?? "") : path.basename(process.cwd());

if (command === "next" && kind) {
  try {
    console.log(nextId(process.cwd() || root, kind, who));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
} else if (command === "list") {
  console.log(JSON.stringify(handedOut(process.cwd() || root), null, 2));
} else {
  console.error(
    "usage: corepack pnpm run id next <CO|ADR> [--for <who>] | id list",
  );
  process.exit(2);
}
