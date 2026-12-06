import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";

export const GENRES = ["manga", "image", "video", "website"];
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DIGEST = /^[a-f0-9]{64}$/;
const STORE = ".openceo-skills";
const SCHEMA = "openceo.skill-catalog.v1";
const fail = (message) => {
  throw new Error(message);
};

function text(value, label, maximum = 1024) {
  if (
    typeof value !== "string" ||
    value.trim() !== value ||
    value.length === 0 ||
    value.length > maximum ||
    [...value].some(
      (character) =>
        character.codePointAt(0) < 32 || character.codePointAt(0) === 127,
    )
  ) {
    fail(`Invalid ${label}`);
  }
  return value;
}

function identifier(value) {
  text(value, "identifier", 64);
  if (!ID.test(value)) fail("Invalid identifier");
  return value;
}

function object(value, fields, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    fail(`Invalid ${label}`);
  }
  if (Object.keys(value).some((key) => !fields.includes(key))) {
    fail(`Unknown field in ${label}`);
  }
}

function utc(value) {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString() !== value
  ) {
    fail("Expected UTC ISO timestamp");
  }
  return value;
}

function sourceUrl(value) {
  text(value, "source URL", 2048);
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.hash) {
    fail("Source URL must be HTTPS without credentials or fragment");
  }
  return value;
}

// Every read and write remains below an explicitly chosen, existing workspace.
// In particular, a junction/symlink cannot redirect an object or assignment.
export function workspaceRoot(workspace) {
  if (typeof workspace !== "string" || !path.isAbsolute(workspace)) {
    fail("An absolute workspace is required");
  }
  const root = path.resolve(workspace);
  if (!fs.statSync(root).isDirectory() || fs.lstatSync(root).isSymbolicLink()) {
    fail("Workspace must be an existing real directory");
  }
  if (fs.realpathSync(root).toLowerCase() !== root.toLowerCase()) {
    fail("Workspace must not pass through a link");
  }
  return root;
}

function contained(root, relative) {
  if (
    typeof relative !== "string" ||
    relative.length === 0 ||
    path.isAbsolute(relative) ||
    relative.includes("\\") ||
    relative.includes(":") ||
    relative.split("/").some((part) => ["", ".", ".."].includes(part))
  ) {
    fail("Expected a relative path without traversal");
  }
  const segments = relative.split("/");
  let current = root;
  for (const segment of segments) {
    if (
      /[. ]$/u.test(segment) ||
      /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/iu.test(segment)
    ) {
      fail("Unsafe Windows path");
    }
    current = path.join(current, segment);
    try {
      if (fs.lstatSync(current).isSymbolicLink())
        fail("Links are not permitted");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  return current;
}

function readJson(root, relative) {
  const target = contained(root, relative);
  if (fs.statSync(target).size > 2_000_000) fail("Metadata is too large");
  return JSON.parse(fs.readFileSync(target, "utf8"));
}

function writeJson(root, relative, value) {
  const target = contained(root, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, {
      flag: "wx",
    });
    fs.renameSync(temporary, target);
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
}

function locked(root, callback) {
  const lock = contained(root, `${STORE}/catalog.lock`);
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  const descriptor = fs.openSync(lock, "wx");
  try {
    return callback();
  } finally {
    fs.closeSync(descriptor);
    fs.unlinkSync(lock);
  }
}

function genres(values) {
  if (
    !Array.isArray(values) ||
    values.length === 0 ||
    values.some((value) => !GENRES.includes(value)) ||
    new Set(values).size !== values.length
  ) {
    fail("Invalid genres");
  }
  return [...values].sort();
}

function metadata(value) {
  object(
    value,
    [
      "id",
      "name",
      "title",
      "description",
      "genres",
      "sourceUrl",
      "license",
      "revision",
      "directory",
    ],
    "skill metadata",
  );
  const result = {
    id: identifier(value.id),
    name: identifier(value.name),
    title: text(value.title, "title", 160),
    description: text(value.description, "description"),
    genres: genres(value.genres),
    sourceUrl: sourceUrl(value.sourceUrl),
    license: text(value.license, "license", 160),
    revision: text(value.revision, "revision", 80),
  };
  if (
    !/^([a-f0-9]{40}|[a-f0-9]{64}|sha256:[a-f0-9]{64})$/u.test(result.revision)
  ) {
    fail("Revision must be an immutable commit or sha256 digest");
  }
  return result;
}

function scalar(value) {
  if (value.startsWith('"')) return JSON.parse(value);
  if (value.startsWith("'")) {
    if (!/^'(?:[^']|'')*'$/u.test(value))
      fail("Invalid quoted SKILL.md scalar");
    return value.slice(1, -1).replaceAll("''", "'");
  }
  if (
    /^[>|[{&*!#]/u.test(value) ||
    value.startsWith("- ") ||
    value.includes(" #") ||
    value.includes(": ")
  ) {
    fail("Use plain or quoted name/description scalars in SKILL.md");
  }
  return value;
}

// Deliberately a documented subset of YAML, rather than silently misreading it.
// No YAML tags, aliases, object construction or executable helpers are used.
export function validateSkill(markdown, name) {
  const normalized = markdown.replaceAll("\r\n", "\n");
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]+)$/u.exec(normalized);
  if (!match || !match[2].trim())
    fail("SKILL.md needs frontmatter and instructions");
  const fields = {};
  for (const line of match[1].split("\n")) {
    const field = /^(name|description):[ ]*(.*)$/u.exec(line);
    if (!field) continue;
    if (Object.hasOwn(fields, field[1])) fail("Duplicate SKILL.md metadata");
    fields[field[1]] = scalar(field[2]);
  }
  if (identifier(fields.name) !== name)
    fail("SKILL.md name must match its directory");
  text(fields.description, "SKILL.md description");
  return fields;
}

export function snapshotSkill(root, directory, name) {
  const base = contained(root, directory);
  if (!fs.statSync(base).isDirectory()) fail("Skill must be a directory");
  const files = [];
  let total = 0;
  let directories = 0;
  function walk(relative) {
    directories += 1;
    if (directories > 256 || relative.split("/").length > 24)
      fail("Too many skill directories");
    const folder = contained(root, relative);
    for (const item of fs
      .readdirSync(folder, { withFileTypes: true })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const child = `${relative}/${item.name}`;
      const target = contained(root, child);
      if (item.isDirectory()) walk(child);
      else if (item.isFile()) {
        const size = fs.statSync(target).size;
        total += size;
        if (size > 2_000_000 || total > 8_000_000 || files.length >= 256) {
          fail("Skill exceeds file or size limit");
        }
        files.push({
          path: child.slice(directory.length + 1),
          bytes: fs.readFileSync(target),
        });
      } else fail("Only ordinary skill files and directories are permitted");
    }
  }
  walk(directory);
  const skill = files.find((file) => file.path === "SKILL.md");
  if (!skill) fail("Missing SKILL.md");
  validateSkill(skill.bytes.toString("utf8"), name);
  const hash = createHash("sha256");
  for (const file of files) {
    hash.update(`${file.path.length}:${file.path}:${file.bytes.length}:`);
    hash.update(file.bytes);
  }
  return { digest: hash.digest("hex"), files };
}

function catalog(root) {
  const value = readJson(root, `${STORE}/catalog.json`);
  if (value.schemaVersion !== SCHEMA || !Array.isArray(value.entries))
    fail("Invalid catalogue");
  const ids = new Set();
  for (const entry of value.entries) {
    if (ids.has(entry.id)) fail("Duplicate skill id");
    ids.add(entry.id);
    metadata(
      Object.fromEntries(
        [
          "id",
          "name",
          "title",
          "description",
          "genres",
          "sourceUrl",
          "license",
          "revision",
        ].map((key) => [key, entry[key]]),
      ),
    );
    if (
      !DIGEST.test(entry.digest) ||
      !["quarantined", "reviewed"].includes(entry.status)
    )
      fail("Invalid stored skill");
    if (entry.directory !== `${STORE}/objects/${entry.digest}/${entry.name}`)
      fail("Invalid object location");
    utc(entry.importedAt);
    if (entry.status === "reviewed") {
      if (
        entry.review?.digest !== entry.digest ||
        entry.license.toLowerCase() === "unknown" ||
        entry.review.fingerprint !== reviewFingerprint(entry)
      )
        fail("Invalid review");
      text(entry.review.reviewer, "reviewer", 120);
      text(entry.review.note, "review note");
      utc(entry.review.at);
    }
  }
  return value;
}

function reviewFingerprint(entry) {
  const fields = [
    "id",
    "name",
    "title",
    "description",
    "genres",
    "sourceUrl",
    "license",
    "revision",
    "digest",
  ];
  return createHash("sha256")
    .update(JSON.stringify(fields.map((field) => [field, entry[field]])))
    .digest("hex");
}

export function initialize({ workspace, seed, now }) {
  const root = workspaceRoot(workspace);
  utc(now);
  object(seed, ["schemaVersion", "sources"], "seed");
  if (
    seed.schemaVersion !== "openceo.skill-sources.v1" ||
    !Array.isArray(seed.sources)
  )
    fail("Invalid source seed");
  const sources = seed.sources.map((source) => ({
    id: identifier(source.id),
    title: text(source.title, "source title", 160),
    url: sourceUrl(source.url),
    genres: genres(source.genres),
    license: text(source.license, "source license", 160),
    verifiedAt: utc(source.verifiedAt),
  }));
  return locked(root, () => {
    if (fs.existsSync(contained(root, `${STORE}/catalog.json`)))
      fail("Catalogue already initialized");
    const result = {
      schemaVersion: SCHEMA,
      sources,
      entries: [],
      refreshedAt: null,
      initializedAt: now,
    };
    writeJson(root, `${STORE}/catalog.json`, result);
    return result;
  });
}

export function listSkills({ workspace, genre, status }) {
  const value = catalog(workspaceRoot(workspace));
  if (genre !== undefined && !GENRES.includes(genre)) fail("Unknown genre");
  if (status !== undefined && !["quarantined", "reviewed"].includes(status))
    fail("Unknown review status");
  return {
    sources: value.sources.filter(
      (source) => !genre || source.genres.includes(genre),
    ),
    entries: value.entries.filter(
      (entry) =>
        (!genre || entry.genres.includes(genre)) &&
        (!status || entry.status === status),
    ),
    refreshedAt: value.refreshedAt,
  };
}

export function importSkills({ workspace, input, now }) {
  const root = workspaceRoot(workspace);
  utc(now);
  return locked(root, () => {
    const value = catalog(root);
    const supplied = readJson(root, input);
    object(supplied, ["schemaVersion", "collectedAt", "skills"], "import");
    if (
      supplied.schemaVersion !== "openceo.skill-import.v1" ||
      !Array.isArray(supplied.skills) ||
      supplied.skills.length === 0 ||
      supplied.skills.length > 100
    )
      fail("Invalid import");
    utc(supplied.collectedAt);
    if (Date.parse(supplied.collectedAt) > Date.parse(now))
      fail("Collection timestamp is in the future");
    const seen = new Set();
    const imported = supplied.skills.map((candidate) => {
      const entry = metadata(candidate);
      if (seen.has(entry.id)) fail("Duplicate import id");
      seen.add(entry.id);
      if (path.posix.basename(candidate.directory) !== entry.name)
        fail("Skill directory must match name");
      const snapshot = snapshotSkill(root, candidate.directory, entry.name);
      if (
        entry.revision.startsWith("sha256:") &&
        entry.revision.slice(7) !== snapshot.digest
      )
        fail("Revision digest mismatch");
      return { ...entry, ...snapshot };
    });
    for (const importedEntry of imported) {
      const { files, ...entry } = importedEntry;
      const directory = `${STORE}/objects/${entry.digest}/${entry.name}`;
      if (fs.existsSync(contained(root, directory))) {
        if (snapshotSkill(root, directory, entry.name).digest !== entry.digest)
          fail("Existing object digest mismatch");
      } else {
        for (const file of files) {
          const target = contained(root, `${directory}/${file.path}`);
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fs.writeFileSync(target, file.bytes, { flag: "wx" });
        }
      }
      const previous = value.entries.find((item) => item.id === entry.id);
      value.entries = value.entries.filter((item) => item.id !== entry.id);
      value.entries.push({
        ...entry,
        directory,
        status: "quarantined",
        importedAt: now,
        collectedAt: supplied.collectedAt,
        review: null,
        history: [
          ...(previous?.history ?? []),
          ...(previous
            ? [
                {
                  digest: previous.digest,
                  revision: previous.revision,
                  status: previous.status,
                  importedAt: previous.importedAt,
                },
              ]
            : []),
        ],
      });
    }
    value.entries.sort((a, b) => a.id.localeCompare(b.id, "en"));
    value.refreshedAt = now;
    writeJson(root, `${STORE}/catalog.json`, value);
    return imported.map(({ id, digest }) => ({
      id,
      digest,
      status: "quarantined",
    }));
  });
}

function verifiedEntry(root, value, id, digest) {
  identifier(id);
  if (!DIGEST.test(digest)) fail("An exact sha256 digest is required");
  const entry = value.entries.find((item) => item.id === id);
  if (!entry || entry.digest !== digest) fail("Unknown skill or stale digest");
  if (snapshotSkill(root, entry.directory, entry.name).digest !== entry.digest)
    fail("Skill content digest mismatch");
  return entry;
}

export function reviewSkill({ workspace, id, digest, reviewer, note, now }) {
  const root = workspaceRoot(workspace);
  text(reviewer, "reviewer", 120);
  text(note, "review note");
  utc(now);
  return locked(root, () => {
    const value = catalog(root);
    const entry = verifiedEntry(root, value, id, digest);
    if (entry.license.toLowerCase() === "unknown")
      fail("Review requires a known, checked license");
    entry.status = "reviewed";
    entry.review = {
      digest,
      fingerprint: reviewFingerprint(entry),
      reviewer,
      note,
      at: now,
    };
    writeJson(root, `${STORE}/catalog.json`, value);
    return entry;
  });
}

function employeeIn(root, rosterPath, employeeId) {
  identifier(employeeId);
  const roster = readJson(root, rosterPath);
  object(roster, ["schemaVersion", "employees"], "roster");
  if (
    roster.schemaVersion !== "openceo.skill-roster.v1" ||
    !Array.isArray(roster.employees)
  )
    fail("Invalid employee roster");
  const seen = new Set();
  for (const employee of roster.employees) {
    object(employee, ["id", "name"], "employee");
    identifier(employee.id);
    text(employee.name, "employee name", 120);
    if (seen.has(employee.id)) fail("Duplicate employee id");
    seen.add(employee.id);
  }
  const employee = roster.employees.find((item) => item.id === employeeId);
  if (!employee) fail("Unknown employee");
  return employee;
}

export function assignSkill({
  workspace,
  roster,
  employeeId,
  id,
  digest,
  now,
}) {
  const root = workspaceRoot(workspace);
  utc(now);
  return locked(root, () => {
    const employee = employeeIn(root, roster, employeeId);
    const value = catalog(root);
    const entry = verifiedEntry(root, value, id, digest);
    if (entry.status !== "reviewed")
      fail("Skill is quarantined; review it before assignment");
    const relative = `${STORE}/assignments/${employeeId}.json`;
    const previous = fs.existsSync(contained(root, relative))
      ? assignment(root, relative, employeeId)
      : { schemaVersion: "openceo.skill-assignment.v1", employee, skills: [] };
    previous.skills = previous.skills.filter((skill) => skill.id !== id);
    previous.skills.push({
      id,
      digest,
      revision: entry.revision,
      assignedAt: now,
    });
    previous.skills.sort((a, b) => a.id.localeCompare(b.id, "en"));
    previous.employee = employee;
    writeJson(root, relative, previous);
    return previous;
  });
}

function assignment(root, relative, employeeId) {
  const value = readJson(root, relative);
  if (
    value.schemaVersion !== "openceo.skill-assignment.v1" ||
    value.employee?.id !== employeeId ||
    !Array.isArray(value.skills)
  )
    fail("Invalid assignment manifest");
  const seen = new Set();
  for (const skill of value.skills) {
    identifier(skill.id);
    if (seen.has(skill.id)) fail("Duplicate assignment");
    seen.add(skill.id);
    if (!DIGEST.test(skill.digest)) fail("Invalid assigned digest");
    utc(skill.assignedAt);
  }
  return value;
}

export function employeeBrief({ workspace, roster, employeeId, genre }) {
  const root = workspaceRoot(workspace);
  const employee = employeeIn(root, roster, employeeId);
  if (genre !== undefined && !GENRES.includes(genre)) fail("Unknown genre");
  const value = catalog(root);
  const relative = `${STORE}/assignments/${employeeId}.json`;
  const assigned = fs.existsSync(contained(root, relative))
    ? assignment(root, relative, employeeId).skills
    : [];
  const selected = assigned
    .map((skill) => {
      const entry = verifiedEntry(root, value, skill.id, skill.digest);
      if (entry.status !== "reviewed" || entry.revision !== skill.revision)
        fail("Assigned skill needs fresh review");
      return entry;
    })
    .filter((entry) => !genre || entry.genres.includes(genre));
  return [
    `Skills selected for ${employee.name} (${employee.id})`,
    "References only. Read the selected SKILL.md when relevant; this manifest grants no tools, permissions, models, schedules or publication authority.",
    ...selected.map(
      (entry) =>
        `- ${entry.id}: ${entry.description}\n  SKILL.md: ${entry.directory}/SKILL.md\n  revision: ${entry.revision}; sha256: ${entry.digest}; license: ${entry.license}`,
    ),
    ...(selected.length ? [] : ["No reviewed skills selected."]),
    "",
  ].join("\n");
}
