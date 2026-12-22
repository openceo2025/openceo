import { spawn, spawnSync } from "node:child_process";
import { lstatSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import { tmpdir } from "node:os";
import { compatible, diagnose } from "./lib/duet-doctor.mjs";

async function run() {
  const [mode, file, ...extra] = process.argv.slice(2);
  if (!["--schema-only", "--probe"].includes(mode) || !file || extra.length)
    return "usage";
  if (
    process.platform !== "win32" ||
    !isAbsolute(file) ||
    !/^[a-z]:\\/iu.test(file) ||
    basename(file).toLowerCase() !== "codex.exe" ||
    !lstatSync(file).isFile()
  )
    return "invalid-cli";
  const dir = mkdtempSync(join(tmpdir(), "duet-doctor-"));
  try {
    const cli = (args) =>
      spawnSync(file, ["app-server", ...args], {
        cwd: dir,
        stdio: ["ignore", "pipe", "ignore"],
        encoding: "utf8",
        windowsHide: true,
        timeout: 15000,
        maxBuffer: 1024 * 1024,
      });
    const help = cli(["--help"]);
    if (
      help.status !== 0 ||
      !help.stdout.includes("generate-json-schema") ||
      !help.stdout.includes("--listen") ||
      !help.stdout.includes("stdio://")
    )
      return "help-unconfirmed";
    const schema = join(dir, "schema");
    const generated = cli(["generate-json-schema", "--out", schema]);
    if (generated.status !== 0) return "schema-unavailable";
    const path = join(schema, "ClientRequest.json");
    if (
      !lstatSync(path).isFile() ||
      lstatSync(path).size > 16000000 ||
      !compatible(JSON.parse(readFileSync(path, "utf8")))
    )
      return "schema-mismatch";
    if (mode === "--schema-only") return "schema-ok";
    return await diagnose(
      spawn(file, ["app-server", "--listen", "stdio://"], {
        cwd: dir,
        windowsHide: true,
        stdio: ["pipe", "pipe", "ignore"],
      }),
    );
  } finally {
    if (
      dirname(dir) === tmpdir() &&
      basename(dir).startsWith("duet-doctor-") &&
      lstatSync(dir).isDirectory()
    )
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}
const status = await run().catch(() => "local-check-failed");
console.log(JSON.stringify({ status }));
if (!["schema-ok", "probe-ok"].includes(status)) process.exitCode = 1;
