import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

import type { BridgeModel } from "./bridge.ts";

/** The installed contract CLI's public catalog, never the API catalog. */
export async function codexModels(
  file = join(
    process.env["CODEX_HOME"] || join(homedir(), ".codex"),
    "models_cache.json",
  ),
): Promise<readonly BridgeModel[] | null> {
  try {
    const raw: unknown = JSON.parse(await readFile(file, "utf8"));
    if (
      !raw ||
      typeof raw !== "object" ||
      !("models" in raw) ||
      !Array.isArray(raw.models)
    )
      return null;
    const found = new Map<string, BridgeModel>();
    for (const one of raw.models) {
      if (
        !one ||
        typeof one !== "object" ||
        one.visibility !== "list" ||
        typeof one.slug !== "string" ||
        !/^[a-z0-9][a-z0-9.-]{0,99}$/u.test(one.slug)
      )
        continue;
      const efforts = Array.isArray(one.supported_reasoning_levels)
        ? one.supported_reasoning_levels.flatMap((level: unknown) =>
            level &&
            typeof level === "object" &&
            "effort" in level &&
            typeof level.effort === "string"
              ? [level.effort]
              : [],
          )
        : [];
      found.set(one.slug, {
        model: one.slug,
        label:
          typeof one.display_name === "string" ? one.display_name : one.slug,
        vendor: "openai",
        efforts,
      });
    }
    return [...found.values()];
  } catch {
    // A missing/broken cache leaves the Bridge's CLI discovery in charge.
    return null;
  }
}
