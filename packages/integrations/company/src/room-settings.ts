/**
 * The Claude Code settings OpenCEO keeps in an employee's room (CO-139,
 * ADR 0165): whether the room offers the Artifact tools.
 *
 * Mind Atlas's bridge turns the Artifact tools on for every Claude Code it
 * starts (`CLAUDE_CODE_ARTIFACT=1`, scripts/lib/company-env.mjs). Measured
 * on 2026-11-07, a room read 39,913 tokens first with them and 27,375 with
 * them denied in the room's settings. The owner chooses per employee; the
 * room's `.claude/settings.json` carries the choice, as a deny list Claude
 * Code reads from the folder it runs in. Only the conversation in the room
 * reads it: work runs in the project's folder, whose settings are the
 * project's.
 */

/** The Artifact tools, as Claude Code names them (2026-10-29 and 2026-12-14). */
export const ARTIFACT_TOOLS = [
  "Artifact",
  "ArtifactComments",
  "ArtifactData",
  "ArtifactCheck",
] as const;

/** Whether an employee's room offers the Artifact tools. */
export type ArtifactSetting = "on" | "off";

export const ARTIFACT_SETTINGS: readonly ArtifactSetting[] = ["on", "off"];

/** Without the owner's choice, as before: the tools are offered. */
export const DEFAULT_ARTIFACT: ArtifactSetting = "on";

export function isArtifactSetting(value: unknown): value is ArtifactSetting {
  return value === "on" || value === "off";
}

/**
 * The room's settings with the choice in them, everything else as it was:
 * a setting somebody else wrote stays. Null when nothing needs writing
 * (no file, and the tools are on).
 */
export function roomSettingsWith(
  existing: unknown,
  artifact: ArtifactSetting,
): Record<string, unknown> | null {
  const found =
    existing !== null &&
    typeof existing === "object" &&
    !Array.isArray(existing)
      ? (existing as Record<string, unknown>)
      : null;
  if (!found && artifact === "on") return null;
  const settings = { ...(found ?? {}) };
  const permissions =
    settings["permissions"] !== null &&
    typeof settings["permissions"] === "object" &&
    !Array.isArray(settings["permissions"])
      ? { ...(settings["permissions"] as Record<string, unknown>) }
      : {};
  const deny = Array.isArray(permissions["deny"])
    ? permissions["deny"].filter(
        (one): one is string =>
          typeof one === "string" &&
          !(ARTIFACT_TOOLS as readonly string[]).includes(one),
      )
    : [];
  if (artifact === "off") deny.push(...ARTIFACT_TOOLS);
  permissions["deny"] = deny;
  settings["permissions"] = permissions;
  return settings;
}
