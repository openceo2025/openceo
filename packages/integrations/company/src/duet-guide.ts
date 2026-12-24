import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { win32 } from "node:path";

// A result of an actual attempt, not the current prerequisites for starting one.
export type GuideStatus =
  | "running"
  | "held-no-gmail"
  | "held-daily"
  | "refused"
  | "cancelled"
  | "unavailable"
  | "changed"
  | "mismatch"
  | "incomplete";
export type LocalGuide = {
  start: (
    slot: string,
    target: { folder: string; account: string; id: string },
  ) => "running" | "busy" | "unavailable";
  configured: () => boolean;
  status: (slot: string) => GuideStatus | null;
};
const final = new Set<GuideStatus>([
  "held-no-gmail",
  "held-daily",
  "refused",
  "cancelled",
  "unavailable",
  "changed",
  "mismatch",
  "incomplete",
]);
const local = (s: string) =>
  /^[a-z]:\\/iu.test(s) &&
  win32.normalize(s) === s &&
  !/[\r\n\0]/u.test(s) &&
  !s.slice(2).includes(":");
/** Lazily launched from the adult owner seat only. Takes no Web-supplied path or credential. */
export function localDuetGuide(
  repository: string,
  env: NodeJS.ProcessEnv = process.env,
): LocalGuide {
  let active = false,
    lastSlot = "",
    last: GuideStatus | null = null;
  const python = env["OPENCEO_PYTHON"]?.trim() ?? "",
    r10 =
      env["OPENCEO_R10_DIR"]?.trim() ||
      win32.join(win32.dirname(repository), "r10");
  const script = win32.join(repository, "scripts", "duet-guide.mjs");
  const configured = () =>
    process.platform === "win32" &&
    local(repository) &&
    local(python) &&
    /\\python\.exe$/iu.test(python) &&
    local(r10) &&
    existsSync(python) &&
    existsSync(script) &&
    existsSync(win32.join(r10, "src", "r10", "ocr", "windows_ocr.py"));
  return {
    configured,
    status(slot) {
      return slot === lastSlot ? last : null;
    },
    start(slot, target) {
      if (active) return "busy";
      if (!configured()) return "unavailable";
      active = true;
      lastSlot = slot;
      last = "running";
      try {
        const clean: NodeJS.ProcessEnv = {
          OPENCEO_PYTHON: python,
          OPENCEO_R10_DIR: r10,
        };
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
          if (env[k]) clean[k] = env[k];
        }
        const child = spawn(process.execPath, [script], {
          cwd: repository,
          env: clean,
          stdio: ["pipe", "pipe", "ignore"],
          shell: false,
          windowsHide: true,
          timeout: 600000,
        });
        let output = "",
          overflow = false;
        child.stdout.setEncoding("utf8");
        child.stdout.on("data", (chunk: string) => {
          if (output.length + chunk.length > 128) {
            overflow = true;
            output = "";
          } else if (!overflow) output += chunk;
        });
        let finished = false;
        const done = (s: GuideStatus) => {
          if (finished) return;
          finished = true;
          active = false;
          last = s;
        };
        child.once("error", () => done("unavailable"));
        child.once("close", () => {
          const code = output.trim() as GuideStatus;
          done(!overflow && final.has(code) ? code : "unavailable");
        });
        child.stdin.on("error", () => {});
        child.stdin.end(JSON.stringify(target));
        return "running";
      } catch {
        active = false;
        last = "unavailable";
        return last;
      }
    },
  };
}
