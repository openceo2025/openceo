import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import test from "node:test";
import {
  emptyState,
  readRelease,
  probeVersion,
  observe,
  sourceIdentity,
  verifyOffline,
  summarize,
  validateState,
  withState,
  OFFICIAL_SOURCES,
  OFFLINE_TESTS,
} from "../scripts/lib/provider-maintenance.mjs";

const AT = "2026-11-06T12:00:00.000Z";
const LATER = "2026-11-06T13:00:00.000Z";
const known = (version) => ({ status: "known", version, reason: null });
const unknown = () => readRelease(undefined, "codex");
const release = (provider = "codex", version = "0.167.0") => ({
  format: "openceo.provider-release.v1",
  provider,
  version,
  sourceUrl: OFFICIAL_SOURCES[provider],
  retrievedAt: AT,
});

function fixture(t) {
  const root = fs.mkdtempSync(path.join(tmpdir(), "openceo-maintenance-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const input of [
    ...OFFLINE_TESTS,
    "packages/contracts/src/index.ts",
    "packages/domain/src/index.ts",
    "scripts/provider-maintenance.mjs",
    "scripts/lib/provider-maintenance.mjs",
    "pnpm-lock.yaml",
    "packages/contracts/tsconfig.build.json",
    "packages/domain/tsconfig.build.json",
    "tsconfig.base.json",
  ]) {
    const file = path.join(root, input);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "// offline source input\n");
  }
  const calls = [];
  const behaviour = { version: "0.167.0", status: 0, failProbe: false };
  function run(binary, args, options) {
    calls.push({ binary, args, options });
    if (binary === "git") return { status: 0, stdout: "a".repeat(40) };
    if (args[0] === "--version") {
      if (behaviour.failProbe)
        return { error: new Error("private diagnostic") };
      return { status: 0, stdout: `codex-cli ${behaviour.version}` };
    }
    return { status: behaviour.status };
  }
  return { root, run, behaviour, calls };
}

test("version probes send only --version without a shell and discard diagnostics", () => {
  const calls = [];
  const run = (...args) => {
    calls.push(args);
    return { status: 0, stdout: "codex-cli 0.167.0\n", stderr: "private" };
  };
  assert.deepEqual(
    probeVersion("codex", "C:/日本語 path/codex.exe", run),
    known("0.167.0"),
  );
  assert.deepEqual(calls[0][1], ["--version"]);
  assert.equal(calls[0][2].shell, false);
  assert.equal(calls[0][2].windowsHide, true);
  assert.equal(calls[0][2].timeout, 10_000);
  assert.deepEqual(
    probeVersion("claude", undefined, () => ({
      status: 0,
      stdout: "2.1.318 (Claude Code)\n",
    })),
    known("2.1.318"),
  );
  assert.throws(() => probeVersion("other", undefined, run));
});

test("probe failure, timeout and ambiguous stdout stay unknown, never version zero", () => {
  for (const result of [
    { error: new Error("private diagnostic"), stdout: "0.0.0" },
    { status: 1, stderr: "private diagnostic" },
    { status: 0, signal: "SIGTERM" },
    { status: 0, stdout: "some new format 0.167.0" },
    { status: 0, stdout: "codex-cli 0.167.0\nextra private line" },
  ]) {
    const reading = probeVersion("codex", undefined, () => result);
    assert.equal(reading.status, "unknown");
    assert.equal(reading.version, null);
    assert.ok(!JSON.stringify(reading).includes("private"));
  }
});

test("release metadata is explicit, provider-bound and clearly caller supplied", () => {
  const value = readRelease(release(), "codex");
  assert.match(value.evidence, /caller_supplied/);
  for (const invalid of [
    { ...release(), sourceUrl: "https://untrusted.example/changelog" },
    { ...release(), sourceUrl: `${OFFICIAL_SOURCES.codex}?token=private` },
    { ...release(), provider: "claude" },
    { ...release(), version: "latest" },
    { ...release(), retrievedAt: "today" },
    { ...release(), command: "npm upgrade" },
  ])
    assert.throws(() => readRelease(invalid, "codex"));
  assert.equal(readRelease(undefined, "claude").status, "unknown");
});

test("observing repeatedly persists one work item per exact version and retains unknown observations", (t) => {
  const { root } = fixture(t);
  for (const at of [AT, LATER]) {
    withState(root, (state) =>
      observe(
        state,
        "codex",
        known("0.166.0"),
        readRelease(release(), "codex"),
        at,
      ),
    );
  }
  const value = withState(root, (state) => {
    assert.equal(state.observations.length, 1);
    assert.equal(state.observations[0].lastSeenAt, LATER);
    assert.equal(state.workItems.length, 2);
    observe(
      state,
      "codex",
      { status: "unknown", version: null, reason: "command_failed" },
      unknown(),
      LATER,
    );
    return summarize(state, "b".repeat(64));
  });
  assert.equal(value.observations.length, 2);
  assert.ok(value.workItems.every((item) => item.status === "review_needed"));
  assert.ok(value.workItems.every((item) => item.verification === "unknown"));
});

test("only passing fixed offline suites verify the installed exact version; reruns deduplicate", (t) => {
  const { root, run, calls } = fixture(t);
  const state = emptyState();
  const options = {
    provider: "codex",
    version: "0.167.0",
    repositoryRoot: root,
    at: AT,
  };
  for (let i = 0; i < 2; i += 1)
    assert.equal(verifyOffline(state, options, run), "passed");
  assert.equal(state.workItems[0].verifications.length, 1);
  const value = summarize(state, sourceIdentity(root, run).sourceDigest)
    .workItems[0];
  assert.equal(value.status, "offline_verified");
  assert.equal(value.liveCliCompatibility, "unknown");
  assert.equal(value.verifications[0].build, "passed");
  assert.ok(calls.some((call) => call.args[1] === "--build"));
  assert.deepEqual(
    calls
      .filter((call) => call.args[0] === "--test")
      .slice(0, 4)
      .map((call) => call.args[1]),
    OFFLINE_TESTS,
  );
  assert.ok(calls.every((call) => call.options.shell === false));
});

test("new installed versions and changed regression source require their own review", (t) => {
  const { root, run, behaviour } = fixture(t);
  const state = emptyState();
  const options = {
    provider: "codex",
    version: "0.167.0",
    repositoryRoot: root,
    at: AT,
  };
  verifyOffline(state, options, run);
  fs.appendFileSync(path.join(root, OFFLINE_TESTS[0]), "// changed\n");
  assert.equal(
    summarize(state, sourceIdentity(root, run).sourceDigest).workItems[0]
      .status,
    "review_needed",
  );
  behaviour.version = "0.168.0";
  assert.equal(verifyOffline(state, options, run), "unknown");
  const next = summarize(
    state,
    sourceIdentity(root, run).sourceDigest,
  ).workItems.find((item) => item.version === "0.168.0");
  assert.equal(next.status, "review_needed");
  assert.equal(next.verification, "unknown");
});

test("failed, unknown and changed-during-checks results cannot preserve a previous pass", (t) => {
  const { root, run, behaviour } = fixture(t);
  const state = emptyState();
  const options = {
    provider: "codex",
    version: "0.167.0",
    repositoryRoot: root,
    at: AT,
  };
  verifyOffline(state, options, run);
  behaviour.status = 1;
  assert.equal(verifyOffline(state, options, run), "failed");
  assert.equal(
    summarize(state, sourceIdentity(root, run).sourceDigest).workItems[0]
      .status,
    "review_needed",
  );
  behaviour.status = null;
  assert.equal(verifyOffline(state, options, run), "unknown");
  behaviour.status = 0;
  const changingRun = (binary, args, options) => {
    const result = run(binary, args, options);
    if (args[0] === "--test") behaviour.version = "0.168.0";
    return result;
  };
  assert.equal(verifyOffline(state, options, changingRun), "unknown");
  assert.ok(state.workItems.some((item) => item.version === "0.168.0"));
  assert.equal(
    summarize(state, sourceIdentity(root, run).sourceDigest).current[0]
      .installed.version,
    "0.168.0",
  );
  const corrupted = JSON.parse(JSON.stringify(state));
  corrupted.workItems[0].verifications.at(-1).outcome = "passed";
  assert.throws(() => validateState(corrupted));
});

test("state writes are atomic, locked and fail closed on corrupt state and symlinks", (t) => {
  const { root } = fixture(t);
  withState(root, () => {});
  const directory = path.join(root, "artifacts", "provider-maintenance");
  const file = path.join(directory, "state.json");
  const original = fs.readFileSync(file, "utf8");
  assert.throws(() =>
    withState(root, () => {
      throw new Error("failed action");
    }),
  );
  assert.equal(fs.readFileSync(file, "utf8"), original);
  const temporary = path.join(directory, `state-${process.pid}.tmp`);
  fs.writeFileSync(temporary, "pre-existing data");
  assert.throws(() => withState(root, () => {}));
  assert.equal(fs.readFileSync(temporary, "utf8"), "pre-existing data");
  fs.unlinkSync(temporary);
  fs.writeFileSync(path.join(directory, "state.lock"), "");
  assert.throws(() => withState(root, () => {}), /locked/);
  fs.unlinkSync(path.join(directory, "state.lock"));
  fs.writeFileSync(file, "private invalid json");
  assert.throws(
    () => withState(root, () => {}),
    /existing file was not changed/,
  );
  assert.equal(fs.readFileSync(file, "utf8"), "private invalid json");
  fs.rmSync(directory, { recursive: true });
  const outside = path.join(root, "outside");
  fs.mkdirSync(outside);
  fs.symlinkSync(
    outside,
    directory,
    process.platform === "win32" ? "junction" : "dir",
  );
  assert.throws(() => withState(root, () => {}), /symlink/);
  assert.deepEqual(fs.readdirSync(outside), []);
});

test("CLI help and invalid options never run an upgrade, inference or implicit fetch", () => {
  const help = spawnSync(
    process.execPath,
    ["scripts/provider-maintenance.mjs", "--help"],
    { encoding: "utf8" },
  );
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /No updates, inference or schedules/);
  for (const args of [
    ["update"],
    ["observe", "--provider", "codex", "--command", "update"],
    ["status", "--fetch", "yes"],
  ]) {
    const result = spawnSync(
      process.execPath,
      ["scripts/provider-maintenance.mjs", ...args],
      { encoding: "utf8" },
    );
    assert.equal(result.status, 1);
  }
});
