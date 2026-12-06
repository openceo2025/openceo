import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir, networkInterfaces } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

/**
 * Runs the owner's room for the PC and for a phone on the same Wi-Fi
 * (CO-002, ADR 0057).
 *
 * The web server listens on this machine only; the PC opens it as
 * http://localhost. The phone opens an HTTPS front on the Wi-Fi, which uses a
 * certificate this machine makes for its own addresses. The phone is told
 * once to go ahead anyway; nothing is installed on it.
 *
 *   OPENCEO_WEB_PORT    the web server on this machine (default 3000)
 *   OPENCEO_PHONE_PORT  the HTTPS front on the Wi-Fi (default 3443)
 *   OPENCEO_PHONE       off: no front; the office is for this PC only (ADR 0152)
 *   OPENCEO_DATA_DIR    where the certificate is kept, under tls/
 *
 * Builds the web and what it depends on first; `--skip-build` starts what was
 * built last.
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const webPort = port("OPENCEO_WEB_PORT", 3000);
const phonePort = port("OPENCEO_PHONE_PORT", 3443);
// A PC on somebody else's network (an office's) opens nothing on it.
const withPhone = process.env.OPENCEO_PHONE?.trim().toLowerCase() !== "off";
const dataDir =
  process.env.OPENCEO_DATA_DIR?.trim() || path.join(homedir(), ".openceo");

// The office builds into and serves its own folder, so a build for checks
// (`pnpm run gate`, into .next) never replaces what this office serves. The
// child's room sets its own folder so the two never build over each other
// (ADR 0091).
process.env.OPENCEO_NEXT_DIST =
  process.env.OPENCEO_NEXT_DIST?.trim() || ".next-office";

if (!process.argv.includes("--skip-build")) build();

/**
 * Builds with the same pnpm that runs this script. A bare `pnpm` in a package
 * script finds whichever pnpm is first on PATH, which may be a global one of
 * another version that this repository's `engines` refuses.
 */
function build() {
  const args = ["--filter", "@openceo/web...", "run", "build"];
  const pnpm = process.env.npm_execpath;
  const result = pnpm
    ? spawnSync(process.execPath, [pnpm, ...args], {
        cwd: root,
        stdio: "inherit",
      })
    : spawnSync("corepack", ["pnpm", ...args], {
        cwd: root,
        stdio: "inherit",
        shell: process.platform === "win32",
      });
  if (result.status !== 0) {
    console.error("web の build に失敗しました。上の出力を確かめてください。");
    process.exit(result.status ?? 1);
  }
}

const phone = await import(
  pathToFileURL(
    path.join(root, "packages", "integrations", "company", "dist", "phone.js"),
  ).href
);
const access = await import(
  pathToFileURL(
    path.join(root, "packages", "integrations", "company", "dist", "access.js"),
  ).href
);

const ips = withPhone ? access.phoneAddresses(networkInterfaces()) : [];
if (withPhone && ips.length === 0) {
  console.error(
    "この PC に Wi-Fi のアドレスが見つかりません。PC が家の Wi-Fi につながっているか確かめてください。スマホを使わないときは OPENCEO_PHONE=off で起動できます。",
  );
  process.exit(1);
}
const certificate = withPhone
  ? phone.phoneCertificate(path.join(dataDir, "tls"), ips)
  : null;

const nextBin = path.join(
  root,
  "apps",
  "web",
  "node_modules",
  "next",
  "dist",
  "bin",
  "next",
);
if (!existsSync(nextBin)) {
  console.error(
    "Next.js が見つかりません。先に corepack pnpm install を実行してください。",
  );
  process.exit(1);
}
const web = spawn(
  process.execPath,
  [nextBin, "start", "--hostname", "127.0.0.1", "--port", String(webPort)],
  {
    cwd: path.join(root, "apps", "web"),
    stdio: "inherit",
    env: {
      ...process.env,
      // Without a front the server is told of none: it then refuses to
      // show a pairing number that would lead nowhere.
      OPENCEO_PHONE_PORT: withPhone ? String(phonePort) : "",
      // So employees' colleague tools can call this server (ADR 0063).
      OPENCEO_WEB_PORT: String(webPort),
    },
  },
);

const front = withPhone
  ? phone.startPhoneFront({
      port: phonePort,
      certificate,
      target: { host: "127.0.0.1", port: webPort },
      onError: (error) => console.error(`[phone] ${error.message}`),
    })
  : null;
front?.on("error", (error) => {
  console.error(`[phone] スマホ用の入口を開けません: ${error.message}`);
  stop(1);
});

console.log("");
if (process.env.OPENCEO_CHILD_MODE === "1") {
  for (const ip of ips.filter((one) => !access.onTunnel(one))) {
    console.log(`子どもの別PC（同じLAN）: https://${ip}:${phonePort}/`);
  }
  console.log(
    "子どものPCのブラウザで、上のLAN用URLを開いてください。ペアリングは不要です。初回に証明書の警告が出る場合は、このPCのアドレスであることを確認して「詳細」から進んでください。",
  );
} else if (!withPhone) {
  console.log(`PC:     http://localhost:${webPort}/`);
  console.log(
    "スマホ用の入口は開いていません（OPENCEO_PHONE=off）。この PC の中だけで動きます。",
  );
} else {
  console.log(`PC:     http://localhost:${webPort}/`);
  for (const ip of ips) console.log(`スマホ: https://${ip}:${phonePort}/`);
  console.log(
    "スマホは、PC のメニュー「スマホをつなぐ」に出る QR コードを読むとつながります。初めて開くと証明書の警告が出るので、「詳細」から、このまま進んでください。",
  );
}
console.log("");

let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  front?.close();
  web.kill();
  process.exitCode = code;
}
web.on("exit", (code) => {
  if (!stopping) {
    console.error(`web サーバーが止まりました（${String(code)}）。`);
    stop(code ?? 1);
  }
});
process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));

// The PC's browser opens the office by itself once the server answers, so
// nobody types an address. OPENCEO_OPEN_BROWSER=0 leaves it closed.
if (process.env.OPENCEO_OPEN_BROWSER?.trim() !== "0") {
  void openWhenReady(`http://localhost:${webPort}/`);
}

async function openWhenReady(url) {
  for (let tries = 0; tries < 120 && !stopping; tries += 1) {
    try {
      const answer = await globalThis.fetch(`http://127.0.0.1:${webPort}/`);
      if (answer.ok) {
        openBrowser(url);
        return;
      }
    } catch {
      // Not listening yet.
    }
    await delay(500);
  }
}

function openBrowser(url) {
  const [command, args] =
    process.platform === "win32"
      ? ["cmd", ["/c", "start", "", url]]
      : process.platform === "darwin"
        ? ["open", [url]]
        : ["xdg-open", [url]];
  const opener = spawn(command, args, {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  opener.on("error", () => {
    console.log(`ブラウザで ${url} を開いてください。`);
  });
  opener.unref();
}

function port(name, fallback) {
  const given = process.env[name]?.trim();
  if (!given) return fallback;
  const value = Number(given);
  if (!Number.isInteger(value) || value < 1 || value > 65535) {
    console.error(`${name} はポート番号（1〜65535）で指定してください。`);
    process.exit(1);
  }
  return value;
}
