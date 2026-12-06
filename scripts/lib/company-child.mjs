import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { CHILD_PORTS } from "../child-config.mjs";
import { processIdentity, sameProcess } from "./child-process.mjs";

function runScript(root, env, name) {
  const result = spawnSync(
    process.execPath,
    [path.join(root, "scripts", name)],
    {
      cwd: root,
      env,
      stdio: "inherit",
      windowsHide: true,
    },
  );
  if (result.error || result.status !== 0) {
    throw new Error(`子ども部屋の ${name} に失敗しました。`);
  }
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code === "ESRCH") return false;
    throw error;
  }
}

function free(port) {
  return new Promise((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(false));
    server.listen(
      port,
      port === CHILD_PORTS.phone ? "0.0.0.0" : "127.0.0.1",
      () => {
        server.close(() => resolve(true));
      },
    );
  });
}

/** Run all child preflight checks before replacing the owner's company. */
export async function prepareChildRoom({
  root,
  dataDir,
  env,
  run = (name) => runScript(root, env, name),
  identify = processIdentity,
  alive = isAlive,
  portFree = free,
}) {
  if (
    !env.DEEPSEEK_API_KEY?.trim() &&
    !env.MIND_ATLAS_CLAUDE_DEEPSEEK_AUTH_TOKEN?.trim()
  ) {
    throw new Error(
      "子ども部屋の DEEPSEEK_API_KEY が見つかりません。何も起動し直していません。",
    );
  }
  const pidFile = path.join(dataDir, "child.pid");
  if (existsSync(pidFile)) {
    let saved;
    try {
      saved = JSON.parse(readFileSync(pidFile, "utf8"));
    } catch {
      throw new Error("子ども部屋の起動記録を読めません。何も止めていません。");
    }
    const pid = typeof saved === "number" ? saved : saved?.pid;
    if (!Number.isInteger(pid) || pid <= 0) {
      throw new Error("子ども部屋の起動記録が不正です。何も止めていません。");
    }
    if (alive(pid)) {
      if (!sameProcess(saved, identify(pid))) {
        throw new Error(
          "子ども部屋のプロセスと確認できません。何も止めていません。",
        );
      }
      run("child-stop.mjs");
    }
  }
  for (const port of Object.values(CHILD_PORTS)) {
    let available = false;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      if (await portFree(port)) {
        available = true;
        break;
      }
      await delay(100);
    }
    if (!available)
      throw new Error(
        `子ども部屋のポート ${port} が使用中です。メインは起動し直していません。`,
      );
  }
  if (!existsSync(path.join(dataDir, "child.json"))) run("child-setup.mjs");
}
