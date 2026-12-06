import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const require = createRequire(import.meta.url);

// Turbo executes each package script through the package manager named in
// `packageManager`, so it needs a real `pnpm` executable on PATH. Corepack can
// place one inside the repository, which keeps the gate working without a
// global install and without the administrator rights that `corepack enable`
// needs to write into the Node installation directory.
const corepackBinDirectory = path.join(
  repositoryRoot,
  "node_modules",
  ".corepack-bin",
);
const PNPM_SHIM_COMMAND =
  "corepack enable --install-directory node_modules/.corepack-bin pnpm";

function hasPnpmBinary() {
  const names =
    process.platform === "win32"
      ? ["pnpm.CMD", "pnpm.cmd", "pnpm.exe", "pnpm.bat"]
      : ["pnpm"];
  const directories = [
    corepackBinDirectory,
    ...(process.env["PATH"] ?? "").split(path.delimiter),
  ];
  return directories.some(
    (directory) =>
      directory !== "" &&
      names.some((name) => fs.existsSync(path.join(directory, name))),
  );
}

/**
 * Executables are launched through the current Node binary rather than through
 * a `.cmd` shim, so the gate behaves the same in PowerShell, in a POSIX shell,
 * and inside CI, and never depends on a globally installed tool.
 */
function binary(packageName, binName) {
  const manifestPath = require.resolve(`${packageName}/package.json`);
  const manifest = require(manifestPath);
  const entry =
    typeof manifest.bin === "string" ? manifest.bin : manifest.bin[binName];
  return path.resolve(path.dirname(manifestPath), entry);
}

const prettierArgs = [
  "--check",
  ".",
  "--ignore-path",
  ".gitignore",
  "--ignore-path",
  "config/prettierignore",
];

// Turbo must not phone home: the gate is specified to run offline.
const turboEnvironment = {
  TURBO_TELEMETRY_DISABLED: "1",
  TURBO_NO_UPDATE_NOTIFIER: "1",
  DO_NOT_TRACK: "1",
  PATH: [corepackBinDirectory, process.env["PATH"] ?? ""].join(path.delimiter),
};

// A fresh clone has no such file, and corepack does not make the folder it
// is told to write into (ENOENT), so the gate makes both (ADR 0152).
// Writing a shim reads nothing from the network.
if (!hasPnpmBinary()) {
  fs.mkdirSync(corepackBinDirectory, { recursive: true });
  spawnSync(
    "corepack",
    ["enable", "--install-directory", corepackBinDirectory, "pnpm"],
    { stdio: "inherit", shell: process.platform === "win32" },
  );
}
if (!hasPnpmBinary()) {
  console.error(
    "[gate] pnpm was not found, so Turbo cannot run the package scripts.\n" +
      `[gate] the gate could not make a repository-local shim. With the folder node_modules/.corepack-bin made, run:\n    ${PNPM_SHIM_COMMAND}`,
  );
  process.exit(1);
}

const checks = [
  {
    label: "repository contracts",
    args: ["scripts/check-repo.mjs"],
  },
  {
    label: "architecture boundaries",
    args: ["scripts/check-boundaries.mjs"],
  },
  {
    label: "external I/O",
    args: ["scripts/check-external-io.mjs"],
  },
  // The repository is public: what is committed is published (ADR 0151).
  {
    label: "public information",
    args: ["scripts/check-public.mjs"],
  },
  // Freshness of the generated files, before anything reads them. Without
  // these, a committed schema or fixture could disagree with the source that
  // is supposed to produce it and nothing would fail.
  {
    label: "generated contracts",
    args: ["scripts/generate-contracts.mjs", "--check"],
  },
  {
    label: "generated fixtures",
    args: ["scripts/generate-fixtures.mjs", "--check"],
  },
  {
    label: "formatting",
    args: [binary("prettier", "prettier"), ...prettierArgs],
  },
  {
    label: "lint",
    args: [
      binary("eslint", "eslint"),
      ".",
      "--config",
      "config/eslint.config.mjs",
      "--max-warnings",
      "0",
    ],
  },
  {
    label: "package typecheck",
    args: [binary("turbo", "turbo"), "run", "typecheck"],
    env: turboEnvironment,
  },
  {
    label: "package tests",
    args: [binary("turbo", "turbo"), "run", "test"],
    env: turboEnvironment,
  },
  {
    label: "package builds",
    args: [binary("turbo", "turbo"), "run", "build"],
    env: turboEnvironment,
  },
  // The golden traces are made by running the slice, which imports the
  // workspace packages through their built `dist`. Checked here, after the
  // builds, so a fresh clone passes without a separate `pnpm run build` first.
  {
    label: "golden slice traces",
    args: ["scripts/generate-slice-fixtures.mjs", "--check"],
  },
  {
    label: "repository tooling tests",
    args: ["--test", "tests/**/*.test.mjs"],
  },
  // The slice runs after the package tests, because a failure here is only
  // interesting once each piece it wires together is known to be sound.
  {
    label: "offline vertical slice",
    args: ["--test", "apps/api/src/slice/**/*.test.ts"],
  },
  {
    label: "unstaged whitespace",
    command: "git",
    args: ["diff", "--check"],
  },
  {
    label: "staged whitespace",
    command: "git",
    args: ["diff", "--cached", "--check"],
  },
];

for (const check of checks) {
  console.log(`\n[gate] ${check.label}`);
  const result = spawnSync(check.command ?? process.execPath, check.args, {
    cwd: repositoryRoot,
    encoding: "utf8",
    shell: false,
    env: { ...process.env, ...check.env },
  });
  if (result.error) {
    console.error(`[gate] failed to start: ${check.label}`);
    console.error(result.error.message);
    process.exit(1);
  }
  if (result.stdout) {
    process.stdout.write(result.stdout);
  }
  if (result.stderr) {
    process.stderr.write(result.stderr);
  }
  if (result.status !== 0) {
    console.error(`[gate] failed: ${check.label}`);
    process.exit(result.status ?? 1);
  }
}

console.log("\n[gate] all checks passed.");
