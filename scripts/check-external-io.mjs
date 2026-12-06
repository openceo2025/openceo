import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { readJson } from "./lib/backlog.mjs";
import { findExternalIo } from "./lib/external-io.mjs";
import {
  expandWorkspaceGlobs,
  parseWorkspacePackageGlobs,
} from "./lib/workspace.mjs";

/**
 * Fails when our own source reaches for the network, another process, or a
 * worker from a layer that is not allowed to (INV-018).
 *
 * It is separate from `check:boundaries` because it answers a different
 * question. Boundaries ask which layer may know about which; this asks whether
 * the offline test guarantee still holds, which a legal import can break.
 */

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const SOURCE_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
]);
const IGNORED_DIRECTORIES = new Set([
  "node_modules",
  "dist",
  "build",
  ".turbo",
  ".next",
  ".next-office",
  ".next-child",
  ".next-publisher",
  "coverage",
]);

const config = readJson(
  path.join(repositoryRoot, "config", "architecture-boundaries.json"),
);

function listDirectories(relativeParent) {
  const absolute = path.join(repositoryRoot, relativeParent);
  if (!fs.existsSync(absolute)) {
    return [];
  }
  return fs
    .readdirSync(absolute, { withFileTypes: true })
    .filter(
      (entry) => entry.isDirectory() && !IGNORED_DIRECTORIES.has(entry.name),
    )
    .map((entry) => entry.name);
}

const packageDirectories = expandWorkspaceGlobs(
  parseWorkspacePackageGlobs(
    fs.readFileSync(path.join(repositoryRoot, "pnpm-workspace.yaml"), "utf8"),
  ),
  listDirectories,
);

function collectSourceFiles(packageDir) {
  const files = [];
  const walk = (relativeDir) => {
    const absoluteDir = path.join(repositoryRoot, relativeDir);
    for (const entry of fs.readdirSync(absoluteDir, { withFileTypes: true })) {
      const relativePath = `${relativeDir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!IGNORED_DIRECTORIES.has(entry.name)) {
          walk(relativePath);
        }
        continue;
      }
      if (SOURCE_EXTENSIONS.has(path.extname(entry.name))) {
        files.push(relativePath);
      }
    }
  };
  walk(packageDir);
  return files;
}

const files = [];
for (const packageDir of packageDirectories) {
  for (const relativePath of collectSourceFiles(packageDir)) {
    const text = fs.readFileSync(
      path.join(repositoryRoot, relativePath),
      "utf8",
    );
    const preprocessed = ts.preProcessFile(text, true, true);
    files.push({
      path: relativePath,
      text,
      specifiers: preprocessed.importedFiles.map(
        (reference) => reference.fileName,
      ),
    });
  }
}

const errors = findExternalIo(files, config);

if (errors.length > 0) {
  console.error(`External I/O checks failed (${errors.length}):`);
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log(
  `External I/O checks passed: ${files.length} source file(s), ` +
    `${config.external_io.forbidden_modules.length} forbidden module(s), ` +
    `${config.external_io.network_capable_layers.length} network-capable layer(s).`,
);
