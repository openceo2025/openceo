import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";

import { childConfig } from "./child-config.mjs";
import { processIdentity, sameProcess } from "./lib/child-process.mjs";

/**
 * Stop the child's room, and only it (ADR 0091).
 *
 * It kills the process `child.mjs` started, with everything under it. The
 * company's processes are found by their own ports and are never touched.
 *
 *   corepack pnpm run child:stop
 */

const { dataDir } = childConfig();
const pidFile = path.join(dataDir, "child.pid");

if (!existsSync(pidFile)) {
  process.stdout.write("[child] 動いていません。\n");
  process.exit(0);
}

let saved;
try {
  saved = JSON.parse(readFileSync(pidFile, "utf8"));
} catch {
  saved = null;
}
if (!sameProcess(saved, processIdentity(saved?.pid))) {
  process.stderr.write(
    "[child] 起動したプロセスと確認できないため、何も止めませんでした（古い PID または確認不能）。\n",
  );
  process.exit(1);
}
const pid = saved.pid;

if (process.platform === "win32") {
  const result = spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], {
    stdio: "ignore",
    windowsHide: true,
  });
  if (result.status !== 0) {
    process.stderr.write(
      "[child] 停止できませんでした。起動の記録を残します。\n",
    );
    process.exit(1);
  }
} else {
  try {
    process.kill(pid, "SIGTERM");
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
  }
}
rmSync(pidFile, { force: true });
process.stdout.write(`[child] 止めました（PID ${String(pid)}）。\n`);
