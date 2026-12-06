import assert from "node:assert/strict";
import test from "node:test";
import {
  atLeast,
  judge,
  ready,
  report,
} from "../scripts/lib/company-doctor.mjs";

/** A PC where everything is in, with Codex only. */
const codexOnly = {
  platform: "win32",
  node: "24.19.0",
  wantedNode: "24.19.0",
  installed: true,
  atlasDir: "C:/work/mind_atlas",
  atlasFound: true,
  atlasInstalled: true,
  codex: "C:/Program Files/WindowsApps/OpenAI.Codex/app/resources/codex.exe",
  claude: "",
  astraDir: "",
  dataDir: "C:/Users/owner/.openceo",
  dataExists: false,
};

const stateOf = (lines, name) => lines.find((one) => one.name === name)?.state;

test("a PC with Codex and without Claude Code is ready (ADR 0152)", () => {
  const lines = judge(codexOnly);
  assert.equal(ready(lines), true);
  assert.equal(stateOf(lines, "Codex"), "ok");
  // Not there, and nobody needs it: said, with how to add it, and no failure.
  assert.equal(stateOf(lines, "Claude Code"), "optional");
  assert.equal(stateOf(lines, "Desktop Task Memory"), "optional");
  assert.match(report(lines), /Ready\. Start the company with/u);
  assert.match(report(lines), /made on the first start/u);
});

test("a PC with Claude Code and without Codex is ready too (ADR 0152)", () => {
  const lines = judge({ ...codexOnly, codex: "", claude: "C:/bin/claude.exe" });
  assert.equal(ready(lines), true);
  assert.equal(stateOf(lines, "Codex"), "optional");
});

test("with neither, nobody could work, and both are missing (ADR 0152)", () => {
  const lines = judge({ ...codexOnly, codex: "" });
  assert.equal(ready(lines), false);
  assert.equal(stateOf(lines, "Codex"), "missing");
  assert.equal(stateOf(lines, "Claude Code"), "missing");
  assert.match(report(lines), /Not ready/u);
});

test("Mind Atlas missing, or there without its packages, stops the start (ADR 0152)", () => {
  const gone = judge({
    ...codexOnly,
    atlasFound: false,
    atlasInstalled: false,
  });
  assert.equal(ready(gone), false);
  assert.match(
    report(gone),
    /git clone https:\/\/github\.com\/openceo2025\/mind-atlas\.git/u,
  );
  const bare = judge({ ...codexOnly, atlasInstalled: false });
  assert.equal(ready(bare), false);
  assert.match(report(bare), /npm install in that folder \(npm, not pnpm\)/u);
});

test("an old Node.js and missing packages say what to run (ADR 0152)", () => {
  // A little older in the same major: said, and the company still starts.
  const older = judge({ ...codexOnly, node: "24.16.0" });
  assert.equal(stateOf(older, "Node.js"), "optional");
  assert.equal(ready(older), true);
  const old = judge({ ...codexOnly, node: "22.11.0" });
  assert.equal(stateOf(old, "Node.js"), "missing");
  assert.equal(ready(old), false);
  const bare = judge({ ...codexOnly, installed: false });
  assert.equal(ready(bare), false);
  assert.match(report(bare), /corepack pnpm install --frozen-lockfile/u);
});

test("another system is said, and is not a failure (ADR 0152)", () => {
  const lines = judge({ ...codexOnly, platform: "linux" });
  assert.equal(stateOf(lines, "Windows"), "optional");
  assert.equal(ready(lines), true);
});

test("versions compare by number, not by text (ADR 0152)", () => {
  assert.equal(atLeast("24.19.0", "24.19.0"), true);
  assert.equal(atLeast("v25.1.0", "24.19.0"), true);
  assert.equal(atLeast("24.9.9", "24.19.0"), false);
  assert.equal(atLeast("24.19", "24.19.0"), true);
});
