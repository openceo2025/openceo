import { spawnSync } from "node:child_process";
import {
  existsSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

/**
 * Task ids and ADR numbers handed out in one place.
 *
 * Agents in different worktrees used to pick the next number each from what
 * they saw, and two of them took CO-081 and ADR 0107 for different work. The
 * next number is the largest anywhere in this repository plus one: every
 * worktree as it is on disk (committed or not), every local branch, and every
 * number already handed out. What is handed out is written beside the
 * repository's shared `.git`, under a lock, so two agents asking at once get
 * two numbers.
 */

const TASK = /"id":\s*"([A-Z]+)-(\d+)"/gu;
const ADR = /^(\d{4})-.+\.md$/u;
const DECISIONS = "docs/decisions";
const BACKLOG = "tasks/backlog.json";

/** The largest number for each task prefix, and for ADRs, in some text. */
export function numbersIn(backlogText, decisionNames) {
  const found = new Map();
  for (const match of backlogText.matchAll(TASK)) {
    const [, prefix, digits] = match;
    found.set(prefix, Math.max(found.get(prefix) ?? 0, Number(digits)));
  }
  for (const name of decisionNames) {
    const match = ADR.exec(name);
    if (match)
      found.set("ADR", Math.max(found.get("ADR") ?? 0, Number(match[1])));
  }
  return found;
}

/** The next id after the largest seen, as written in this repository. */
export function formatId(kind, number) {
  return kind === "ADR"
    ? String(number).padStart(4, "0")
    : `${kind}-${String(number).padStart(3, "0")}`;
}

function git(cwd, args) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  return result.status === 0 ? result.stdout : null;
}

function merge(into, from) {
  for (const [key, value] of from)
    into.set(key, Math.max(into.get(key) ?? 0, value));
}

/** Every number used in the repository that `cwd` belongs to. */
export function usedNumbers(cwd) {
  const used = new Map();
  const listing = git(cwd, ["worktree", "list", "--porcelain"]) ?? "";
  for (const line of listing.split("\n")) {
    if (!line.startsWith("worktree ")) continue;
    const folder = line.slice("worktree ".length).trim();
    const backlog = path.join(folder, BACKLOG);
    const decisions = path.join(folder, DECISIONS);
    merge(
      used,
      numbersIn(
        existsSync(backlog) ? readFileSync(backlog, "utf8") : "",
        existsSync(decisions) ? readdirSync(decisions) : [],
      ),
    );
  }
  const branches = (
    git(cwd, ["for-each-ref", "--format=%(refname:short)", "refs/heads"]) ?? ""
  )
    .split("\n")
    .map((one) => one.trim())
    .filter(Boolean);
  for (const branch of branches) {
    merge(
      used,
      numbersIn(
        git(cwd, ["show", `${branch}:${BACKLOG}`]) ?? "",
        (
          git(cwd, ["ls-tree", "--name-only", `${branch}:${DECISIONS}`]) ?? ""
        ).split("\n"),
      ),
    );
  }
  return used;
}

/** Where handed-out numbers are kept: beside the shared `.git` of all worktrees. */
export function ledgerOf(cwd) {
  const common = git(cwd, [
    "rev-parse",
    "--path-format=absolute",
    "--git-common-dir",
  ]);
  if (!common) throw new Error("This is not inside a Git repository.");
  return path.join(common.trim(), "openceo-ids.json");
}

function readLedger(file) {
  try {
    const value = JSON.parse(readFileSync(file, "utf8"));
    return value && typeof value === "object" && !Array.isArray(value)
      ? value
      : {};
  } catch {
    return {};
  }
}

function withLock(file, run) {
  const lock = `${file}.lock`;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      writeFileSync(lock, String(Date.now()), { flag: "wx" });
    } catch {
      // Somebody else is handing one out; a stale lock older than a minute is
      // from a process that died.
      const age = Date.now() - Number(readFileSafe(lock));
      if (Number.isFinite(age) && age > 60_000) rmSync(lock, { force: true });
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
      continue;
    }
    try {
      return run();
    } finally {
      rmSync(lock, { force: true });
    }
  }
  throw new Error("Could not take the lock for new numbers; try again.");
}

function readFileSafe(file) {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

/**
 * Hands out the next number of a kind (`CO`, another task prefix, or `ADR`)
 * and records who took it.
 */
export function nextId(cwd, kind, who, now = new Date()) {
  if (!/^(ADR|[A-Z]{2,5})$/u.test(kind))
    throw new Error(`Unknown kind: ${kind}`);
  const file = ledgerOf(cwd);
  return withLock(file, () => {
    const ledger = readLedger(file);
    const taken = Array.isArray(ledger[kind]) ? ledger[kind] : [];
    const largest = Math.max(
      usedNumbers(cwd).get(kind) ?? 0,
      ...taken.map((one) => Number(one.number) || 0),
    );
    const number = largest + 1;
    const id = formatId(kind, number);
    ledger[kind] = [...taken, { number, id, by: who, at: now.toISOString() }];
    writeFileSync(file, `${JSON.stringify(ledger, null, 2)}\n`);
    return id;
  });
}

/** What has been handed out, newest last. */
export function handedOut(cwd) {
  return readLedger(ledgerOf(cwd));
}
