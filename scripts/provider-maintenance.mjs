import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  checkProvider,
  probeVersion,
  readRelease,
  observe,
  sourceIdentity,
  summarize,
  verifyOffline,
  withState,
} from "./lib/provider-maintenance.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const usage = `Provider maintenance (manual; offline by default)
  node scripts/provider-maintenance.mjs observe --provider codex|claude [--bin <executable>] [--release-file <json>]
  node scripts/provider-maintenance.mjs verify --provider codex|claude --version <exact-version> [--bin <executable>]
  node scripts/provider-maintenance.mjs status
Only --version is sent to the CLI. No updates, inference or schedules are run.
State: artifacts/provider-maintenance/state.json (local, ignored by Git).`;

function releaseFile(file) {
  if (!file) return undefined;
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    throw new Error("release metadata could not be read as JSON");
  }
}

try {
  const args = process.argv
    .slice(2)
    .filter((arg, index) => index !== 0 || arg !== "--");
  const command = args.shift();
  if (!command || command === "--help") {
    console.log(usage);
  } else {
    const allowed = {
      observe: ["provider", "bin", "release-file"],
      verify: ["provider", "bin", "version"],
      status: [],
    };
    if (!Object.hasOwn(allowed, command)) throw new Error("unknown command");
    const options = {};
    while (args.length) {
      const flag = args.shift();
      const name = flag?.startsWith("--") ? flag.slice(2) : undefined;
      const value = args.shift();
      if (
        !allowed[command].includes(name) ||
        !value ||
        Object.hasOwn(options, name)
      ) {
        throw new Error("invalid or duplicate option");
      }
      options[name] = value;
    }
    if (command !== "status") checkProvider(options.provider);
    const release =
      command === "observe"
        ? readRelease(releaseFile(options["release-file"]), options.provider)
        : undefined;
    const at = new Date().toISOString();
    let outcome;
    const result = withState(root, (state) => {
      if (command === "observe") {
        observe(
          state,
          options.provider,
          probeVersion(options.provider, options.bin, undefined, root),
          release,
          at,
        );
      } else if (command === "verify") {
        outcome = verifyOffline(state, {
          provider: options.provider,
          version: options.version,
          binary: options.bin,
          repositoryRoot: root,
          at,
        });
      }
      return summarize(state, sourceIdentity(root).sourceDigest);
    });
    console.log(JSON.stringify(result, null, 2));
    if (outcome && outcome !== "passed") process.exitCode = 1;
  }
} catch (error) {
  // File/parser errors can contain local input. Keep diagnostics bounded to codes.
  console.error(
    error?.code ? `maintenance failed (${error.code})` : error.message,
  );
  process.exitCode = 1;
}
