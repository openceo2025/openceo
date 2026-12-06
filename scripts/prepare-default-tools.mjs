import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { optionalTools } from "./lib/optional-tools.mjs";

/**
 * Normal startup prepares fixed local adapters before it stops an old company.
 *
 * R10's memory and Desktop Task Memory's knowledge are used when their
 * folders are on this PC, and Python is needed only for them (ADR 0152).
 * Returns which of the two are here.
 */
export function prepareDefaultTools(root, env = process.env) {
  env.OPENCEO_REPOSITORY_DIR = root;
  if (process.platform === "win32" && env.SystemRoot) {
    const modules = join(
      env.SystemRoot,
      "System32",
      "WindowsPowerShell",
      "v1.0",
      "Modules",
    );
    env.PSModulePath = modules + ";" + (env.PSModulePath || "");
  }
  const python = spawnSync(
    env.OPENCEO_PYTHON || "python",
    ["-c", "import sys; print(sys.executable)"],
    {
      encoding: "utf8",
      windowsHide: true,
      timeout: 10000,
    },
  );
  const here = optionalTools(root, env);
  const found = python.status === 0 ? python.stdout.trim() : "";
  if (!found && (here.r10 || here.astra))
    throw new Error("Python is required for R10 knowledge adapters.");
  if (found) env.OPENCEO_PYTHON = found;
  // The server reads the same folders the launcher found.
  if (here.r10) env.OPENCEO_R10_DIR = here.r10;
  if (here.astra) env.OPENCEO_ASTRA_DIR = here.astra;
  const directory = join(root, "artifacts", "run-tools");
  mkdirSync(directory, { recursive: true });
  const pinned = [
    ["agent-desktop", "1.2.0"],
    ["@colbymchenry/codegraph", "1.6.2"],
  ];
  const installed = pinned.every(([name, version]) => {
    try {
      return (
        JSON.parse(
          readFileSync(
            join(directory, "node_modules", name, "package.json"),
            "utf8",
          ),
        ).version === version
      );
    } catch {
      return false;
    }
  });
  const shell = env.PWSH_PATH || "powershell";
  const result = spawnSync(
    shell,
    [
      "-NoProfile",
      "-NonInteractive",
      "-File",
      join(root, "scripts", "setup-run-tools.ps1"),
      "-Action",
      installed ? "Doctor" : "Install",
      "-NodePath",
      process.execPath,
    ],
    { env, stdio: "inherit", windowsHide: true, timeout: 180000 },
  );
  if (result.status !== 0)
    throw new Error(
      "Fixed integration packages are not ready; existing company was not stopped.",
    );
  process.stdout.write(
    "[features] Work graphs, learning, publication reconciliation and shared experience: ON\n",
  );
  process.stdout.write(
    "[features] CodeGraph and managed desktop: ON for work runs\n",
  );
  process.stdout.write(
    here.r10
      ? `[features] R10 memory: ON for work runs (${here.r10})\n`
      : "[features] R10 memory: off (no R10 folder on this PC; OPENCEO_R10_DIR names one)\n",
  );
  process.stdout.write(
    here.astra
      ? `[features] Desktop Task Memory knowledge: ON for work runs (${here.astra})\n`
      : "[features] Desktop Task Memory knowledge: off (no folder on this PC; OPENCEO_ASTRA_DIR names one)\n",
  );
  process.stdout.write(
    "[features] Code index and the dedicated Notepad fixture are prepared on first use.\n",
  );
  return here;
}
