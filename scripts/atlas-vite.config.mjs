import path from "node:path";
import { pathToFileURL } from "node:url";

/**
 * Mind Atlas's own Vite config, as the company starts it, with its records
 * left out of the file watcher.
 *
 * The company starts Mind Atlas's dev server from Mind Atlas's folder. Vite
 * watches that whole folder, records included, and each employee's run
 * writes and removes folders under server-data/agent-runtime/runs. On
 * Windows a folder caught while it is removed fails the watcher's scan with
 * "UNKNOWN: unknown error, scandir", which nothing handled: Mind Atlas
 * stopped, and the whole company with it (2026-12-03). The screen's dev
 * server has no use for those records, so they are not watched. Mind Atlas's
 * own files are not changed; this file only adds to its config.
 */

const own = (
  await import(
    /* @vite-ignore */ pathToFileURL(path.join(process.cwd(), "vite.config.ts"))
      .href
  )
).default;
const base =
  typeof own === "function"
    ? await own({ command: "serve", mode: "development" })
    : own;
const ignored = base?.server?.watch?.ignored;

export default {
  ...base,
  server: {
    ...base?.server,
    watch: {
      ...base?.server?.watch,
      ignored: [
        ...(Array.isArray(ignored) ? ignored : ignored ? [ignored] : []),
        "**/server-data/**",
      ],
    },
  },
};
