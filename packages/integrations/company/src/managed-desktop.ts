import { mkdir, writeFile } from "node:fs/promises";
import { basename, dirname } from "node:path";
import type { ScopedProfile } from "./scoped-tools.ts";

type Rpc = (method: string, params: unknown) => Promise<unknown>;
function envelopes(value: unknown): unknown[] {
  const result: unknown[] = [value];
  if (
    value &&
    typeof value === "object" &&
    "content" in value &&
    Array.isArray(value.content)
  )
    for (const block of value.content) {
      if (
        block &&
        typeof block === "object" &&
        "text" in block &&
        typeof block.text === "string"
      )
        try {
          result.push(JSON.parse(block.text));
        } catch {
          /* no target inferred from prose */
        }
    }
  return result;
}
/** Accept only our exact named fixture window, never an arbitrary open Notepad document. */
export function fixtureWindow(value: unknown, filename: string): string | null {
  const found = new Set<string>();
  const walk = (one: unknown, depth: number): void => {
    if (!one || typeof one !== "object" || depth > 8) return;
    if (Array.isArray(one)) {
      one.forEach((item) => walk(item, depth + 1));
      return;
    }
    const record = one as Record<string, unknown>;
    const title = record["title"] ?? record["name"];
    const id = record["window_id"] ?? record["id"];
    if (
      typeof title === "string" &&
      (title === filename || title.startsWith(filename + " - ")) &&
      typeof id === "string" &&
      /^w-[a-f0-9]+$/iu.test(id)
    )
      found.add(id);
    Object.values(record).forEach((item) => walk(item, depth + 1));
  };
  envelopes(value).forEach((item) => walk(item, 0));
  return found.size === 1 ? [...found][0]! : null;
}
export async function managedDesktopWindow(
  profile: ScopedProfile,
  rpc: Rpc,
): Promise<string> {
  if (!profile.managedFixture || !profile.fixtureFile)
    throw new Error("scoped_tools.fixture_not_managed");
  const filename = basename(profile.fixtureFile);
  const observe = async (): Promise<string | null> =>
    fixtureWindow(
      await rpc("tools/call", {
        name: "desktop_list_windows",
        arguments: { app: "notepad.exe", timeout_ms: 5000 },
      }),
      filename,
    );
  const existing = await observe();
  if (existing) return existing;
  await mkdir(dirname(profile.fixtureFile), { recursive: true });
  await writeFile(
    profile.fixtureFile,
    "OpenCEO agent-desktop fixture. Local scratch document only.\n",
    { encoding: "utf8", flag: "wx" },
  ).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "EEXIST") throw error;
  });
  // Internal setup command is not exposed to agents. Never attach to an unrelated running app.
  await rpc("tools/call", {
    name: "desktop_launch",
    arguments: {
      app: "notepad.exe",
      args: [profile.fixtureFile],
      no_attach: true,
      timeout: 10000,
    },
  });
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const id = await observe();
    if (id) return id;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("scoped_tools.managed_fixture_not_ready");
}
