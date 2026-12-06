/**
 * The processes one run started on this PC, so the owner's stop leaves
 * nothing behind (ADR 0114).
 *
 * Mind Atlas starts Claude Code once per run, with that run's own
 * `--mcp-config <runs>\<runId>\mcp-config.json`, so the run's id in a command
 * line finds it; everything it started — MCP servers, shells, a dev server —
 * hangs under it. Mind Atlas's own interrupt ends Claude Code alone: on
 * Windows a child is not ended with its parent, so what Claude Code started
 * would keep running. The tree is read first and ended after the interrupt,
 * because the parent links it is read by lead nowhere once the parent is gone.
 *
 * Codex runs inside one app-server shared by every run, which is never ended
 * here: its own `turn/interrupt` stops the turn. Nothing is found for it.
 */
export interface RunProcessesPort {
  /** The run's own process and everything under it, as they are now. */
  find(runId: string): Promise<readonly number[]>;
  /** Ends those processes at once. Returns how many it ended. */
  end(pids: readonly number[]): Promise<number>;
}

/** A run id as Mind Atlas makes them; anything else finds nothing. */
const RUN_ID = /^[0-9A-Za-z][0-9A-Za-z-]{7,63}$/u;

/**
 * Reads the tree with PowerShell. The run id goes in an environment variable,
 * so this script's own command line never matches it; a child is counted only
 * when it started after its parent, so a reused process id is never taken
 * for a child.
 */
const FIND_SCRIPT = [
  "$id = $env:OPENCEO_STOP_RUN",
  "$all = @(Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, CreationDate, CommandLine)",
  "$found = New-Object 'System.Collections.Generic.HashSet[int]'",
  "$queue = New-Object 'System.Collections.Generic.Queue[object]'",
  "foreach ($one in $all) { if ($one.ProcessId -ne $PID -and $one.CommandLine -and $one.CommandLine.Contains($id) -and $one.CommandLine.Contains('--mcp-config')) { if ($found.Add([int]$one.ProcessId)) { $queue.Enqueue($one) } } }",
  "while ($queue.Count -gt 0) { $parent = $queue.Dequeue(); foreach ($one in $all) { if ($one.ParentProcessId -eq $parent.ProcessId -and $one.CreationDate -ge $parent.CreationDate -and $found.Add([int]$one.ProcessId)) { $queue.Enqueue($one) } } }",
  "[string]::Join(',', $found)",
].join("\n");

const END_SCRIPT = [
  "$ended = 0",
  "foreach ($one in ($env:OPENCEO_STOP_PIDS -split ',')) { try { Stop-Process -Id ([int]$one) -Force -ErrorAction Stop; $ended++ } catch {} }",
  "$ended",
].join("\n");

/** Windows: PowerShell reads and ends the tree. Elsewhere nothing is found. */
export const windowsRunProcesses: RunProcessesPort = {
  async find(runId) {
    if (process.platform !== "win32" || !RUN_ID.test(runId)) return [];
    const out = await powershell(FIND_SCRIPT, { OPENCEO_STOP_RUN: runId });
    return out
      .split(",")
      .map((one) => Number(one.trim()))
      .filter((one) => Number.isInteger(one) && one > 0 && one !== process.pid);
  },
  async end(pids) {
    const own = new Set([process.pid, process.ppid]);
    const chosen = pids.filter(
      (one) => Number.isInteger(one) && one > 0 && !own.has(one),
    );
    if (process.platform !== "win32" || chosen.length === 0) return 0;
    const out = await powershell(END_SCRIPT, {
      OPENCEO_STOP_PIDS: chosen.join(","),
    });
    const ended = Number(out.trim());
    return Number.isInteger(ended) ? ended : 0;
  },
};

async function powershell(
  script: string,
  env: Record<string, string>,
): Promise<string> {
  const { spawn } = await import("node:child_process");
  return await new Promise<string>((resolve, reject) => {
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      { env: { ...process.env, ...env }, windowsHide: true },
    );
    let out = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      out += chunk;
    });
    child.on("error", reject);
    const timer = setTimeout(() => child.kill(), 20_000);
    child.on("close", () => {
      clearTimeout(timer);
      resolve(out.trim());
    });
  });
}
