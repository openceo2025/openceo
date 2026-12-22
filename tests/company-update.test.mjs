import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { win32 as path } from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";

const read = (file) =>
  readFileSync(new URL("../" + file, import.meta.url), "utf8");
const launcher = read("scripts/company.mjs");
// Exercise the real opt-out and update code without stopping or starting any company.
const start = launcher.indexOf("if (process.env.OPENCEO_UPDATE_TOOLS");
const end = launcher.indexOf("// This window's own Claude Code variables");
assert.ok(start >= 0 && end > start);

function launch(reply, { platform = "win32", setting, winget = true } = {}) {
  const calls = [];
  let output = "";
  const env = {
    SystemRoot: "C:\\Windows",
    LOCALAPPDATA: "C:\\fake",
    OPENCEO_UPDATE_TOOLS: setting,
  };
  const continued = runInNewContext(
    launcher.slice(start, end) + "\n'continued'",
    {
      path,
      process: {
        platform,
        env,
        stdout: {
          write: (s) => {
            output += s;
          },
        },
      },
      lstatSync() {
        if (!winget) throw Error("missing");
      },
      spawnSync(file, args, options) {
        calls.push({ file, args, options });
        if (file.endsWith("winget.exe"))
          return { status: 0, stdout: "No available upgrade" };
        if (reply instanceof Error) throw reply;
        return reply;
      },
    },
  );
  assert.equal(continued, "continued");
  return { calls, output };
}

test("desktop launch skips winget when another claude.exe is running", () => {
  assert.match(read("start-company.bat"), /start-company\.ps1" -WithChild/u);
  assert.match(read("scripts/start-company.ps1"), /'pnpm','run','company'/u);
  assert.equal(
    JSON.parse(read("package.json")).scripts.company,
    "node scripts/company.mjs",
  );
  const { calls, output } = launch({ status: 0, stdout: "busy" });
  assert.equal(calls.length, 1);
  assert.equal(
    calls[0].file,
    "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
  );
  assert.match(calls[0].args.at(-1), /GetProcessesByName\('claude'\)/u);
  assert.ok(calls[0].options.timeout > 0 && calls[0].options.timeout <= 5000);
  assert.match(output, /使用中/u);
});

test("failed or ambiguous process checks continue without updating", () => {
  for (const result of [
    new Error("failed"),
    { error: Error("timeout"), status: null },
    { status: 1, stdout: "idle" },
    { status: 0, stdout: "idle", stderr: "failed" },
    { status: 0, stdout: "" },
    { status: 0, stdout: "unexpected" },
  ]) {
    const { calls, output } = launch(result);
    assert.deepEqual(
      calls.map((c) => path.basename(c.file)),
      ["powershell.exe"],
    );
    assert.match(output, /確認でき/u);
  }
});

test("only confirmed idle keeps the exact package upgrade", () => {
  const { calls, output } = launch({ status: 0, stdout: "idle\r\n" });
  assert.equal(calls.length, 2);
  assert.equal(calls[1].file, "C:\\fake\\Microsoft\\WindowsApps\\winget.exe");
  assert.deepEqual(Array.from(calls[1].args), [
    "upgrade",
    "--id",
    "Anthropic.ClaudeCode",
    "--exact",
    "--accept-source-agreements",
    "--accept-package-agreements",
    "--disable-interactivity",
  ]);
  assert.equal(calls[1].options.timeout, 300000);
  assert.match(output, /最新です/u);
});

test("disabled, unsupported or missing winget skips even the probe", () => {
  for (const options of [
    { setting: " 0 " },
    { platform: "linux" },
    { winget: false },
  ])
    assert.deepEqual(launch(undefined, options).calls, []);
});
