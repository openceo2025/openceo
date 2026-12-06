import { execFile } from "node:child_process";
import { mkdir, readFile, rmdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { runSource } from "./run-source.ts";
import type { ScopedProfile } from "./scoped-tools.ts";

const execute = promisify(execFile);
/** Called only after the native package pin/path has been verified. No provider/model call. */
export async function ensureAutomaticIndex(
  profile: ScopedProfile,
  env: NodeJS.ProcessEnv,
): Promise<void> {
  const directory = join(profile.root, ".codegraph-openceo");
  const database = join(directory, "codegraph.db");
  if ((await stat(database).catch(() => null))?.isFile()) return;
  if (!profile.autoIndex)
    throw new Error("scoped_tools.exact_worktree_index_required");
  await mkdir(directory, { recursive: true });
  const lease = join(directory, "openceo-index.lock");
  try {
    await mkdir(lease);
  } catch {
    throw new Error("scoped_tools.index_preparing_or_lease_held");
  }
  let complete = false;
  try {
    // Re-check after acquiring the lease: another run may just have completed it.
    if (!(await stat(database).catch(() => null))?.isFile()) {
      await execute(
        profile.command,
        [profile.args[0]!, "init", "--yes", profile.root],
        {
          cwd: profile.root,
          env,
          windowsHide: true,
          timeout: 120000,
          maxBuffer: 2 * 1024 * 1024,
        },
      );
    }
    if (!(await stat(database)).isFile())
      throw new Error("scoped_tools.index_not_created");
    const source = await runSource(profile.root);
    await writeFile(
      join(directory, "openceo-source.json"),
      JSON.stringify({
        schemaVersion: 1,
        source,
        indexedAt: new Date().toISOString(),
      }),
      "utf8",
    );
    // Require a readable stamp before treating setup as complete.
    await readFile(join(directory, "openceo-source.json"), "utf8");
    complete = true;
  } finally {
    // A killed/uncertain native index build retains its lease; never start a competing indexer.
    if (complete) await rmdir(lease);
  }
}
