import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import prettier from "prettier";
import { runSlice, SLICE_SCENARIOS } from "../apps/api/src/slice/scenario.ts";

/**
 * Writes, or verifies, the golden traces of the offline vertical slice.
 *
 * These are the only generated fixtures produced by *running* the system rather
 * than by describing it. That is the point: a hand-written trace proves that
 * somebody could imagine the output, while a recorded one proves the wiring
 * actually produces it, and `--check` turns any change in that wiring into a
 * visible diff instead of a silent behaviour change.
 *
 * Every scenario runs under a fixed clock and counter-based identifiers, so
 * running this twice must produce identical bytes.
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

for (const scenario of SLICE_SCENARIOS) {
  const relativePath = `fixtures/slice/v1/${scenario}.json`;
  const absolutePath = path.join(repositoryRoot, relativePath);
  const expected = await render(relativePath, await runSlice(scenario));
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
        ? `${relativePath} is missing; run "pnpm run fixtures:generate".`
        : `${relativePath} differs from what the slice produces; run "pnpm run fixtures:generate".`,
    );
    continue;
  }
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
  fs.writeFileSync(absolutePath, expected, "utf8");
  written += 1;
}

if (failures.length > 0) {
  console.error(`Slice traces are out of date (${failures.length}):`);
  for (const failure of failures) {
    console.error(`- ${failure}`);
  }
  process.exit(1);
}

console.log(
  checkOnly
    ? `Slice traces match the slice: ${unchanged} file(s).`
    : `Slice traces: ${written} written, ${unchanged} unchanged.`,
);
