import { spawn, spawnSync } from "node:child_process";
import { existsSync, lstatSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { childConfig } from "./child-config.mjs";
import { atlasTabLine, decideAtlasTab } from "./lib/atlas-tab.mjs";
import { prepareChildRoom } from "./lib/company-child.mjs";
import { companyEnv } from "./lib/company-env.mjs";
import { companyCodexEnv } from "./lib/company-codex.mjs";
import { afterFall, atlasDevCommand } from "./lib/company-restart.mjs";
import { atlasFolder } from "./lib/optional-tools.mjs";
import { prepareDefaultTools } from "./prepare-default-tools.mjs";
import { startR10Pet, ensureR10Studio } from "./start-r10-pet.mjs";

/**
 * The whole company in one command: Mind Atlas's bridge, Mind Atlas itself,
 * and the office (with the phone's front), each in its own process, their
 * output in one window, each line marked with where it came from.
 *
 *   corepack pnpm run company      (owner's company only)
 *   start-company.bat              (also starts the child's room)
 *
 * Ctrl+C stops all three. One of them stopping on its own is started again
 * after a few seconds, the others going on; one that keeps stopping (five
 * times in ten minutes) stops the whole company, so the fault is seen.
 * Mind Atlas's dev server is started with scripts/atlas-vite.config.mjs,
 * which keeps Mind Atlas's config and leaves its records out of the watcher.
 *
 * The office opens in the browser. Mind Atlas does not, once its notebook is
 * kept on this PC (CO-114, ADR 0133): agents write and read it without a tab,
 * and the office opens it on request. It opens only on a company's first
 * start, before any notebook is kept.
 *
 *   MIND_ATLAS_DIR        Mind Atlas's folder (default: ../mind_atlas, then ../mind-atlas)
 *   OPENCEO_OPEN_BROWSER  0 leaves the browser closed (no tab at all)
 *   OPENCEO_UPDATE_TOOLS  0 skips bringing Claude Code up to date first
 *
 * Before anything starts, Claude Code is brought up to date (ADR 0082): a
 * new model needs a new Claude Code, and the file cannot be replaced while
 * the bridge is running it. Codex needs nothing: the bridge uses the one in
 * installed Codex app when present, with the Bridge's VS Code discovery as fallback.
 *
 * Mind Atlas is started with npm, in its own folder: it is npm-managed, and
 * pnpm run there would reinstall it in pnpm's layout. The bridge listens on
 * this machine only and over HTTP, which is what the office expects; Mind
 * Atlas's own `dev:all` opens it to the LAN over HTTPS instead.
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const withChild = process.argv.includes("--with-child");
const atlas = atlasFolder(root);
if (!existsSync(path.join(atlas, "package.json"))) {
  console.error(
    `[company] Mind Atlas のフォルダが見つかりません: ${atlas}\n` +
      `[company] 場所が違うときは MIND_ATLAS_DIR で指定してください。\n` +
      `[company] 何が足りないかは corepack pnpm run company:doctor で確かめられます。`,
  );
  process.exit(1);
}

/** What the company itself runs, by its command line. */
const OURS = [
  /mind-atlas-bridge\.mjs/u,
  /mind[_-]atlas.*vite/iu,
  /vite.*--port 5173/u,
  /OpenCEO.*next.*start/iu,
  /office-phone\.mjs/u,
];

if (withChild) {
  try {
    await prepareChildRoom({
      root,
      dataDir: childConfig().dataDir,
      env: process.env,
    });
  } catch (error) {
    console.error(`[company] ${error.message}`);
    process.exit(1);
  }
}
const optional = prepareDefaultTools(root);
stopEarlierCompany();
if (process.env.OPENCEO_UPDATE_TOOLS?.trim() !== "0") updateClaudeCode();

/** Whether a file is there, an app execution alias included. */
function aliasExists(file) {
  try {
    lstatSync(file);
    return true;
  } catch {
    return false;
  }
}

/**
 * A company started earlier and never stopped still holds the ports (the
 * bridge's 8787 above all), and the new one could not start (ADR 0084).
 * What holds them is looked at: OpenCEO's or Mind Atlas's own processes
 * are stopped; anything else is named, and nothing starts.
 */
function stopEarlierCompany() {
  if (process.platform !== "win32") return;
  const ports = [
    8787,
    5173,
    Number(process.env.OPENCEO_WEB_PORT) || 3000,
    Number(process.env.OPENCEO_PHONE_PORT) || 3443,
  ];
  const held = listeners(ports);
  if (held.length === 0) return;
  const ours = held.filter((one) =>
    OURS.some((pattern) => pattern.test(one.command)),
  );
  const others = held.filter((one) => !ours.includes(one));
  if (others.length > 0) {
    for (const one of others) {
      process.stdout.write(
        `[company] ポート ${String(one.port)} を、別のソフトが使っています（PID ${String(one.pid)}: ${one.command.slice(0, 120)}）。\n`,
      );
    }
    process.stdout.write(
      "[company] そのソフトを閉じてから、もう一度起動してください。\n",
    );
    process.exit(1);
  }
  process.stdout.write(
    "[company] 前に起動した会社がまだ動いていたので、止めてから起動します。\n",
  );
  for (const pid of new Set(ours.map((one) => one.pid))) {
    spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], {
      stdio: "ignore",
    });
  }
  // Until the ports are free again, a few seconds at most.
  for (let tries = 0; tries < 40 && listeners(ports).length > 0; tries += 1) {
    spawnSync(process.execPath, ["-e", "setTimeout(() => {}, 250)"]);
  }
  const still = listeners(ports);
  if (still.length > 0) {
    process.stdout.write(
      `[company] 止められませんでした（ポート ${still.map((one) => String(one.port)).join("・")}）。PC を再起動してから、もう一度起動してください。\n`,
    );
    process.exit(1);
  }
}

/** Who listens on these ports on this PC, with their command lines. */
function listeners(ports) {
  const script =
    `$ports = @(${ports.join(",")}); ` +
    "Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | " +
    "Where-Object { $ports -contains $_.LocalPort } | ForEach-Object { " +
    '$p = Get-CimInstance Win32_Process -Filter "ProcessId=$($_.OwningProcess)"; ' +
    "[pscustomobject]@{ port = $_.LocalPort; pid = $_.OwningProcess; command = [string]$p.CommandLine } } | " +
    "ConvertTo-Json -Compress";
  const result = spawnSync(
    "powershell",
    ["-NoProfile", "-NonInteractive", "-Command", script],
    { encoding: "utf8", windowsHide: true, timeout: 30_000 },
  );
  const text = (result.stdout ?? "").trim();
  if (!text) return [];
  try {
    const parsed = JSON.parse(text);
    const list = Array.isArray(parsed) ? parsed : [parsed];
    return list
      .filter((one) => one && typeof one.pid === "number")
      .map((one) => ({
        port: Number(one.port),
        pid: one.pid,
        command: String(one.command ?? ""),
      }));
  } catch {
    return [];
  }
}

// A failed upgrade of a running claude.exe can remove its winget link.
// Check by executable name across sessions without listing command lines.
function claudeActivity() {
  const windows = process.env.SystemRoot;
  if (!windows || !path.isAbsolute(windows)) return "unknown";
  try {
    const check = spawnSync(
      path.join(
        windows,
        "System32",
        "WindowsPowerShell",
        "v1.0",
        "powershell.exe",
      ),
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "$ErrorActionPreference = 'Stop'; " +
          "if ([System.Diagnostics.Process]::GetProcessesByName('claude').Length -gt 0) " +
          "{ [Console]::Write('busy') } else { [Console]::Write('idle') }",
      ],
      { encoding: "utf8", windowsHide: true, timeout: 5000 },
    );
    if (check.error || check.status !== 0 || check.stderr?.trim())
      return "unknown";
    const state = check.stdout?.trim();
    return state === "idle" || state === "busy" ? state : "unknown";
  } catch {
    return "unknown";
  }
}

/**
 * Brings Claude Code up to date with winget, where winget installed it.
 * Anything that goes wrong is said and the company starts anyway: an old
 * Claude Code still works for the models it knows.
 */
function updateClaudeCode() {
  if (process.platform !== "win32") return;
  const local = process.env.LOCALAPPDATA ?? "";
  // An app execution alias: existsSync says it is not there, lstat sees it.
  const winget = path.join(local, "Microsoft", "WindowsApps", "winget.exe");
  if (!local || !aliasExists(winget)) {
    process.stdout.write(
      "[update]  winget がないので、Claude Code の更新はしません。\n",
    );
    return;
  }
  const activity = claudeActivity();
  if (activity !== "idle") {
    const reason = activity === "busy" ? "使用中の" : "稼働を確認できない";
    process.stdout.write(
      "[update]  Claude Code は" + reason + "ため、今回は更新を見送ります。\n",
    );
    return;
  }
  process.stdout.write("[update]  Claude Code を最新にしています…\n");
  const result = spawnSync(
    winget,
    [
      "upgrade",
      "--id",
      "Anthropic.ClaudeCode",
      "--exact",
      "--accept-source-agreements",
      "--accept-package-agreements",
      "--disable-interactivity",
    ],
    { encoding: "utf8", timeout: 5 * 60_000, windowsHide: true },
  );
  const said = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
  if (result.error) {
    process.stdout.write(
      `[update]  更新できませんでした（${result.error.message}）。そのまま起動します。\n`,
    );
  } else if (/インストールが完了しました|Successfully installed/u.test(said)) {
    process.stdout.write("[update]  Claude Code を新しい版にしました。\n");
  } else if (
    /利用可能なアップグレードが見つかりません|新しいパッケージ バージョンは利用できません|No available upgrade|No newer package/iu.test(
      said,
    )
  ) {
    process.stdout.write("[update]  Claude Code は最新です。\n");
  } else if (/見つかりません|No installed package/iu.test(said)) {
    process.stdout.write(
      "[update]  winget で入れた Claude Code はありません。更新はしません。\n",
    );
  } else {
    const last = said.trim().split(/\r?\n/u).at(-1) ?? "";
    process.stdout.write(
      `[update]  更新の結果: ${last.slice(0, 200)}（そのまま起動します）\n`,
    );
  }
}

// This window's own Claude Code variables must not reach employees' runs;
// only CLAUDE_CODE_ARTIFACT=1 is given to them (ADR 0101).
const env = companyCodexEnv(companyEnv(process.env));
// Employee CLI invocations and Publisher inherit the same lifecycle as the
// pet/Studio. Native R10 launched outside this company keeps its own policy.
env.R10_GPU_LIFECYCLE = "on-demand";
const publisherRoot = path.resolve(
  process.env.OPENCEO_PUBLISHER_DIR?.trim() ||
    path.join(root, "..", "openceo-publisher"),
);
if (existsSync(path.join(publisherRoot, "publisher_agent.py")))
  env.OPENCEO_PUBLISHER_DIR = publisherRoot;
env.MIND_ATLAS_BRIDGE_PORT = "8787";

const parts = [
  { name: "bridge", cwd: atlas, command: "npm run dev:bridge" },
  {
    name: "atlas",
    cwd: atlas,
    // Its records are not watched: a run's folder removed mid-scan made the
    // watcher throw and Mind Atlas stop (2026-12-03).
    command: atlasDevCommand(atlas, root),
  },
  { name: "office", cwd: root, command: "corepack pnpm run office:phone" },
];

let stopping = false;
const children = [];
/** When each part stopped on its own, by name. */
const falls = new Map();
function startPart(part) {
  const child = spawn(part.command, part.args ?? [], {
    cwd: part.cwd,
    env,
    shell: !part.args,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const tag = `[${part.name}]`.padEnd(9);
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
    // child:stop still stops only the child's room. The owner may keep
    // working; closing this combined launcher stops both rooms.
    if (part.name === "child" || stopping) return;
    // Only the part that stopped starts again; the rest keep running. One
    // that keeps stopping stops everything, so it is seen.
    const next = afterFall(falls.get(part.name) ?? [], Date.now());
    falls.set(part.name, next.falls);
    if (!next.restart) {
      process.stdout.write(
        `[company] ${part.name} が短いあいだに何度も止まったので、全体を止めます。上の出力を確かめてください。\n`,
      );
      stopAll(code ?? 1);
      return;
    }
    process.stdout.write(
      `[company] ${part.name} が止まりました。${String(next.delayMs / 1000)}秒後に、${part.name} だけを起動し直します（${String(next.falls.length)}回目）。ほかはそのまま動いています。\n`,
    );
    globalThis.setTimeout(() => {
      if (!stopping) startPart(part);
    }, next.delayMs);
  });
  child.on("error", () => {
    process.stderr.write(`${tag} 起動できませんでした。\n`);
    if (part.name !== "child") stopAll(1);
  });
  children.push(child);
  return child;
}
for (const part of parts) startPart(part);
// R10's pet and its receiver, where R10 is on this PC (ADR 0152).
if (optional.r10) {
  startR10Pet(root, env);
  void ensureR10Studio(root, env).catch((error) =>
    console.error(`[r10] ${error.message}`),
  );
} else {
  process.stdout.write(
    "[r10] R10 is not on this PC; its pet and receiver are not started.\n",
  );
}

// Finish the main office build before the child builds its separate output.
// Both build shared workspace packages, so do not build them concurrently.
if (withChild) {
  void startChildWhenReady().catch((error) => {
    console.error(`[child] ${error.message}`);
    stopAll(1);
  });
}

async function startChildWhenReady() {
  const port = process.env.OPENCEO_WEB_PORT?.trim() || "3000";
  for (let attempt = 0; attempt < 360 && !stopping; attempt += 1) {
    try {
      const response = await globalThis.fetch(`http://127.0.0.1:${port}/`, {
        signal: globalThis.AbortSignal.timeout(2000),
      });
      await response.body?.cancel();
      if (response.ok) {
        if (stopping) return;
        startPart({
          name: "child",
          cwd: root,
          command: process.execPath,
          args: [path.join(root, "scripts", "child.mjs")],
        });
        return;
      }
    } catch {
      // The main office is still starting.
    }
    await new Promise((resolve) => globalThis.setTimeout(resolve, 500));
  }
  if (!stopping) throw new Error("メインの起動を確認できませんでした。");
}

// The office opens itself (office-phone.mjs). Mind Atlas opens in a tab only
// while it has no notebook kept on this PC (a company's first start): the
// bridge writes and reads a kept notebook without a tab, and the owner opens
// Mind Atlas from the office when they want to see it (CO-114, ADR 0133).
void decideAtlasTab({
  env: process.env,
  readStatus: readAtlasStatus,
  stopped: () => stopping,
}).then((decision) => {
  const line = atlasTabLine(decision);
  if (line && !stopping) process.stdout.write(`[company] ${line}\n`);
  if (!decision.open || stopping) return;
  // Marked as opened by the office, so Mind Atlas shows no tutorial and
  // offers the way back.
  const office = `http://localhost:${process.env.OPENCEO_WEB_PORT?.trim() || "3000"}/`;
  void openWhenReady(
    `http://localhost:5173/?from=openceo&return=${encodeURIComponent(office)}`,
  );
});

/** The bridge's look at the open notebook, or null while it is starting. */
async function readAtlasStatus() {
  const answer = await globalThis.fetch(
    `http://127.0.0.1:${env.MIND_ATLAS_BRIDGE_PORT}/api/atlas-link/status`,
    { signal: globalThis.AbortSignal.timeout(5000) },
  );
  if (!answer.ok) {
    await answer.body?.cancel();
    return null;
  }
  return await answer.json();
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => stopAll(0));
}

function stopAll(code = 0) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  process.stdout.write("[company] 止めています…\n");
  for (const child of children) {
    if (child.exitCode !== null || child.pid === undefined) continue;
    if (process.platform === "win32") {
      // The shell's children (npm, node, vite) go with it.
      spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
        stdio: "ignore",
      });
    } else {
      child.kill("SIGTERM");
    }
  }
  globalThis.setTimeout(() => process.exit(code), 500).unref();
}

async function openWhenReady(url) {
  for (let tries = 0; tries < 240 && !stopping; tries += 1) {
    try {
      const answer = await globalThis.fetch(new URL("/", url));
      if (answer.ok) {
        const [command, args] =
          process.platform === "win32"
            ? // cmd reads a bare & as "and then", which cut the address
              // after ?from=openceo; ^& is a literal &.
              ["cmd", ["/c", "start", "", url.replace(/&/gu, "^&")]]
            : process.platform === "darwin"
              ? ["open", [url]]
              : ["xdg-open", [url]];
        spawn(command, args, {
          detached: true,
          stdio: "ignore",
          windowsHide: true,
        })
          .on("error", () => undefined)
          .unref();
        return;
      }
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => globalThis.setTimeout(resolve, 500));
  }
}
