/**
 * pnpm-workspace.yaml stays the single source of workspace membership. Rather
 * than add a YAML dependency for one list, this parser accepts only the exact
 * shape the repository uses and throws on anything it does not understand, so a
 * future edit cannot silently shrink the set of checked packages.
 */
export function parseWorkspacePackageGlobs(yamlText) {
  const lines = yamlText.split(/\r?\n/);
  const startIndex = lines.findIndex((line) =>
    /^packages:\s*(#.*)?$/.test(line),
  );
  if (startIndex === -1) {
    throw new Error(
      "pnpm-workspace.yaml must declare a top-level `packages:` sequence.",
    );
  }

  const globs = [];
  for (const line of lines.slice(startIndex + 1)) {
    if (line.trim() === "" || line.trimStart().startsWith("#")) {
      continue;
    }
    if (!/^\s/.test(line)) {
      break;
    }
    const match = /^\s+-\s*("([^"]+)"|'([^']+)'|([^\s#]+))\s*(#.*)?$/.exec(
      line,
    );
    if (match === null) {
      throw new Error(
        `Unsupported entry in the pnpm-workspace.yaml packages list: ${line}`,
      );
    }
    globs.push(match[2] ?? match[3] ?? match[4]);
  }

  if (globs.length === 0) {
    throw new Error("pnpm-workspace.yaml declares no workspace packages.");
  }
  return globs;
}

/**
 * Expands the workspace globs against directory listings supplied by the
 * caller. Only `dir/*` and a literal directory are supported; a deeper or more
 * creative pattern must be reviewed before the boundary checker trusts it.
 */
export function expandWorkspaceGlobs(globs, listDirectories) {
  const directories = new Set();
  for (const glob of globs) {
    if (glob.endsWith("/*")) {
      const parent = glob.slice(0, -2);
      for (const entry of listDirectories(parent)) {
        directories.add(`${parent}/${entry}`);
      }
      continue;
    }
    if (glob.includes("*")) {
      throw new Error(`Unsupported workspace glob: ${glob}`);
    }
    directories.add(glob);
  }
  return [...directories].sort();
}
