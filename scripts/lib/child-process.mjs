import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";

/** A PID alone can belong to somebody else after the room has exited. */
export function processIdentity(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  const result =
    process.platform === "win32"
      ? spawnSync(
          "powershell",
          [
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            `$p = Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}'; if ($p) { [pscustomobject]@{ started = $p.CreationDate.ToUniversalTime().ToString('o'); executable = $p.ExecutablePath; command = $p.CommandLine } | ConvertTo-Json -Compress }`,
          ],
          { encoding: "utf8", windowsHide: true, timeout: 10_000 },
        )
      : spawnSync("ps", ["-p", String(pid), "-o", "lstart=,args="], {
          encoding: "utf8",
          timeout: 10_000,
        });
  if (result.status !== 0 || !result.stdout?.trim()) return null;
  if (process.platform === "win32") {
    try {
      const details = JSON.parse(result.stdout);
      if (
        ![details.started, details.executable, details.command].every(
          (value) => typeof value === "string" && value.length > 0,
        )
      )
        return null;
    } catch {
      return null;
    }
  }
  return {
    pid,
    fingerprint: createHash("sha256")
      .update(result.stdout.trim())
      .digest("hex"),
  };
}

export function sameProcess(saved, current) {
  return Boolean(
    saved &&
    current &&
    Number.isInteger(saved.pid) &&
    saved.pid > 0 &&
    typeof saved.fingerprint === "string" &&
    /^[a-f0-9]{64}$/u.test(saved.fingerprint) &&
    saved.pid === current.pid &&
    saved.fingerprint === current.fingerprint,
  );
}
