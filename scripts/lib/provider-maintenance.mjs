import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";

export const FORMAT = "openceo.provider-maintenance.v1";
export const OFFICIAL_SOURCES = Object.freeze({
  codex: "https://learn.chatgpt.com/docs/changelog",
  claude: "https://code.claude.com/docs/en/changelog",
});
export const OFFLINE_TESTS = Object.freeze([
  "packages/integrations/mind-atlas/src/mapping.test.ts",
  "packages/integrations/mind-atlas/src/sse.test.ts",
  "packages/integrations/company/src/recorded.test.ts",
  "packages/integrations/company/src/run-usage.test.ts",
]);
const VERSION =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/;
const REASONS = ["not_supplied", "command_failed", "unrecognized_version"];
const hexDigest = (value) => createHash("sha256").update(value).digest("hex");
const digest = (value) => hexDigest(JSON.stringify(value));
const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const timestamp = (value) =>
  typeof value === "string" &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) &&
  !Number.isNaN(Date.parse(value));

export function checkProvider(provider) {
  if (!Object.hasOwn(OFFICIAL_SOURCES, provider)) {
    throw new Error("provider must be codex or claude");
  }
  return provider;
}

export function checkVersion(version) {
  if (typeof version !== "string" || !VERSION.test(version)) {
    throw new Error("version must be an explicit three-part CLI version");
  }
  return version;
}

function checkReading(value) {
  if (!isObject(value)) throw new Error("invalid maintenance reading");
  if (value.status === "known" && value.reason === null) {
    checkVersion(value.version);
  } else if (
    value.status !== "unknown" ||
    value.version !== null ||
    !REASONS.includes(value.reason)
  ) {
    throw new Error("invalid maintenance reading");
  }
}

export function emptyState() {
  return { format: FORMAT, observations: [], workItems: [] };
}

export function validateState(state) {
  if (
    !isObject(state) ||
    state.format !== FORMAT ||
    !Array.isArray(state.observations) ||
    !Array.isArray(state.workItems)
  ) {
    throw new Error("invalid maintenance state; existing file was not changed");
  }
  const ids = new Set();
  for (const item of state.observations) {
    checkProvider(item.provider);
    checkReading(item.installed);
    checkReading(item.release);
    if (
      !timestamp(item.firstSeenAt) ||
      !timestamp(item.lastSeenAt) ||
      item.id !== digest([item.provider, item.installed, item.release]) ||
      ids.has(item.id)
    ) {
      throw new Error("invalid maintenance observation");
    }
    ids.add(item.id);
  }
  ids.clear();
  for (const item of state.workItems) {
    checkProvider(item.provider);
    checkVersion(item.version);
    if (
      item.id !== digest([item.provider, item.version]) ||
      ids.has(item.id) ||
      !timestamp(item.createdAt) ||
      !Array.isArray(item.verifications)
    ) {
      throw new Error("invalid maintenance work item");
    }
    ids.add(item.id);
    for (const result of item.verifications) {
      if (
        !["passed", "failed", "unknown"].includes(result.outcome) ||
        !timestamp(result.checkedAt) ||
        !/^[a-f0-9]{64}$/.test(result.sourceDigest) ||
        !/^[a-f0-9]{40,64}$/.test(result.sourceCommit) ||
        !["passed", "failed", "unknown"].includes(result.build) ||
        !Array.isArray(result.checks) ||
        result.checks.length !== OFFLINE_TESTS.length ||
        result.checks.some(
          (check, index) =>
            check.test !== OFFLINE_TESTS[index] ||
            !["passed", "failed", "unknown"].includes(check.outcome),
        ) ||
        result.id !==
          digest([
            item.provider,
            item.version,
            result.sourceDigest,
            result.build,
            result.outcome,
            result.checks,
          ])
      ) {
        throw new Error("invalid maintenance verification");
      }
      if (
        result.outcome === "passed" &&
        (result.build !== "passed" ||
          result.checks.some((check) => check.outcome !== "passed"))
      ) {
        throw new Error(
          "a failed or unknown check cannot verify compatibility",
        );
      }
    }
  }
  return state;
}

export function readRelease(input, provider) {
  checkProvider(provider);
  if (input === undefined) {
    return { status: "unknown", version: null, reason: "not_supplied" };
  }
  if (
    !isObject(input) ||
    Object.keys(input).sort().join(",") !==
      "format,provider,retrievedAt,sourceUrl,version" ||
    input.format !== "openceo.provider-release.v1" ||
    input.provider !== provider ||
    input.sourceUrl !== OFFICIAL_SOURCES[provider] ||
    !timestamp(input.retrievedAt)
  ) {
    throw new Error("invalid release metadata or unsupported official source");
  }
  checkVersion(input.version);
  return {
    status: "known",
    version: input.version,
    reason: null,
    sourceUrl: input.sourceUrl,
    retrievedAt: input.retrievedAt,
    evidence: "caller_supplied; not independently fetched",
  };
}

export function probeVersion(provider, binary, run = spawnSync, cwd) {
  checkProvider(provider);
  // No shell, user-supplied arguments, inference, update, login or discovery.
  const result = run(binary ?? provider, ["--version"], {
    cwd,
    encoding: "utf8",
    shell: false,
    windowsHide: true,
    timeout: 10_000,
    maxBuffer: 16_384,
  });
  if (result.error || result.status !== 0 || result.signal) {
    return { status: "unknown", version: null, reason: "command_failed" };
  }
  const pattern =
    provider === "codex"
      ? /^codex(?:-cli)?\s+(\S+)\s*$/
      : /^(\S+)\s+\(Claude Code\)\s*$/;
  const version = pattern.exec(result.stdout?.trim() ?? "")?.[1];
  if (!version || !VERSION.test(version)) {
    return { status: "unknown", version: null, reason: "unrecognized_version" };
  }
  // Raw stdout/stderr can contain local paths or diagnostics: never persist it.
  return { status: "known", version, reason: null };
}

export function observe(state, provider, installed, release, at) {
  validateState(state);
  checkProvider(provider);
  checkReading(installed);
  checkReading(release);
  if (!timestamp(at)) throw new Error("invalid observation timestamp");
  const id = digest([provider, installed, release]);
  const existing = state.observations.find((item) => item.id === id);
  if (existing) {
    existing.lastSeenAt = at;
    state.observations = state.observations.filter((item) => item.id !== id);
    state.observations.push(existing);
  } else {
    state.observations.push({
      id,
      provider,
      installed,
      release,
      firstSeenAt: at,
      lastSeenAt: at,
    });
  }
  for (const reading of [installed, release]) {
    if (
      reading.status === "known" &&
      !state.workItems.some(
        (item) =>
          item.provider === provider && item.version === reading.version,
      )
    ) {
      state.workItems.push({
        id: digest([provider, reading.version]),
        provider,
        version: reading.version,
        createdAt: at,
        verifications: [],
      });
    }
  }
  return state;
}

export function sourceIdentity(repositoryRoot, run = spawnSync) {
  const revision = run("git", ["rev-parse", "HEAD"], {
    cwd: repositoryRoot,
    encoding: "utf8",
    shell: false,
    windowsHide: true,
    timeout: 10_000,
  });
  const sourceCommit = revision.stdout?.trim() ?? "";
  if (revision.status !== 0 || !/^[a-f0-9]{40,64}$/.test(sourceCommit)) {
    throw new Error("cannot identify source commit");
  }
  // Commit alone misses uncommitted fixes. Hash all inputs of these suites,
  // including contracts and the runner, while excluding generated/build files.
  const hashes = [];
  function walk(relative) {
    const absolute = path.join(repositoryRoot, relative);
    const stat = fs.lstatSync(absolute);
    if (stat.isSymbolicLink()) throw new Error("source input is a symlink");
    if (stat.isDirectory()) {
      for (const name of fs.readdirSync(absolute).sort()) {
        walk(path.join(relative, name));
      }
    } else {
      hashes.push([
        relative.replaceAll("\\", "/"),
        hexDigest(fs.readFileSync(absolute)),
      ]);
    }
  }
  for (const relative of [
    "packages/integrations/mind-atlas/src",
    "packages/integrations/company/src",
    "packages/contracts/src",
    "packages/domain/src",
    "packages/contracts/tsconfig.build.json",
    "packages/domain/tsconfig.build.json",
    "tsconfig.base.json",
    "scripts/provider-maintenance.mjs",
    "scripts/lib/provider-maintenance.mjs",
    "pnpm-lock.yaml",
  ])
    walk(relative);
  return { sourceCommit, sourceDigest: digest(hashes) };
}

export function verifyOffline(
  state,
  { provider, version, binary, repositoryRoot, at },
  run = spawnSync,
) {
  checkVersion(version);
  const installed = probeVersion(provider, binary, run, repositoryRoot);
  observe(state, provider, installed, readRelease(undefined, provider), at);
  if (installed.status !== "known" || installed.version !== version) {
    return "unknown";
  }
  const before = sourceIdentity(repositoryRoot, run);
  const classify = (result) =>
    result.error || result.signal || result.status === null
      ? "unknown"
      : result.status === 0
        ? "passed"
        : "failed";
  // Tests import these workspace packages through dist. Rebuild them first so
  // a stale dist cannot certify changed source. No package manager or network.
  const build = classify(
    run(
      process.execPath,
      [
        path.join(repositoryRoot, "node_modules", "typescript", "bin", "tsc"),
        "--build",
        "packages/domain/tsconfig.build.json",
        "packages/contracts/tsconfig.build.json",
      ],
      {
        cwd: repositoryRoot,
        encoding: "utf8",
        shell: false,
        windowsHide: true,
        timeout: 45_000,
        maxBuffer: 2_000_000,
      },
    ),
  );
  const checks = OFFLINE_TESTS.map((test) => {
    const result = run(process.execPath, ["--test", test], {
      cwd: repositoryRoot,
      encoding: "utf8",
      shell: false,
      windowsHide: true,
      timeout: 45_000,
      maxBuffer: 2_000_000,
    });
    return {
      test,
      outcome: classify(result),
    };
  });
  const after = sourceIdentity(repositoryRoot, run);
  const again = probeVersion(provider, binary, run, repositoryRoot);
  const stable =
    before.sourceDigest === after.sourceDigest &&
    again.status === "known" &&
    again.version === version;
  const outcome =
    !stable ||
    build === "unknown" ||
    checks.some((check) => check.outcome === "unknown")
      ? "unknown"
      : build === "passed" &&
          checks.every((check) => check.outcome === "passed")
        ? "passed"
        : "failed";
  const id = digest([
    provider,
    version,
    before.sourceDigest,
    build,
    outcome,
    checks,
  ]);
  const item = state.workItems.find(
    (one) => one.provider === provider && one.version === version,
  );
  // Move an identical rerun to the end so the last failed/passed attempt wins.
  item.verifications = item.verifications.filter((one) => one.id !== id);
  item.verifications.push({
    id,
    checkedAt: at,
    ...before,
    build,
    outcome,
    checks,
  });
  if (!stable)
    observe(state, provider, again, readRelease(undefined, provider), at);
  return outcome;
}

export function summarize(state, sourceDigest) {
  validateState(state);
  const workItems = state.workItems.map((item) => {
    const last = item.verifications.at(-1);
    return {
      ...item,
      status:
        last?.outcome === "passed" && last.sourceDigest === sourceDigest
          ? "offline_verified"
          : "review_needed",
      verification: last?.outcome ?? "unknown",
      verificationScope: "OpenCEO recorded bridge/translation regressions only",
      liveCliCompatibility: "unknown",
    };
  });
  return {
    format: FORMAT,
    current: Object.keys(OFFICIAL_SOURCES).flatMap((provider) => {
      const latest = state.observations
        .slice()
        .reverse()
        .filter((item) => item.provider === provider)
        .sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt))[0];
      if (!latest) return [];
      return [
        {
          provider,
          observedAt: latest.lastSeenAt,
          installed: latest.installed,
          release: latest.release,
          status:
            latest.installed.status === "unknown"
              ? "unknown"
              : (workItems.find(
                  (item) =>
                    item.provider === provider &&
                    item.version === latest.installed.version,
                )?.status ?? "review_needed"),
        },
      ];
    }),
    observations: state.observations,
    workItems,
  };
}

export function withState(repositoryRoot, action) {
  const directory = path.join(
    repositoryRoot,
    "artifacts",
    "provider-maintenance",
  );
  for (const location of [path.dirname(directory), directory]) {
    if (fs.existsSync(location) && fs.lstatSync(location).isSymbolicLink()) {
      throw new Error("maintenance artifacts must not be symlinked");
    }
    fs.mkdirSync(location, { recursive: true });
  }
  const file = path.join(directory, "state.json");
  if (fs.existsSync(file) && fs.lstatSync(file).isSymbolicLink()) {
    throw new Error("maintenance state must not be symlinked");
  }
  const lock = path.join(directory, "state.lock");
  let handle;
  try {
    handle = fs.openSync(lock, "wx");
  } catch {
    throw new Error(
      "maintenance state is locked; another invocation may be running",
    );
  }
  const temporary = path.join(directory, `state-${process.pid}.tmp`);
  let wroteTemporary = false;
  try {
    let state = emptyState();
    if (fs.existsSync(file)) {
      try {
        state = validateState(JSON.parse(fs.readFileSync(file, "utf8")));
      } catch {
        throw new Error(
          "invalid maintenance state; existing file was not changed",
        );
      }
    }
    const result = action(state);
    validateState(state);
    fs.writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`, {
      flag: "wx",
    });
    wroteTemporary = true;
    fs.renameSync(temporary, file);
    return result;
  } finally {
    if (wroteTemporary && fs.existsSync(temporary)) fs.unlinkSync(temporary);
    fs.closeSync(handle);
    fs.unlinkSync(lock);
  }
}
