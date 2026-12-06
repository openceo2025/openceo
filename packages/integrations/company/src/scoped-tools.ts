/** Optional per-work-run adapters. The owner supplies this file; agents cannot edit it through company tools. */
import { readFile, realpath } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtraMcpServer } from "./bridge.ts";

export interface ScopedProfile {
  readonly id: string;
  readonly kind: "codegraph" | "r10-pet" | "r10-astra" | "desktop-fixture";
  readonly employees: readonly string[];
  readonly projects: readonly string[];
  readonly root: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly packageJson?: string;
  readonly app?: string;
  readonly windowId?: string;
  readonly autoIndex?: boolean;
  readonly managedFixture?: boolean;
  readonly fixtureFile?: string;
  readonly maxCalls: number;
  readonly maxChars: number;
}
const KINDS = ["codegraph", "r10-pet", "r10-astra", "desktop-fixture"];
function list(value: unknown, max = 30): string[] {
  if (
    !Array.isArray(value) ||
    !value.length ||
    value.length > max ||
    value.some((one) => typeof one !== "string" || !one || one.length > 2000)
  )
    throw new Error("scoped_tools.list_invalid");
  return value as string[];
}
export function parseProfiles(value: unknown): ScopedProfile[] {
  if (
    !value ||
    typeof value !== "object" ||
    !("schemaVersion" in value) ||
    value.schemaVersion !== 1 ||
    !("profiles" in value) ||
    !Array.isArray(value.profiles) ||
    value.profiles.length > 20
  )
    throw new Error("scoped_tools.config_invalid");
  const ids = new Set<string>();
  return value.profiles.map((raw: unknown) => {
    if (!raw || typeof raw !== "object")
      throw new Error("scoped_tools.profile_invalid");
    const one = raw as Record<string, unknown>;
    const id = one["id"],
      kind = one["kind"],
      root = one["root"],
      command = one["command"];
    if (
      typeof id !== "string" ||
      !/^[a-z0-9-]{3,40}$/u.test(id) ||
      ids.has(id) ||
      !KINDS.includes(String(kind)) ||
      typeof root !== "string" ||
      !isAbsolute(root) ||
      typeof command !== "string" ||
      !isAbsolute(command)
    )
      throw new Error("scoped_tools.profile_invalid");
    ids.add(id);
    const args = list(one["args"]);
    if (
      kind === "desktop-fixture" &&
      JSON.stringify(args) !== JSON.stringify(["mcp"])
    )
      throw new Error("scoped_tools.headless_mcp_only");
    if (
      kind === "codegraph" &&
      (args.length !== 3 || args[1] !== "serve" || args[2] !== "--mcp")
    )
      throw new Error("scoped_tools.fixed_server_only");
    const maxCalls = one["maxCalls"] ?? 20,
      maxChars = one["maxChars"] ?? 40000;
    if (
      typeof maxCalls !== "number" ||
      !Number.isInteger(maxCalls) ||
      maxCalls < 1 ||
      maxCalls > 40 ||
      typeof maxChars !== "number" ||
      !Number.isInteger(maxChars) ||
      maxChars < 1000 ||
      maxChars > 80000
    )
      throw new Error("scoped_tools.budget_invalid");
    const packageJson = one["packageJson"];
    if (
      (kind === "codegraph" || kind === "desktop-fixture") &&
      (typeof packageJson !== "string" || !isAbsolute(packageJson))
    )
      throw new Error("scoped_tools.package_pin_required");
    if (kind === "codegraph" && !args.includes("--mcp"))
      throw new Error("scoped_tools.mcp_required");
    if (
      kind === "desktop-fixture" &&
      (one["app"] !== "notepad.exe" ||
        (one["managedFixture"] !== true &&
          (typeof one["windowId"] !== "string" ||
            !/^w-[a-f0-9]+$/iu.test(one["windowId"]))) ||
        (one["managedFixture"] === true &&
          (typeof one["fixtureFile"] !== "string" ||
            !isAbsolute(one["fixtureFile"]))))
    )
      throw new Error("scoped_tools.local_fixture_only");
    return {
      id,
      kind: kind as ScopedProfile["kind"],
      root,
      command,
      args,
      employees: list(one["employees"]),
      projects: list(one["projects"]),
      maxCalls,
      maxChars,
      ...(one["autoIndex"] === true ? { autoIndex: true } : {}),
      ...(one["managedFixture"] === true
        ? { managedFixture: true, fixtureFile: one["fixtureFile"] as string }
        : {}),
      ...(typeof packageJson === "string" ? { packageJson } : {}),
      ...(typeof one["app"] === "string" ? { app: one["app"] } : {}),
      ...(typeof one["windowId"] === "string"
        ? { windowId: one["windowId"] }
        : {}),
    };
  });
}
export type RunTools = (
  employee: string,
  project: { id: string; folder: string } | undefined,
  runId: string,
) => Promise<ExtraMcpServer[]>;
export function scopedRunTools(
  configPath: string,
  measureRoot = "",
  automatic?: (
    employee: string,
    project: string,
    root: string,
  ) => ScopedProfile[],
): RunTools {
  return async (employee, project, runId) => {
    if (!project || (!configPath && !automatic)) return [];
    if (!/^[a-zA-Z0-9_-]{1,100}$/u.test(runId))
      throw new Error("scoped_tools.run_scope_required");
    const root = await realpath(project.folder);
    const custom = configPath
      ? parseProfiles(JSON.parse(await readFile(configPath, "utf8")))
      : [];
    const matched = custom.filter(
      (one) =>
        one.employees.includes(employee) && one.projects.includes(project.id),
    );
    const defaults = automatic?.(employee, project.id, root) ?? [];
    const profiles = parseProfiles({
      schemaVersion: 1,
      profiles: [
        ...matched,
        ...defaults.filter(
          (one) => !matched.some((custom) => custom.kind === one.kind),
        ),
      ],
    });
    const selected = profiles.filter(
      (one) =>
        one.employees.includes(employee) && one.projects.includes(project.id),
    );
    const result: ExtraMcpServer[] = [];
    for (const profile of selected) {
      if ((await realpath(profile.root)).toLowerCase() !== root.toLowerCase())
        throw new Error("scoped_tools.workspace_mismatch");
      result.push({
        name: `work-${profile.id}`,
        command: process.execPath,
        args: [
          fileURLToPath(
            new URL(
              import.meta.url.endsWith(".js")
                ? "./scoped-mcp.js"
                : "./scoped-mcp.ts",
              import.meta.url,
            ),
          ),
        ],
        env: {
          OPENCEO_SCOPED_PROFILE: JSON.stringify({ ...profile, root }),
          OPENCEO_SCOPED_RUN: runId,
          OPENCEO_SCOPED_MEASURES: join(
            measureRoot || join(root, "artifacts", "run-tools-measures"),
            `${runId}-${profile.id}.jsonl`,
          ),
        },
        toolTimeoutSec: profile.autoIndex ? 180 : 60,
      });
    }
    return result;
  };
}
