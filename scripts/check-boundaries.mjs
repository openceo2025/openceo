import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { readJson } from "./lib/backlog.mjs";
import { checkImports, validateWorkspacePackages } from "./lib/boundaries.mjs";
import {
  expandWorkspaceGlobs,
  parseWorkspacePackageGlobs,
} from "./lib/workspace.mjs";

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

const workspaceGlobs = parseWorkspacePackageGlobs(
  fs.readFileSync(path.join(repositoryRoot, "pnpm-workspace.yaml"), "utf8"),
);
const packageDirectories = expandWorkspaceGlobs(
  workspaceGlobs,
  listDirectories,
);

const packages = [];
const errors = [];

for (const dir of packageDirectories) {
  const manifestPath = path.join(repositoryRoot, dir, "package.json");
  if (!fs.existsSync(manifestPath)) {
    errors.push(`${dir} is inside the workspace but has no package.json.`);
    continue;
  }
  const manifest = readJson(manifestPath);
  packages.push({
    dir,
    name: manifest.name,
    owner: manifest.openceo?.owner,
    declaredDependencies: [
      ...Object.keys(manifest.dependencies ?? {}),
      ...Object.keys(manifest.devDependencies ?? {}),
    ],
  });
}

errors.push(...validateWorkspacePackages(packages, config));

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
for (const workspacePackage of packages) {
  for (const relativePath of collectSourceFiles(workspacePackage.dir)) {
    const source = fs.readFileSync(
      path.join(repositoryRoot, relativePath),
      "utf8",
    );
    // preProcessFile is the compiler's own specifier scanner, so static
    // imports, re-exports, `require`, and dynamic `import()` are all reported
    // without maintaining a parser here.
    const preprocessed = ts.preProcessFile(source, true, true);
    files.push({
      path: relativePath,
      packageDir: workspacePackage.dir,
      specifiers: preprocessed.importedFiles.map(
        (reference) => reference.fileName,
      ),
    });
  }
}

errors.push(...checkImports(files, packages, config));

if (errors.length > 0) {
  console.error(`Architecture boundary checks failed (${errors.length}):`);
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log(
  `Architecture boundary checks passed: ${packages.length} package(s), ` +
    `${files.length} source file(s), ${Object.keys(config.layers).length} layer(s), ` +
    `${config.absolute_rules.length} absolute rule(s).`,
);
