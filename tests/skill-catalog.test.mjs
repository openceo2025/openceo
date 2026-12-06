import assert from "node:assert/strict";
import fs from "node:fs";
import { Buffer } from "node:buffer";
import path from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import test from "node:test";
import {
  assignSkill,
  employeeBrief,
  importSkills,
  initialize,
  listSkills,
  reviewSkill,
  snapshotSkill,
  validateSkill,
} from "../scripts/lib/skill-catalog.mjs";

const now = "2026-11-06T00:00:00.000Z";
const seed = { schemaVersion: "openceo.skill-sources.v1", sources: [] };
const cli = fileURLToPath(
  new URL("../scripts/skill-catalog.mjs", import.meta.url),
);

function fixture(t, { initialized = true } = {}) {
  const workspace = fs.mkdtempSync(
    path.join(tmpdir(), "openceo-skills-日本語-"),
  );
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true }));
  fs.mkdirSync(path.join(workspace, "incoming", "example-image"), {
    recursive: true,
  });
  fs.writeFileSync(
    path.join(workspace, "incoming", "example-image", "SKILL.md"),
    "---\nname: example-image\ndescription: Example fixture for image tasks.\n---\nThis is test data.\n",
  );
  fs.writeFileSync(
    path.join(workspace, "incoming", "example-image", "must-not-run.mjs"),
    'throw new Error("executed untrusted code");\n',
  );
  const candidate = {
    id: "example",
    name: "example-image",
    title: "Example image",
    description: "Reference for image work.",
    genres: ["image", "manga"],
    sourceUrl: "https://example.org/skills",
    license: "MIT",
    revision: "a".repeat(40),
    directory: "incoming/example-image",
  };
  const input = {
    schemaVersion: "openceo.skill-import.v1",
    collectedAt: now,
    skills: [candidate],
  };
  const saveInput = () =>
    fs.writeFileSync(path.join(workspace, "input.json"), JSON.stringify(input));
  saveInput();
  fs.writeFileSync(
    path.join(workspace, "roster.json"),
    JSON.stringify({
      schemaVersion: "openceo.skill-roster.v1",
      employees: [{ id: "aoi", name: "アオイ" }],
    }),
  );
  if (initialized) initialize({ workspace, seed, now });
  return { workspace, input, candidate, saveInput };
}

function imported(f) {
  return importSkills({ workspace: f.workspace, input: "input.json", now })[0];
}

function reviewed(f) {
  const entry = imported(f);
  reviewSkill({
    workspace: f.workspace,
    ...entry,
    reviewer: "Reviewer",
    note: "Fixture license and files reviewed; contains no executable invocation.",
    now,
  });
  return entry;
}

test("offline CLI round-trip: initialize, list, quarantine, review, assign and relevant brief", (t) => {
  const f = fixture(t, { initialized: false });
  const run = (...args) => {
    const result = spawnSync(
      process.execPath,
      [cli, ...args, "--workspace", f.workspace],
      { encoding: "utf8", shell: false },
    );
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  assert.equal(JSON.parse(run("init")).entries.length, 0);
  assert.ok(JSON.parse(run("list", "--genre", "image")).sources.length > 0);
  const [entry] = JSON.parse(run("import", "--input", "input.json"));
  assert.equal(entry.status, "quarantined");
  assert.equal(
    JSON.parse(run("list", "--status", "reviewed")).entries.length,
    0,
  );
  run(
    "review",
    "--id",
    "example",
    "--digest",
    entry.digest,
    "--reviewer",
    "Reviewer",
    "--note",
    "Fixture file and license checked.",
  );
  run(
    "assign",
    "--roster",
    "roster.json",
    "--employee",
    "aoi",
    "--id",
    "example",
    "--digest",
    entry.digest,
  );
  const brief = run(
    "brief",
    "--roster",
    "roster.json",
    "--employee",
    "aoi",
    "--genre",
    "image",
  );
  assert.match(brief, /アオイ/);
  assert.match(brief, new RegExp(entry.digest));
  assert.match(brief, /grants no tools, permissions/);
  assert.doesNotMatch(
    run(
      "brief",
      "--roster",
      "roster.json",
      "--employee",
      "aoi",
      "--genre",
      "video",
    ),
    /Reference for image work/,
  );
  const stored = JSON.parse(
    fs.readFileSync(
      path.join(f.workspace, ".openceo-skills", "assignments", "aoi.json"),
      "utf8",
    ),
  );
  assert.equal(stored.skills.length, 1);
  assert.equal(fs.existsSync(path.join(f.workspace, "AGENTS.md")), false);
  assert.equal(fs.existsSync(path.join(f.workspace, "CLAUDE.md")), false);
  assert.equal(fs.existsSync(path.join(f.workspace, ".agents")), false);
});

test("quarantine, unknown employee, missing license, stale digest and traversal cannot assign", (t) => {
  const f = fixture(t);
  const entry = imported(f);
  const args = {
    workspace: f.workspace,
    roster: "roster.json",
    employeeId: "aoi",
    ...entry,
    now,
  };
  assert.throws(() => assignSkill(args), /quarantined/);
  assert.throws(
    () => assignSkill({ ...args, employeeId: "unknown" }),
    /Unknown employee/,
  );
  assert.throws(
    () => assignSkill({ ...args, employeeId: "../aoi" }),
    /identifier/,
  );
  assert.throws(
    () => assignSkill({ ...args, roster: "../roster.json" }),
    /traversal/,
  );
  assert.throws(
    () =>
      reviewSkill({
        workspace: f.workspace,
        ...entry,
        digest: "b".repeat(64),
        reviewer: "Me",
        note: "Checked",
        now,
      }),
    /stale digest/,
  );
  f.candidate.license = "unknown";
  f.saveInput();
  const unknown = imported(f);
  assert.throws(
    () =>
      reviewSkill({
        workspace: f.workspace,
        ...unknown,
        reviewer: "Me",
        note: "Checked",
        now,
      }),
    /known, checked license/,
  );
  assert.equal(
    fs.existsSync(path.join(f.workspace, ".openceo-skills", "assignments")),
    false,
  );
});

test("every payload file is pinned; changed script prevents review, assign and brief", (t) => {
  const f = fixture(t);
  const entry = reviewed(f);
  const args = {
    workspace: f.workspace,
    roster: "roster.json",
    employeeId: "aoi",
    ...entry,
    now,
  };
  assignSkill(args);
  const record = listSkills({ workspace: f.workspace }).entries[0];
  fs.appendFileSync(
    path.join(f.workspace, record.directory, "must-not-run.mjs"),
    "// changed\n",
  );
  assert.throws(() => assignSkill(args), /digest mismatch/);
  assert.throws(() => employeeBrief(args), /digest mismatch/);
  assert.throws(
    () => reviewSkill({ ...args, reviewer: "Me", note: "Checked" }),
    /digest mismatch/,
  );
});

test("refresh invalidates review and existing assignments, keeps previous revision evidence", (t) => {
  const f = fixture(t);
  const entry = reviewed(f);
  assignSkill({
    workspace: f.workspace,
    roster: "roster.json",
    employeeId: "aoi",
    ...entry,
    now,
  });
  fs.appendFileSync(
    path.join(f.workspace, "incoming", "example-image", "SKILL.md"),
    "Changed instructions.\n",
  );
  f.candidate.revision = "b".repeat(40);
  f.saveInput();
  const next = imported(f);
  assert.notEqual(next.digest, entry.digest);
  const stored = listSkills({ workspace: f.workspace }).entries[0];
  assert.equal(stored.status, "quarantined");
  assert.equal(stored.history[0].digest, entry.digest);
  assert.throws(
    () =>
      employeeBrief({
        workspace: f.workspace,
        roster: "roster.json",
        employeeId: "aoi",
      }),
    /stale digest/,
  );
});

test("import validates all entries before publishing metadata and rejects mutable revisions", (t) => {
  const f = fixture(t);
  for (const patch of [
    { revision: "main" },
    { genres: ["other"] },
    { directory: "../example-image" },
    { sourceUrl: "https://user:password@example.org/skills" },
    { status: "reviewed" },
    { revision: `sha256:${"b".repeat(64)}` },
  ]) {
    f.input.skills = [{ ...f.candidate, ...patch }];
    f.saveInput();
    assert.throws(() => imported(f));
    assert.equal(listSkills({ workspace: f.workspace }).entries.length, 0);
  }
  f.input.skills = [f.candidate, { ...f.candidate }];
  f.saveInput();
  assert.throws(() => imported(f), /Duplicate import id/);
});

test("links and dangling links cannot escape the workspace during import or assignment", (t) => {
  const f = fixture(t);
  const outside = fs.mkdtempSync(
    path.join(tmpdir(), "openceo-skills-outside-"),
  );
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  fs.symlinkSync(
    outside,
    path.join(f.workspace, "incoming", "example-image", "escape"),
    "junction",
  );
  assert.throws(() => imported(f), /Links/);
  fs.unlinkSync(path.join(f.workspace, "incoming", "example-image", "escape"));
  const entry = reviewed(f);
  fs.symlinkSync(
    path.join(outside, "missing"),
    path.join(f.workspace, ".openceo-skills", "assignments"),
    "junction",
  );
  assert.throws(
    () =>
      assignSkill({
        workspace: f.workspace,
        roster: "roster.json",
        employeeId: "aoi",
        ...entry,
        now,
      }),
    /Links/,
  );
  assert.deepEqual(fs.readdirSync(outside), []);
});

test("SKILL metadata validation is bounded and fails closed for unsupported YAML", () => {
  const valid = (header) => `---\n${header}\n---\nInstructions\n`;
  assert.equal(
    validateSkill(
      valid('name: example\ndescription: "A description"'),
      "example",
    ).name,
    "example",
  );
  for (const markdown of [
    valid("name: example\nname: example\ndescription: text"),
    valid("name: wrong\ndescription: text"),
    valid("name: example\ndescription: >\n  Multiline"),
    valid("name: example\ndescription: !tag value"),
    valid("name: example\ndescription: 'unclosed"),
    valid("name: example\ndescription: # comment"),
    valid("name: example\ndescription: "),
    "No frontmatter",
  ])
    assert.throws(() => validateSkill(markdown, "example"));
});

test("size limits, workspace requirement and unknown CLI options fail closed", (t) => {
  const f = fixture(t);
  assert.throws(() => listSkills({ workspace: "." }), /absolute workspace/);
  const before = fs.readFileSync(
    path.join(f.workspace, ".openceo-skills", "catalog.json"),
    "utf8",
  );
  const result = spawnSync(
    process.execPath,
    [cli, "init", "--workspace", f.workspace, "--execute", "yes"],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 1);
  assert.equal(
    fs.readFileSync(
      path.join(f.workspace, ".openceo-skills", "catalog.json"),
      "utf8",
    ),
    before,
  );
  fs.writeFileSync(
    path.join(f.workspace, "incoming", "example-image", "large.bin"),
    Buffer.alloc(2_000_001),
  );
  assert.throws(
    () => snapshotSkill(f.workspace, "incoming/example-image", "example-image"),
    /size limit/,
  );
});

test("review binds metadata too; malformed assignment manifests cannot be reused", (t) => {
  const f = fixture(t);
  const entry = reviewed(f);
  const args = {
    workspace: f.workspace,
    roster: "roster.json",
    employeeId: "aoi",
    ...entry,
    now,
  };
  assignSkill(args);
  const assignmentPath = path.join(
    f.workspace,
    ".openceo-skills",
    "assignments",
    "aoi.json",
  );
  const manifest = JSON.parse(fs.readFileSync(assignmentPath, "utf8"));
  manifest.skills.push(manifest.skills[0]);
  fs.writeFileSync(assignmentPath, JSON.stringify(manifest));
  assert.throws(() => employeeBrief(args), /Duplicate assignment/);
  assert.throws(() => assignSkill(args), /Duplicate assignment/);
  const catalogPath = path.join(f.workspace, ".openceo-skills", "catalog.json");
  const value = JSON.parse(fs.readFileSync(catalogPath, "utf8"));
  value.entries[0].description = "Changed after review";
  fs.writeFileSync(catalogPath, JSON.stringify(value));
  assert.throws(() => listSkills({ workspace: f.workspace }), /Invalid review/);
});

test("CLI parsing failures do not echo supplied private metadata", (t) => {
  const f = fixture(t);
  fs.writeFileSync(
    path.join(f.workspace, "invalid.json"),
    '{"PRIVATE_FIXTURE_TEXT" : broken',
  );
  const result = spawnSync(
    process.execPath,
    [cli, "import", "--workspace", f.workspace, "--input", "invalid.json"],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Invalid JSON metadata/);
  assert.doesNotMatch(result.stderr, /PRIVATE_FIXTURE_TEXT/);
});
