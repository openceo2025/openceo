import { existsSync } from "node:fs";
import path from "node:path";

/**
 * When a part of the company stops on its own, only that part starts again
 * (2026-12-03). Mind Atlas's dev server fell over on a Windows file error and
 * took the bridge, the office and the child's room down with it. A part that
 * keeps falling over is a real fault: after `limit` falls within `windowMs`
 * the whole company stops, as before, so it is seen.
 */
export const RESTART = Object.freeze({
  limit: 5,
  windowMs: 10 * 60_000,
  delayMs: 5_000,
});

/** Whether to start a fallen part again, with its falls kept so far. */
export function afterFall(history, now, rule = RESTART) {
  const falls = [...history.filter((at) => now - at < rule.windowMs), now];
  return {
    falls,
    restart: falls.length <= rule.limit,
    delayMs: rule.delayMs,
  };
}

/**
 * How Mind Atlas's dev server is started: with OpenCEO's config, which keeps
 * Mind Atlas's own and leaves its records out of the watcher, when Mind
 * Atlas has the config it adds to; otherwise as before.
 */
export function atlasDevCommand(atlas, root) {
  const plain = "npm run dev -- --port 5173 --strictPort";
  if (!existsSync(path.join(atlas, "vite.config.ts"))) return plain;
  const config = path.join(root, "scripts", "atlas-vite.config.mjs");
  return `npm run dev -- --config "${config}" --port 5173 --strictPort`;
}
