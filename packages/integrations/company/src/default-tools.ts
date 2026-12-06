import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { existsSync } from "node:fs";
import type { ScopedProfile } from "./scoped-tools.ts";

export interface DefaultToolPaths {
  repository: string;
  data: string;
  python: string;
}
/**
 * Owner-requested defaults. Every generated server still belongs to one exact work run.
 *
 * R10's memory and Desktop Task Memory's knowledge are given only where
 * their script and Python are on this PC (ADR 0152); a company without
 * them works with the other two.
 */
export function defaultToolProfiles(
  employee: string,
  project: string,
  root: string,
  paths: DefaultToolPaths,
): ScopedProfile[] {
  const packages = join(
    paths.repository,
    "artifacts",
    "run-tools",
    "node_modules",
  );
  const desktop = join(packages, "agent-desktop");
  const graph = join(packages, "@colbymchenry", "codegraph");
  const sibling = dirname(paths.repository);
  const r10 = process.env["OPENCEO_R10_DIR"] || join(sibling, "r10");
  const astraScript = (folder: string) =>
    join(folder, "tools", "r10_knowledge.py");
  // Its development folder first, then the name it is published under.
  const astra =
    process.env["OPENCEO_ASTRA_DIR"] ||
    [
      join(sibling, "r10_conpe", "astra"),
      join(sibling, "desktop-task-memory"),
    ].find((folder) => existsSync(astraScript(folder))) ||
    join(sibling, "r10_conpe", "astra");
  const r10Script = join(r10, "tools", "r10_memory_mcp.py");
  const withR10 = paths.python !== "" && existsSync(r10Script);
  const withAstra = paths.python !== "" && existsSync(astraScript(astra));
  const base = {
    employees: [employee],
    projects: [project],
    root,
    maxCalls: 20,
    maxChars: 40000,
  };
  const fixtureName = `OpenCEO-agent-desktop-fixture-${createHash("sha256").update(paths.data).digest("hex").slice(0, 8)}.txt`;
  const profiles: ScopedProfile[] = [
    {
      ...base,
      id: "default-codegraph",
      kind: "codegraph",
      command: process.execPath,
      args: [join(graph, "npm-shim.js"), "serve", "--mcp"],
      packageJson: join(graph, "package.json"),
      autoIndex: true,
    },
    {
      ...base,
      id: "default-r10-memory",
      kind: "r10-pet",
      command: paths.python,
      args: [r10Script, "--memory", join(r10, "memory")],
    },
    {
      ...base,
      id: "default-astra-memory",
      kind: "r10-astra",
      command: paths.python,
      args: ["-u", astraScript(astra), "--data", join(astra, "data"), "serve"],
    },
    {
      ...base,
      id: "default-desktop",
      kind: "desktop-fixture",
      command: join(
        desktop,
        "bin",
        `agent-desktop-${process.platform}-${process.arch}${process.platform === "win32" ? ".exe" : ""}`,
      ),
      args: ["mcp"],
      packageJson: join(desktop, "package.json"),
      app: "notepad.exe",
      managedFixture: true,
      fixtureFile: join(paths.data, "desktop-fixture", fixtureName),
    },
  ];
  return profiles.filter(
    (profile) =>
      (profile.kind !== "r10-pet" || withR10) &&
      (profile.kind !== "r10-astra" || withAstra),
  );
}
export function repositoryRoot(): string {
  let candidate = resolve(
    process.env["OPENCEO_REPOSITORY_DIR"] || process.cwd(),
  );
  for (let level = 0; level < 6; level += 1) {
    if (
      existsSync(
        join(candidate, "packages", "integrations", "company", "package.json"),
      )
    )
      return candidate;
    const parent = dirname(candidate);
    if (parent === candidate) break;
    candidate = parent;
  }
  throw new Error("scoped_tools.repository_root_missing");
}
