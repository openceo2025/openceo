import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import prettier from "prettier";
import { GENERATED_FIXTURE_FILES } from "../packages/testkit/src/fixtures.ts";

/**
 * Writes, or verifies, every committed fixture generated from `@openceo/testkit`.
 *
 * `--check` is the gate form: it fails when a committed fixture differs from
 * what the source produces. Running it twice must produce identical bytes, so
 * nothing reachable from here may read a clock, a counter, or a random source.
 *
 * Output goes through Prettier with the repository configuration, so a
 * generated fixture also satisfies `format:check`.
 */

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const checkOnly = process.argv.includes("--check");

async function render(relativePath, value) {
  const absolutePath = path.join(repositoryRoot, relativePath);
  const options = await prettier.resolveConfig(absolutePath);
  return prettier.format(JSON.stringify(value), {
    ...options,
    filepath: absolutePath,
  });
}

const failures = [];
let written = 0;
let unchanged = 0;

const seen = new Set();
for (const file of GENERATED_FIXTURE_FILES) {
  if (seen.has(file.path)) {
    failures.push(`${file.path} is generated twice by different sources.`);
    continue;
  }
  seen.add(file.path);

  const absolutePath = path.join(repositoryRoot, file.path);
  const expected = await render(file.path, file.value);
  const actual = fs.existsSync(absolutePath)
    ? fs.readFileSync(absolutePath, "utf8")
    : null;

  if (actual === expected) {
    unchanged += 1;
    continue;
  }
  if (checkOnly) {
    failures.push(
      actual === null
        ? `${file.path} is missing; run "pnpm run fixtures:generate".`
        : `${file.path} differs from its source; run "pnpm run fixtures:generate".`,
    );
    continue;
  }
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
  fs.writeFileSync(absolutePath, expected, "utf8");
  written += 1;
}

if (failures.length > 0) {
  console.error(`Generated fixtures are out of date (${failures.length}):`);
  for (const failure of failures) {
    console.error(`- ${failure}`);
  }
  process.exit(1);
}

console.log(
  checkOnly
    ? `Generated fixtures match their source: ${unchanged} file(s).`
    : `Generated fixtures: ${written} written, ${unchanged} unchanged.`,
);
