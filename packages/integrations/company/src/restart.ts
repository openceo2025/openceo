import { spawn } from "node:child_process";
import { join } from "node:path";

/**
 * Restarts OpenCEO from outside its own process tree (ADR 0150).
 *
 * The company asks once, at the moment its restart was booked for; what
 * restarts it is `scripts/restart-company.ps1`, the same way an employee
 * restarts it on the owner's request. A test gives its own.
 */
export interface RestartPort {
  /** Resolves once the restart is handed over; the process ends soon after. */
  restart(): Promise<void>;
}

/** How long the script waits before the new company starts, in seconds. */
const RESTART_DELAY_SECONDS = 5;

/**
 * The restart script of the repository at `repository`, run by PowerShell.
 * It hands the start to the Task Scheduler and exits, so it is waited for:
 * its exit code says whether the restart was handed over.
 */
export function scriptRestart(repository: string): RestartPort {
  return {
    restart: () =>
      new Promise<void>((resolve, reject) => {
        const child = spawn(
          "powershell.exe",
          [
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            join(repository, "scripts", "restart-company.ps1"),
            "-DelaySeconds",
            String(RESTART_DELAY_SECONDS),
          ],
          { cwd: repository, windowsHide: true, stdio: "ignore" },
        );
        child.once("error", reject);
        child.once("exit", (code) => {
          if (code === 0) resolve();
          else
            reject(
              new Error(`restart-company.ps1 exited with ${String(code)}`),
            );
        });
      }),
  };
}
