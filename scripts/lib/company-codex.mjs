import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

/** Keep an explicit CLI/WSL choice. Otherwise use the installed Codex app's CLI. */
export function companyCodexEnv(
  env,
  { platform = process.platform, installed = installedCodex } = {},
) {
  if (
    platform !== "win32" ||
    env.MIND_ATLAS_CODEX_BIN?.trim() ||
    ["true", "1"].includes(env.MIND_ATLAS_CODEX_USE_WSL)
  )
    return env;
  const binary = installed();
  return binary ? { ...env, MIND_ATLAS_CODEX_BIN: binary } : env;
}

function installedCodex() {
  const result = spawnSync(
    "powershell",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "Get-AppxPackage -Name OpenAI.Codex | Select-Object -ExpandProperty InstallLocation",
    ],
    { encoding: "utf8", windowsHide: true, timeout: 10000 },
  );
  if (result.status !== 0) return "";
  const folder = result.stdout.trim();
  if (!folder || folder.includes("\n")) return "";
  const binary = join(folder, "app", "resources", "codex.exe");
  return existsSync(binary) ? binary : "";
}
