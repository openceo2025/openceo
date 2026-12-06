import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readJson, validateBacklog } from "./lib/backlog.mjs";
import {
  validateCommandEnvelope,
  validateRuntimeEvent,
} from "./lib/contracts.mjs";

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const errors = [];
const stats = {
  tasks: 0,
  invariants: 0,
  markdownLinks: 0,
  contractExamples: 0,
  textFiles: 0,
};

const requiredFiles = [
  ".editorconfig",
  ".env.example",
  ".gitattributes",
  ".gitignore",
  ".node-version",
  ".npmrc",
  "AGENTS.md",
  "CONTRIBUTING.md",
  "README.md",
  "SECURITY.md",
  "TASKS.md",
  "config/architecture-boundaries.json",
  "config/eslint.config.mjs",
  "config/prettierignore",
  "contracts/commands/v1/command-envelope.schema.json",
  "contracts/commands/v1/examples/start-work-item.json",
  "contracts/events/v1/runtime-event.schema.json",
  "contracts/events/v1/examples/file-written.json",
  "docs/architecture/invariants.md",
  "docs/architecture/overview.md",
  "docs/contracts/runtime-events.md",
  "docs/decisions/README.md",
  "docs/development/setup.md",
  "docs/development/workflow.md",
  "docs/domain/model.md",
  "docs/glossary.md",
  "docs/product-scope.md",
  "docs/security/baseline.md",
  "package.json",
  "pnpm-workspace.yaml",
  "tasks/README.md",
  "tasks/backlog.json",
  "tasks/backlog.schema.json",
  "tsconfig.base.json",
  "turbo.json",
];

for (const relativePath of requiredFiles) {
  if (!fs.existsSync(path.join(repositoryRoot, relativePath))) {
    errors.push(`Missing required file: ${relativePath}`);
  }
}

function loadJson(relativePath) {
  try {
    return readJson(path.join(repositoryRoot, relativePath));
  } catch (error) {
    errors.push(`Invalid JSON ${relativePath}: ${error.message}`);
    return null;
  }
}

const backlog = loadJson("tasks/backlog.json");
const backlogSchema = loadJson("tasks/backlog.schema.json");
const eventSchema = loadJson("contracts/events/v1/runtime-event.schema.json");
const eventExample = loadJson("contracts/events/v1/examples/file-written.json");
const commandSchema = loadJson(
  "contracts/commands/v1/command-envelope.schema.json",
);
const commandExample = loadJson(
  "contracts/commands/v1/examples/start-work-item.json",
);
const architectureBoundaries = loadJson("config/architecture-boundaries.json");

if (backlog) {
  const backlogErrors = validateBacklog(backlog);
  errors.push(...backlogErrors.map((error) => `Backlog: ${error}`));
  stats.tasks = backlog.tasks?.length ?? 0;

  const invariantsPath = path.join(
    repositoryRoot,
    "docs",
    "architecture",
    "invariants.md",
  );
  if (fs.existsSync(invariantsPath)) {
    const invariantsText = fs.readFileSync(invariantsPath, "utf8");
    const declared = [...new Set(invariantsText.match(/INV-[0-9]{3}/g) ?? [])];
    stats.invariants = declared.length;
    for (const task of backlog.tasks ?? []) {
      for (const invariantId of task.invariants ?? []) {
        if (!declared.includes(invariantId)) {
          errors.push(
            `${task.id} references undeclared invariant ${invariantId}.`,
          );
        }
      }
      for (const docPath of task.docs_to_read ?? []) {
        if (!fs.existsSync(path.join(repositoryRoot, docPath))) {
          errors.push(`${task.id} docs_to_read is missing: ${docPath}`);
        }
      }
    }
  }
}

if (backlogSchema) {
  if (
    backlogSchema.$schema !== "https://json-schema.org/draft/2020-12/schema" ||
    backlogSchema.additionalProperties !== false
  ) {
    errors.push(
      "Task schema must use JSON Schema 2020-12 and reject additional root properties.",
    );
  }
}

if (eventSchema) {
  if (
    eventSchema.properties?.schemaVersion?.const !== 1 ||
    eventSchema.additionalProperties !== false
  ) {
    errors.push(
      "Runtime event schema must pin v1 and reject additional properties.",
    );
  }
}
if (eventExample) {
  const contractErrors = validateRuntimeEvent(eventExample);
  errors.push(
    ...contractErrors.map((error) => `Runtime event example: ${error}`),
  );
  stats.contractExamples += 1;
}

if (commandSchema) {
  if (
    commandSchema.properties?.schemaVersion?.const !== 1 ||
    commandSchema.additionalProperties !== false
  ) {
    errors.push("Command schema must pin v1 and reject additional properties.");
  }
}
if (commandExample) {
  const contractErrors = validateCommandEnvelope(commandExample);
  errors.push(...contractErrors.map((error) => `Command example: ${error}`));
  stats.contractExamples += 1;
}

if (architectureBoundaries && architectureBoundaries.schema_version !== 2) {
  errors.push("Architecture boundary config must use schema_version 2.");
}

const gitProbe = spawnSync("git", ["rev-parse", "--is-inside-work-tree"], {
  cwd: repositoryRoot,
  encoding: "utf8",
  shell: false,
});
if (gitProbe.status !== 0 || gitProbe.stdout.trim() !== "true") {
  errors.push("Repository is not initialized as a Git worktree.");
}

const listedFiles = spawnSync(
  "git",
  ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
  {
    cwd: repositoryRoot,
    encoding: "utf8",
    shell: false,
  },
);
if (listedFiles.status !== 0) {
  errors.push(`Unable to list repository files: ${listedFiles.stderr.trim()}`);
}

const textExtensions = new Set([
  "",
  ".css",
  ".html",
  ".js",
  ".json",
  ".jsonl",
  ".jsx",
  ".md",
  ".mjs",
  ".ps1",
  ".ts",
  ".tsx",
  ".txt",
  ".yaml",
  ".yml",
]);
const markdownFiles = [];
const files = listedFiles.stdout
  .split("\0")
  .filter(Boolean)
  .map((value) => value.replaceAll("\\", "/"));

for (const relativePath of files) {
  const extension = path.extname(relativePath).toLowerCase();
  if (!textExtensions.has(extension)) {
    continue;
  }
  const absolutePath = path.join(repositoryRoot, relativePath);
  let content;
  try {
    content = fs.readFileSync(absolutePath, "utf8");
  } catch (error) {
    errors.push(`Unable to read ${relativePath}: ${error.message}`);
    continue;
  }
  stats.textFiles += 1;
  if (content.startsWith("\uFEFF")) {
    errors.push(`${relativePath} has a UTF-8 BOM.`);
  }
  if (content.includes("\0")) {
    errors.push(`${relativePath} contains a NUL byte.`);
  }
  if (!content.endsWith("\n")) {
    errors.push(`${relativePath} must end with a newline.`);
  }
  const lines = content.split(/\r?\n/);
  lines.forEach((line, index) => {
    if (/[ \t]+$/.test(line)) {
      errors.push(`${relativePath}:${index + 1} has trailing whitespace.`);
    }
  });
  if (extension === ".md") {
    markdownFiles.push({ relativePath, content });
  }
}

for (const { relativePath, content } of markdownFiles) {
  const linkPattern = /\[[^\]]*\]\(([^)]+)\)/g;
  for (const match of content.matchAll(linkPattern)) {
    let target = match[1].trim();
    if (target.startsWith("#") || /^(https?:|mailto:)/i.test(target)) {
      continue;
    }
    if (target.startsWith("<") && target.endsWith(">")) {
      target = target.slice(1, -1);
    }
    target = target.split("#", 1)[0];
    if (!target) {
      continue;
    }
    stats.markdownLinks += 1;
    const decodedTarget = decodeURIComponent(target);
    const resolved = path.resolve(
      path.dirname(path.join(repositoryRoot, relativePath)),
      decodedTarget,
    );
    const relativeResolved = path.relative(repositoryRoot, resolved);
    if (
      relativeResolved.startsWith("..") ||
      path.isAbsolute(relativeResolved)
    ) {
      errors.push(`${relativePath} links outside the repository: ${target}`);
    } else if (!fs.existsSync(resolved)) {
      errors.push(`${relativePath} has a broken local link: ${target}`);
    }
  }
}

const environmentExamplePath = path.join(repositoryRoot, ".env.example");
if (fs.existsSync(environmentExamplePath)) {
  const lines = fs.readFileSync(environmentExamplePath, "utf8").split(/\r?\n/);
  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      return;
    }
    const separator = trimmed.indexOf("=");
    if (separator < 1) {
      errors.push(`.env.example:${index + 1} is not NAME= form.`);
      return;
    }
    if (trimmed.slice(separator + 1).trim() !== "") {
      errors.push(`.env.example:${index + 1} must not contain a value.`);
    }
  });
}

const secretPatterns = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /\bsk-[A-Za-z0-9_-]{20,}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
];
for (const relativePath of files) {
  const extension = path.extname(relativePath).toLowerCase();
  if (!textExtensions.has(extension)) {
    continue;
  }
  const content = fs.readFileSync(
    path.join(repositoryRoot, relativePath),
    "utf8",
  );
  if (secretPatterns.some((pattern) => pattern.test(content))) {
    errors.push(`${relativePath} contains a token/private-key-like value.`);
  }
}

if (errors.length > 0) {
  console.error(`Repository checks failed (${errors.length}):`);
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log(
  `Repository checks passed: ${stats.tasks} tasks, ${stats.invariants} invariants, ` +
    `${stats.contractExamples} contract examples, ${stats.markdownLinks} local links, ` +
    `${stats.textFiles} text files.`,
);
