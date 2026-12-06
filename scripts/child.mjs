import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { networkInterfaces } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { CHILD_NEXT_DIST, childConfig } from "./child-config.mjs";
import { processIdentity } from "./lib/child-process.mjs";

/**
 * Start the child's room without touching the company (ADR 0091).
 *
 * It starts the room's own Mind Atlas bridge (agent runs only, no notebook)
 * on 8888, and the office on 3100 with its HTTPS front on 3543. The company's
 * 3000 / 3443 / 5173 / 8787 are not used, stopped or restarted.
 *
 *   corepack pnpm run child:start
 *   corepack pnpm run child:stop
 *
 * Run `corepack pnpm run child:setup` once first.
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { dataDir, workspace, webPort, phonePort, bridgePort } = childConfig();
const configFile = path.join(dataDir, "child.json");
const pidFile = path.join(dataDir, "child.pid");
const atlas = path.resolve(
  process.env.MIND_ATLAS_DIR?.trim() || path.join(root, "..", "mind_atlas"),
);

if (!existsSync(configFile)) {
  console.error(
    "[child] まだ用意ができていません。先に corepack pnpm run child:setup を実行してください。",
  );
  process.exit(1);
}
if (!existsSync(path.join(atlas, "package.json"))) {
  console.error(
    `[child] Mind Atlas のフォルダが見つかりません: ${atlas}\n[child] 場所が違うときは MIND_ATLAS_DIR で指定してください。`,
  );
  process.exit(1);
}
if (
  !process.env.DEEPSEEK_API_KEY?.trim() &&
  !process.env.MIND_ATLAS_CLAUDE_DEEPSEEK_AUTH_TOKEN?.trim()
) {
  console.error(
    "[child] DEEPSEEK_API_KEY が見つかりません。この部屋の社員は DeepSeek（API）で動くので、起動する前にキーを入れてください。",
  );
  process.exit(1);
}

const running = earlier();
if (running) {
  console.error(
    `[child] もう動いています（PID ${String(running)}）。止めるときは corepack pnpm run child:stop です。`,
  );
  process.exit(1);
}

for (const [port, host] of [
  [webPort, "127.0.0.1"],
  [bridgePort, "127.0.0.1"],
  [phonePort, "0.0.0.0"],
]) {
  if (!(await free(port, host))) {
    console.error(
      `[child] ポート ${String(port)} が、ほかのソフトに使われています。そのソフトを閉じてから、もう一度起動してください（会社のポートではありません）。`,
    );
    process.exit(1);
  }
}

/** The pid of a room started earlier that is still alive, or null. */
function earlier() {
  try {
    const saved = JSON.parse(readFileSync(pidFile, "utf8"));
    const pid = typeof saved === "number" ? saved : saved.pid;
    if (!Number.isInteger(pid) || pid <= 0) return null;
    process.kill(pid, 0);
    return pid;
  } catch {
    return null;
  }
}

/** Whether nothing holds the port right now. */
function free(port, host) {
  return new Promise((resolve) => {
    const server = createServer();
    server.unref();
    server.once("error", () => resolve(false));
    server.listen({ port, host, exclusive: true }, () => {
      server.close(() => resolve(true));
    });
  });
}

// This window's Claude Code variables must not reach the room's runs; the
// company's bridge strips the same ones (ADR 0084).
const env = { ...process.env };
for (const name of Object.keys(env)) {
  if (/^(CLAUDE|CLAUDECODE$|ANTHROPIC_BASE_URL$)/u.test(name)) delete env[name];
}
delete env.PORT;

const parts = [
  {
    name: "bridge",
    cwd: atlas,
    command: "npm run dev:bridge",
    env: {
      ...env,
      MIND_ATLAS_BRIDGE_PORT: String(bridgePort),
      MIND_ATLAS_AGENT_RUNTIME_DIR: path.join(
        dataDir,
        "mind-atlas",
        "agent-runtime",
      ),
      MIND_ATLAS_CLOUD_DIR: path.join(dataDir, "mind-atlas", "notebooks"),
      MIND_ATLAS_AGENT_RUN_INBOX_DIR: path.join(
        dataDir,
        "mind-atlas",
        "agent-run-inbox",
      ),
      MIND_ATLAS_CLAUDE_LOG_DIR: path.join(
        dataDir,
        "mind-atlas",
        "claude-runs",
      ),
      // No Mind Atlas tools, no notebook: the agent runs, nothing else.
      MIND_ATLAS_ATLAS_MCP: "false",
      MIND_ATLAS_CLAUDE_WORKSPACE: workspace,
    },
  },
  {
    name: "office",
    cwd: root,
    command: "corepack pnpm run office:phone",
    env: {
      ...env,
      OPENCEO_CHILD_MODE: "1",
      OPENCEO_DATA_DIR: dataDir,
      OPENCEO_WEB_PORT: String(webPort),
      OPENCEO_PHONE_PORT: String(phonePort),
      OPENCEO_NEXT_DIST: CHILD_NEXT_DIST,
      OPENCEO_MIND_ATLAS_ORIGIN: `http://127.0.0.1:${String(bridgePort)}`,
      OPENCEO_CONSTITUTION_PATH: path.join(dataDir, "RULES.md"),
      OPENCEO_OPEN_BROWSER: process.env.OPENCEO_OPEN_BROWSER ?? "0",
    },
  },
];

// Finish all fallible preflight checks before spawning either service.
const access = await import(
  pathToFileURL(
    path.join(root, "packages", "integrations", "company", "dist", "access.js"),
  ).href
);
// The child's room stays in the house: not the owner's tunnel (ADR 0099).
const ips = access
  .phoneAddresses(networkInterfaces())
  .filter((ip) => !access.onTunnel(ip));
if (ips.length === 0) {
  console.error(
    "[child] Wi-Fi のアドレスが見つからないため、何も起動しません。",
  );
  process.exit(1);
}
const company = JSON.parse(readFileSync(configFile, "utf8")).company;
const identity = processIdentity(process.pid);
if (!identity) {
  console.error("[child] プロセスを識別できないため、何も起動しません。");
  process.exit(1);
}
writeFileSync(pidFile, `${JSON.stringify(identity)}\n`, "utf8");

let stopping = false;
const children = [];
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => stopAll(0));
}
for (const part of parts) {
  const child = spawn(part.command, {
    cwd: part.cwd,
    env: part.env,
    shell: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const tag = `[${part.name}]`.padEnd(10);
  for (const stream of [child.stdout, child.stderr]) {
    let rest = "";
    stream.setEncoding("utf8");
    stream.on("data", (chunk) => {
      const lines = (rest + chunk).split(/\r?\n/u);
      rest = lines.pop() ?? "";
      for (const line of lines) process.stdout.write(`${tag} ${line}\n`);
    });
  }
  child.on("exit", (code) => {
    process.stdout.write(`${tag} 終了しました（${String(code)}）\n`);
    stopAll(code ?? 1);
  });
  child.on("error", () => {
    process.stderr.write(`[${part.name}] 起動できませんでした。\n`);
    stopAll(1);
  });
  children.push(child);
}
process.stdout.write(
  [
    `[child] ${company} を開いています。`,
    ...ips.map(
      (ip) => `  子どもの別PC（同じLAN）: https://${ip}:${String(phonePort)}/`,
    ),
    "  子どものPCのブラウザで上のURLを開いてください。ペアリングは不要です。",
    `  止める: corepack pnpm run child:stop`,
    "",
  ].join("\n"),
);

function stopAll(code = 0) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  process.stdout.write("[child] 止めています…\n");
  for (const child of children) {
    if (child.exitCode !== null || child.pid === undefined) continue;
    if (process.platform === "win32") {
      spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
        stdio: "ignore",
      });
    } else {
      child.kill("SIGTERM");
    }
  }
  try {
    rmSync(pidFile, { force: true });
  } catch {
    // Nothing to remove.
  }
  globalThis.setTimeout(() => process.exit(code), 500).unref();
}
