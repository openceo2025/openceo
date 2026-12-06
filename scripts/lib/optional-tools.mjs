import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

/**
 * The integrations a company uses when they are on this PC and does without
 * when they are not (ADR 0152): R10's memory, and the knowledge Desktop Task
 * Memory (R10 Astra) has learned. Each is a folder next to this repository,
 * or wherever its variable says.
 *
 * "Here" means the script OpenCEO would run is there. A folder without it is
 * treated as absent, so a half-copied folder turns the integration off
 * instead of failing every run.
 *
 * @param {string} root this repository
 * @param {Record<string, string | undefined>} env
 * @param {(file: string) => boolean} [exists]
 * @returns {{ r10: string, astra: string }} each folder, or "" when absent
 */
export function optionalTools(root, env = process.env, exists = existsSync) {
  const sibling = dirname(root);
  const r10 = env.OPENCEO_R10_DIR?.trim() || join(sibling, "r10");
  const astra =
    env.OPENCEO_ASTRA_DIR?.trim() ||
    // Its development folder first, then the name it is published under.
    [
      join(sibling, "r10_conpe", "astra"),
      join(sibling, "desktop-task-memory"),
    ].find((folder) => exists(join(folder, "tools", "r10_knowledge.py"))) ||
    "";
  return {
    r10: exists(join(r10, "tools", "r10_memory_mcp.py")) ? r10 : "",
    astra:
      astra && exists(join(astra, "tools", "r10_knowledge.py")) ? astra : "",
  };
}

/**
 * Where Mind Atlas is: the folder its variable names, or the one next to this
 * repository, under the name it has on the PC it was made on (`mind_atlas`)
 * or the name a clone of its repository gets (`mind-atlas`). With neither
 * there, the first, so that what is said names one folder (ADR 0152).
 *
 * @param {string} root this repository
 * @param {Record<string, string | undefined>} env
 * @param {(file: string) => boolean} [exists]
 * @returns {string}
 */
export function atlasFolder(root, env = process.env, exists = existsSync) {
  const named = env.MIND_ATLAS_DIR?.trim();
  if (named) return resolve(named);
  const sibling = dirname(root);
  const candidates = [join(sibling, "mind_atlas"), join(sibling, "mind-atlas")];
  return (
    candidates.find((folder) => exists(join(folder, "package.json"))) ??
    candidates[0]
  );
}
