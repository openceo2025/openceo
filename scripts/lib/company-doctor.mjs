/**
 * What `corepack pnpm run company:doctor` says about a PC, from facts the
 * script gathered (ADR 0152). Judging is kept apart from gathering so that it
 * can be tested without the PC it describes.
 *
 * A line is `ok`, `missing` (the company cannot start or nobody can work),
 * or `optional` (something that is not there and need not be).
 */

/**
 * @typedef {object} Facts
 * @property {string} platform        process.platform
 * @property {string} node            the running Node.js version, "24.19.0"
 * @property {string} wantedNode      what .node-version asks for
 * @property {boolean} installed      this repository's dependencies are in
 * @property {string} atlasDir        where Mind Atlas is looked for
 * @property {boolean} atlasFound     its package.json is there
 * @property {boolean} atlasInstalled its node_modules is there
 * @property {string} codex           the Codex binary the company would run, or ""
 * @property {string} claude          Claude Code on the PATH, or ""
 * @property {string} astraDir        Desktop Task Memory's folder, or ""
 * @property {string} dataDir         where the company's records are kept
 * @property {boolean} dataExists     whether that folder exists yet
 */

/** @typedef {{ name: string, state: "ok" | "missing" | "optional", detail: string, fix?: string }} Line */

/** Whether `have` is at least `want`, both "major.minor.patch". */
export function atLeast(have, want) {
  const parts = (text) =>
    text
      .trim()
      .replace(/^v/u, "")
      .split(".")
      .map((one) => Number.parseInt(one, 10) || 0);
  const a = parts(have);
  const b = parts(want);
  for (let index = 0; index < 3; index += 1) {
    if ((a[index] ?? 0) > (b[index] ?? 0)) return true;
    if ((a[index] ?? 0) < (b[index] ?? 0)) return false;
  }
  return true;
}

/** The major of a version, 24 for "v24.19.0". */
function major(version) {
  return Number.parseInt(version.trim().replace(/^v/u, ""), 10) || 0;
}

/**
 * @param {Facts} facts
 * @returns {Line[]}
 */
export function judge(facts) {
  /** @type {Line[]} */
  const lines = [];
  lines.push(
    facts.platform === "win32"
      ? { name: "Windows", state: "ok", detail: "the launcher is used here" }
      : {
          name: "Windows",
          state: "optional",
          detail: `this is ${facts.platform}; the company launcher has only been used on Windows`,
        },
  );
  // The same major, a little older, runs the company; it is the gate that
  // is checked against the exact version. An older major does not run it.
  const sameMajor = major(facts.node) === major(facts.wantedNode);
  lines.push(
    atLeast(facts.node, facts.wantedNode)
      ? { name: "Node.js", state: "ok", detail: facts.node }
      : {
          name: "Node.js",
          state: sameMajor ? "optional" : "missing",
          detail: `${facts.node}, and .node-version asks for ${facts.wantedNode}`,
          fix: sameMajor
            ? `update to Node.js ${facts.wantedNode} when convenient`
            : `install Node.js ${facts.wantedNode} or newer`,
        },
  );
  lines.push(
    facts.installed
      ? { name: "OpenCEO's packages", state: "ok", detail: "installed" }
      : {
          name: "OpenCEO's packages",
          state: "missing",
          detail: "not installed",
          fix: "corepack pnpm install --frozen-lockfile",
        },
  );
  if (!facts.atlasFound) {
    lines.push({
      name: "Mind Atlas",
      state: "missing",
      detail: `not found at ${facts.atlasDir}`,
      fix: "git clone https://github.com/openceo2025/mind-atlas.git next to this folder, or set MIND_ATLAS_DIR to where it is",
    });
  } else if (!facts.atlasInstalled) {
    lines.push({
      name: "Mind Atlas",
      state: "missing",
      detail: `found at ${facts.atlasDir}, its packages are not installed`,
      fix: "run npm install in that folder (npm, not pnpm)",
    });
  } else {
    lines.push({ name: "Mind Atlas", state: "ok", detail: facts.atlasDir });
  }
  // An employee needs one of the two to work. Neither is a reason to keep
  // the other from starting.
  const nobody = !facts.codex && !facts.claude;
  lines.push(
    facts.codex
      ? { name: "Codex", state: "ok", detail: facts.codex }
      : {
          name: "Codex",
          state: nobody ? "missing" : "optional",
          detail: "not found",
          fix: "install the Codex app (or the CLI) and sign in; MIND_ATLAS_CODEX_BIN names another binary",
        },
  );
  lines.push(
    facts.claude
      ? { name: "Claude Code", state: "ok", detail: facts.claude }
      : {
          name: "Claude Code",
          state: nobody ? "missing" : "optional",
          detail: "not found",
          fix: "install Claude Code and sign in, if employees on an Anthropic contract are wanted",
        },
  );
  lines.push(
    facts.astraDir
      ? { name: "Desktop Task Memory", state: "ok", detail: facts.astraDir }
      : {
          name: "Desktop Task Memory",
          state: "optional",
          detail: "not found; employees work without its learned knowledge",
          fix: "git clone https://github.com/openceo2025/desktop-task-memory.git next to this folder, or set OPENCEO_ASTRA_DIR",
        },
  );
  lines.push({
    name: "Records",
    state: "ok",
    detail: facts.dataExists
      ? facts.dataDir
      : `${facts.dataDir} (made on the first start)`,
  });
  return lines;
}

/** Whether the company can start and somebody can work. */
export function ready(lines) {
  return lines.every((line) => line.state !== "missing");
}

/** The lines as the terminal shows them. */
export function report(lines) {
  const mark = {
    ok: "[ok]      ",
    missing: "[missing] ",
    optional: "[optional]",
  };
  const out = [];
  for (const line of lines) {
    out.push(`${mark[line.state]} ${line.name}: ${line.detail}`);
    if (line.state !== "ok" && line.fix)
      out.push(`             -> ${line.fix}`);
  }
  out.push("");
  out.push(
    ready(lines)
      ? "Ready. Start the company with: corepack pnpm run company"
      : "Not ready. Do what the [missing] lines say, then run this again.",
  );
  return out.join("\n");
}
