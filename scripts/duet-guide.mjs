import { spawn } from "node:child_process";
import { join, dirname, win32 } from "node:path";
import { fileURLToPath } from "node:url";
import { verifyWindows } from "../packages/integrations/company/src/dot-private.ts";
import { openDuetSession } from "../packages/integrations/company/src/dot-relay.ts";
import { guided, utf8 } from "./lib/duet-guide.mjs";
import { maxInput } from "./lib/duet-r10.mjs";
function form(labels) {
  const p = process.env.OPENCEO_PYTHON,
    script = join(
      dirname(fileURLToPath(import.meta.url)),
      "lib",
      "duet-guide-form.py",
    );
  if (
    process.platform !== "win32" ||
    !p ||
    !win32.isAbsolute(p) ||
    !/^[a-z]:\\/iu.test(p) ||
    win32.normalize(p) !== p ||
    !/\\python\.exe$/iu.test(p)
  )
    throw Error();
  const env = {};
  for (const k of [
    "SystemRoot",
    "WINDIR",
    "LOCALAPPDATA",
    "APPDATA",
    "USERPROFILE",
    "TEMP",
    "TMP",
    "PROGRAMFILES",
  ]) {
    if (process.env[k]) env[k] = process.env[k];
  }
  const child = spawn(p, ["-I", "-B", "-S", script], {
    stdio: ["pipe", "pipe", "ignore"],
    env,
    shell: false,
    windowsHide: true,
    timeout: 540000,
  });
  return new Promise((resolve, reject) => {
    child.once("error", reject);
    const output = utf8(child.stdout, maxInput + 2000);
    output.catch(() => {
      child.kill();
    });
    child.stdin.on("error", reject);
    child.once("close", async (code) => {
      try {
        if (code !== 0) throw Error();
        resolve(JSON.parse(await output));
      } catch {
        reject(Error());
      }
    });
    child.stdin.end(JSON.stringify(labels));
  });
}
try {
  const extra = process.argv.slice(2),
    authorized = extra.length === 1 && extra[0] === "--authorized-gmail";
  if (extra.length && !authorized) throw Error();
  const x = JSON.parse(await utf8(process.stdin, 8500));
  if (
    !x ||
    Object.keys(x).sort().join(",") !==
      (authorized ? "accessToken,account,folder,id" : "account,folder,id") ||
    (authorized &&
      (typeof x.accessToken !== "string" ||
        x.accessToken.length < 8 ||
        x.accessToken.length > 4096))
  )
    throw Error();
  const state = await guided(x, {
    open: async () => {
      await verifyWindows(x.folder, 0);
      return openDuetSession(x.folder);
    },
    form,
    authorizedToken: authorized ? x.accessToken : null,
  });
  process.stdout.write(state + "\n");
} catch {
  process.stdout.write("unavailable\n");
  process.exitCode = 1;
}
