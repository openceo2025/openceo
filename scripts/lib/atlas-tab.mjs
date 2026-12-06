/**
 * Whether the company opens Mind Atlas in a browser tab when it starts
 * (CO-114, ADR 0133).
 *
 * The bridge writes and reads the notebook without a tab once the notebook
 * is kept as a space on this PC (`writesWithoutBrowser`), so the tab is not
 * opened then; the owner opens it from the office when they want to see it.
 * A company's first start has no notebook kept yet: only a browser can make
 * one, and every write waits for it, so the tab opens as before. When the
 * bridge never answers, the tab opens as before too: what is wrong is then
 * better seen than hidden.
 *
 * This file decides only; company.mjs asks the bridge and opens the tab.
 */

/**
 * @param {Record<string, string | undefined>} env
 * @param {unknown} status  GET /api/atlas-link/status, or null when the bridge never answered
 * @returns {{ open: boolean, reason: "turned_off" | "no_bridge" | "no_notebook" | "kept" }}
 */
export function atlasTabFor(env, status) {
  if (env.OPENCEO_OPEN_BROWSER?.trim() === "0") {
    return { open: false, reason: "turned_off" };
  }
  if (!status || typeof status !== "object") {
    return { open: true, reason: "no_bridge" };
  }
  const { writesWithoutBrowser, copy } =
    /** @type {Record<string, unknown>} */ (status);
  const nodes =
    copy && typeof copy === "object"
      ? Number(/** @type {Record<string, unknown>} */ (copy).nodeCount)
      : 0;
  if (writesWithoutBrowser === true && Number.isFinite(nodes) && nodes > 0) {
    return { open: false, reason: "kept" };
  }
  return { open: true, reason: "no_notebook" };
}

/**
 * Asks the bridge until it answers, then decides. The bridge starts with the
 * company, so the first asks may find it not listening yet.
 *
 * @param {{
 *   env: Record<string, string | undefined>,
 *   readStatus: () => Promise<unknown>,
 *   tries?: number,
 *   pause?: () => Promise<void>,
 *   stopped?: () => boolean,
 * }} input
 */
export async function decideAtlasTab({
  env,
  readStatus,
  tries = 240,
  pause = () => new Promise((resolve) => globalThis.setTimeout(resolve, 500)),
  stopped = () => false,
}) {
  if (env.OPENCEO_OPEN_BROWSER?.trim() === "0") return atlasTabFor(env, null);
  for (let attempt = 0; attempt < tries && !stopped(); attempt += 1) {
    try {
      const status = await readStatus();
      if (status && typeof status === "object") return atlasTabFor(env, status);
    } catch {
      // The bridge is still starting.
    }
    await pause();
  }
  return atlasTabFor(env, null);
}

/** What the launcher's window says about the choice, in one line. */
export function atlasTabLine(decision) {
  switch (decision.reason) {
    case "kept":
      return "Mind Atlas のノートはこの PC にあるので、タブは開きません（オフィスから開けます）。";
    case "no_notebook":
      return "Mind Atlas のノートがまだこの PC にないので、最初の1回だけタブを開きます。";
    case "no_bridge":
      return "Mind Atlas のブリッジが答えないので、タブを開きます。";
    default:
      return "";
  }
}
