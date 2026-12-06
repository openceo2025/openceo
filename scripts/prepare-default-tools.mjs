import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";

/** Normal startup prepares fixed local adapters before it stops an old company. */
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
  if (python.status !== 0 || !python.stdout.trim())
    throw new Error("Python is required for R10 knowledge adapters.");
  env.OPENCEO_PYTHON = python.stdout.trim();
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
  const r10 = env.OPENCEO_R10_DIR || join(dirname(root), "r10");
  const astra =
    env.OPENCEO_ASTRA_DIR || join(dirname(root), "r10_conpe", "astra");
  for (const script of [
    join(r10, "tools", "r10_memory_mcp.py"),
    join(astra, "tools", "r10_knowledge.py"),
  ])
    if (!existsSync(script))
      throw new Error(`Knowledge adapter is missing: ${script}`);
  process.stdout.write(
    "[features] Work graphs, learning, publication reconciliation and shared experience: ON\n",
  );
  process.stdout.write(
    "[features] CodeGraph, R10 memory, Astra knowledge and managed desktop: ON for work runs\n",
  );
  process.stdout.write(
    "[features] Code index and the dedicated Notepad fixture are prepared on first use.\n",
  );
}
