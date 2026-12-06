import path from "node:path";
import process from "node:process";
import { spawnSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
  DATABASE,
  planReset,
  PROJECT_NAME,
  PROJECT_VOLUMES,
  REQUIRED_EXTENSIONS,
  SERVICES,
} from "./lib/infra-config.mjs";

/**
 * Start, diagnose, stop, and reset the local development stack.
 *
 * Four commands with four clearly different consequences:
 *
 * - `up` starts the services and waits until they are genuinely usable.
 * - `doctor` reports what is actually true, and never repairs anything.
 * - `down` stops the services and keeps every volume.
 * - `reset` destroys data, only when asked twice, and only inside this
 *   project's own volume namespace.
 *
 * The split matters more than it looks. A `down` that also removed volumes
 * would make "stop for the day" and "throw away my work" the same keystroke,
 * and the difference would only become visible afterwards.
 */

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const composeFile = path.join(repositoryRoot, "infra", "docker-compose.yml");

function docker(args, { capture = true } = {}) {
  return spawnSync("docker", args, {
    cwd: repositoryRoot,
    encoding: "utf8",
    shell: false,
    stdio: capture ? "pipe" : "inherit",
  });
}

function compose(args, options) {
  return docker(["compose", "--file", composeFile, ...args], options);
}

/**
 * Confirms a container runtime is reachable before anything else runs.
 *
 * Reported as its own failure because "docker is installed but its daemon is
 * not running" and "the stack is broken" need completely different responses,
 * and a compose error message does not make that distinction obvious.
 */
function requireDockerDaemon() {
  const probe = docker(["version", "--format", "{{.Server.Version}}"]);
  if (probe.error !== undefined) {
    console.error(
      "docker was not found on PATH. Install Docker Desktop, or a compatible\n" +
        "runtime that provides the `docker` and `docker compose` commands.",
    );
    process.exit(1);
  }
  if (probe.status !== 0) {
    console.error(
      "The docker CLI is installed but no daemon answered.\n" +
        "Start Docker Desktop (or your container runtime) and try again.\n" +
        `Reported: ${(probe.stderr || probe.stdout).trim().split("\n")[0] ?? ""}`,
    );
    process.exit(1);
  }
  return probe.stdout.trim();
}

/** One check the doctor performed, and what it found. */
function check(name, status, detail) {
  return { name, status, detail };
}

function runningServices() {
  const result = compose(["ps", "--services", "--status", "running"]);
  if (result.status !== 0) {
    return [];
  }
  return result.stdout.split(/\r?\n/).filter(Boolean);
}

/**
 * Whether PostgreSQL is *usable*, which is a different question from whether
 * its process started.
 *
 * `pg_isready` answers the second. It says nothing about whether the database
 * exists, whether it is accepting queries, or whether the extensions this
 * project needs were ever installed — and the initialisation script only runs
 * on an empty data directory, so a volume created before that file existed
 * would pass every process-level check and still be unusable.
 */
function checkPostgres() {
  const checks = [];

  const accepting = compose([
    "exec",
    "-T",
    "postgres",
    "pg_isready",
    "-U",
    DATABASE.user,
    "-d",
    DATABASE.database,
  ]);
  checks.push(
    check(
      "postgres process",
      accepting.status === 0 ? "ok" : "failed",
      accepting.status === 0
        ? "accepting connections"
        : "not accepting connections",
    ),
  );
  if (accepting.status !== 0) {
    return checks;
  }

  const query = compose([
    "exec",
    "-T",
    "postgres",
    "psql",
    "-U",
    DATABASE.user,
    "-d",
    DATABASE.database,
    "-tAc",
    "select 1",
  ]);
  checks.push(
    check(
      "postgres queries",
      query.status === 0 && query.stdout.trim() === "1" ? "ok" : "failed",
      query.status === 0 ? "answered a query" : "could not answer a query",
    ),
  );
  if (query.status !== 0) {
    return checks;
  }

  const extensions = compose([
    "exec",
    "-T",
    "postgres",
    "psql",
    "-U",
    DATABASE.user,
    "-d",
    DATABASE.database,
    "-tAc",
    `select extname from pg_extension where extname in ('${REQUIRED_EXTENSIONS.join("','")}') order by extname`,
  ]);
  const found = extensions.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const missing = REQUIRED_EXTENSIONS.filter((name) => !found.includes(name));
  checks.push(
    check(
      "postgres extensions",
      missing.length === 0 ? "ok" : "failed",
      missing.length === 0
        ? found.join(", ")
        : `missing ${missing.join(", ")}; the volume may predate infra/postgres/init`,
    ),
  );

  return checks;
}

/**
 * Whether Temporal is usable.
 *
 * Probed with the CLI inside the container, because that is the only client
 * guaranteed to be present: requiring a host-installed `temporal` binary would
 * make the doctor unable to answer on a machine that has everything it needs.
 * If neither known CLI is in the image, that is reported as unknown rather than
 * as a pass — a check that cannot run has not succeeded.
 */
function checkTemporal() {
  const attempts = [
    ["temporal", "operator", "cluster", "health", "--address", "temporal:7233"],
    ["tctl", "--address", "temporal:7233", "cluster", "health"],
  ];

  for (const command of attempts) {
    const result = compose(["exec", "-T", "temporal", ...command]);
    if (result.status === 0) {
      return [
        check("temporal cluster", "ok", `healthy (via \`${command[0]}\`)`),
      ];
    }
    // A non-zero status from a CLI that exists means the cluster is not ready.
    // A missing binary produces a different failure, and only that one is worth
    // falling through to the next attempt for.
    const output = `${result.stdout}${result.stderr}`.toLowerCase();
    const missingBinary =
      output.includes("executable file not found") ||
      output.includes("no such file");
    if (!missingBinary) {
      return [
        check(
          "temporal cluster",
          "failed",
          `\`${command[0]}\` reported the cluster is not healthy`,
        ),
      ];
    }
  }

  return [
    check(
      "temporal cluster",
      "unknown",
      "neither `temporal` nor `tctl` exists in the image, so readiness could not be established",
    ),
  ];
}

function report(checks) {
  for (const entry of checks) {
    const mark =
      entry.status === "ok"
        ? "ok  "
        : entry.status === "unknown"
          ? "?   "
          : "FAIL";
    console.log(`${mark} ${entry.name.padEnd(20)} ${entry.detail}`);
  }
  return checks.every((entry) => entry.status === "ok");
}

function diagnose() {
  const running = runningServices();
  const checks = [
    check(
      "compose services",
      running.length === 3 ? "ok" : "failed",
      running.length === 0
        ? "none running; run `pnpm run infra:up`"
        : `running: ${running.join(", ")}`,
    ),
  ];
  if (running.includes("postgres")) {
    checks.push(...checkPostgres());
  }
  if (running.includes("temporal")) {
    checks.push(...checkTemporal());
  }
  return checks;
}

async function commandUp() {
  const version = requireDockerDaemon();
  console.log(`docker daemon ${version}`);
  console.log("Starting the local stack. The first run downloads images.");

  const started = compose(["up", "--detach", "--wait"], { capture: false });
  if (started.status !== 0) {
    console.error(
      "\nThe stack did not start. `pnpm run infra:doctor` reports why.",
    );
    process.exit(started.status ?? 1);
  }

  // `--wait` only honours the healthchecks that are declared. Readiness beyond
  // that is what the doctor establishes, so it is polled here rather than
  // assumed from a zero exit status.
  const deadline = Date.now() + 120_000;
  let checks = diagnose();
  while (
    !checks.every((entry) => entry.status === "ok") &&
    Date.now() < deadline
  ) {
    await delay(2000);
    checks = diagnose();
  }

  console.log("");
  const healthy = report(checks);
  console.log("");
  console.log(
    `postgres   127.0.0.1:${SERVICES.postgres.port}  (database ${DATABASE.database})`,
  );
  console.log(`temporal   127.0.0.1:${SERVICES.temporal.port}`);
  console.log(
    `temporal   http://127.0.0.1:${SERVICES.temporalUi.port}  (web UI)`,
  );

  if (!healthy) {
    console.error("\nThe stack started but is not fully ready.");
    process.exit(1);
  }
}

function commandDoctor() {
  requireDockerDaemon();
  const healthy = report(diagnose());
  if (!healthy) {
    process.exit(1);
  }
}

function commandDown() {
  requireDockerDaemon();
  // No `--volumes`. Stopping is not throwing away data, and the command that
  // does is called `reset` and asks first.
  const result = compose(["down", "--remove-orphans"], { capture: false });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
  console.log(
    "Stopped. Data volumes are untouched; `infra:reset` removes them.",
  );
}

function commandReset(argv) {
  const confirmed = argv.includes("--yes");
  const requested = argv.filter((value) => !value.startsWith("--"));
  const { removable, refused } = planReset(requested);

  // Validation and confirmation come before the daemon check, on purpose. Both
  // are decisions this script makes on its own, and neither should depend on
  // whether Docker happens to be running: a refusal that reported "start
  // Docker" would suggest the request was acceptable and merely blocked.
  for (const entry of refused) {
    console.error(`refused: ${entry.name} ${entry.reason}.`);
  }
  if (refused.length > 0) {
    process.exit(1);
  }

  if (!confirmed) {
    console.log("This would permanently delete:");
    for (const name of removable) {
      console.log(`  ${name}`);
    }
    console.log("\nNothing has been deleted. Re-run with --yes to confirm.");
    return;
  }

  requireDockerDaemon();
  const stopped = compose(["down", "--remove-orphans"], { capture: false });
  if (stopped.status !== 0) {
    process.exit(stopped.status ?? 1);
  }
  for (const name of removable) {
    const removedVolume = docker(["volume", "rm", "--force", name]);
    if (removedVolume.status !== 0) {
      console.error(`Could not remove ${name}: ${removedVolume.stderr.trim()}`);
      process.exit(removedVolume.status ?? 1);
    }
    console.log(`removed ${name}`);
  }
  console.log(
    "\nReset complete. `pnpm run infra:up` recreates an empty stack.",
  );
}

const [command, ...rest] = process.argv.slice(2);

switch (command) {
  case "up":
    await commandUp();
    break;
  case "doctor":
    commandDoctor();
    break;
  case "down":
    commandDown();
    break;
  case "reset":
    commandReset(rest);
    break;
  default:
    console.error(
      `Usage: node scripts/infra.mjs <up|doctor|down|reset>\n` +
        `\n` +
        `  up      start ${PROJECT_NAME} and wait until it is usable\n` +
        `  doctor  report what is actually true; repairs nothing\n` +
        `  down    stop the services and keep every volume\n` +
        `  reset   delete ${PROJECT_VOLUMES.join(", ")} after --yes\n`,
    );
    process.exit(2);
}
