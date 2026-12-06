import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { companyCodexEnv } from "./lib/company-codex.mjs";
import { judge, ready, report } from "./lib/company-doctor.mjs";
import { atlasFolder, optionalTools } from "./lib/optional-tools.mjs";

/**
 * Says whether this PC can start the company, and what is missing if not
 * (ADR 0152). It reads; it installs, starts and changes nothing.
 *
 *   corepack pnpm run company:doctor
 *
 * The same variables as the company: MIND_ATLAS_DIR, MIND_ATLAS_CODEX_BIN,
 * OPENCEO_ASTRA_DIR, OPENCEO_DATA_DIR.
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** The first line `where`/`which` prints for a command, or "". */
function onPath(command) {
  const finder = process.platform === "win32" ? "where" : "which";
  const result = spawnSync(finder, [command], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 10_000,
  });
  if (result.status !== 0) return "";
  return (
    result.stdout
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .find((line) => line !== "") ?? ""
  );
}

const atlasDir = atlasFolder(root);
const dataDir =
  process.env.OPENCEO_DATA_DIR?.trim() || path.join(homedir(), ".openceo");
const codexEnv = companyCodexEnv({ ...process.env });

const lines = judge({
  platform: process.platform,
  node: process.versions.node,
  wantedNode: readFileSync(path.join(root, ".node-version"), "utf8").trim(),
  installed: existsSync(path.join(root, "node_modules", ".pnpm")),
  atlasDir,
  atlasFound: existsSync(path.join(atlasDir, "package.json")),
  atlasInstalled: existsSync(path.join(atlasDir, "node_modules")),
  codex: codexEnv.MIND_ATLAS_CODEX_BIN?.trim() || onPath("codex"),
  claude: onPath("claude"),
  // The same answer the launcher gets.
  astraDir: optionalTools(root, process.env).astra,
  dataDir,
  dataExists: existsSync(dataDir),
});

console.log(report(lines));
process.exit(ready(lines) ? 0 : 1);
