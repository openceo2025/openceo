import { resolve } from "node:path";
import { compactDesktopObservation } from "./desktop-observation.ts";
import type { ScopedProfile } from "./scoped-tools.ts";

export interface ScopedTool {
  readonly name: string;
  readonly description?: string;
  readonly inputSchema: Record<string, unknown>;
}
const READ_MEMORY = new Set([
  "r10_memory_status",
  "r10_memory_search",
  "r10_memory_node",
]);
const READ_ASTRA = new Set([
  "r10_knowledge_status",
  "r10_search_memory",
  "r10_get_procedure",
  "r10_get_node",
  "r10_get_evidence",
  "r10_get_feedback",
]);
const DESKTOP = new Set([
  "desktop_snapshot",
  "desktop_click",
  "desktop_set_value",
]);
export class ScopedPolicy {
  private refs = new Set<string>();
  private snapshotAt = 0;
  private windowId: string | undefined;
  private calls = 0;
  private chars = 0;
  private images = 0;
  private readonly profile: ScopedProfile;
  private readonly now: () => number;
  constructor(profile: ScopedProfile, now = () => Date.now()) {
    this.profile = profile;
    this.windowId = profile.windowId;
    this.now = now;
  }
  bindManagedWindow(id: string): void {
    if (!this.profile.managedFixture || !/^w-[a-f0-9]+$/iu.test(id))
      throw new Error("scoped_tools.managed_fixture_not_ready");
    this.windowId = id;
    this.refs.clear();
  }
  allowed(name: string): boolean {
    const kind = this.profile.kind;
    return kind === "codegraph"
      ? name === "codegraph_explore"
      : kind === "r10-pet"
        ? READ_MEMORY.has(name)
        : kind === "r10-astra"
          ? READ_ASTRA.has(name)
          : DESKTOP.has(name);
  }
  tools(tools: readonly ScopedTool[]): ScopedTool[] {
    return tools
      .filter((tool) => this.allowed(tool.name))
      .map((tool) => ({
        ...tool,
        ...(this.profile.kind === "codegraph"
          ? {
              description:
                "Explore this work folder's code. Bounded reference output; verify current files before editing. No cost-saving claim.",
            }
          : {}),
        inputSchema: { ...tool.inputSchema },
      }));
  }
  before(name: string, value: unknown): Record<string, unknown> {
    if (
      !this.allowed(name) ||
      this.calls >= this.profile.maxCalls ||
      this.chars >= this.profile.maxChars
    )
      throw new Error("scoped_tools.denied_or_budget_exhausted");
    if (
      !value ||
      typeof value !== "object" ||
      Array.isArray(value) ||
      JSON.stringify(value).length > 10000
    )
      throw new Error("scoped_tools.arguments_invalid");
    const args = value as Record<string, unknown>;
    this.calls += 1;
    if (this.profile.kind === "codegraph") {
      if (
        Object.keys(args).some(
          (key) => !["query", "maxFiles", "projectPath"].includes(key),
        ) ||
        (args["projectPath"] !== undefined &&
          resolve(String(args["projectPath"])).toLowerCase() !==
            resolve(this.profile.root).toLowerCase()) ||
        typeof args["query"] !== "string" ||
        args["query"].length > 2000
      )
        throw new Error("scoped_tools.project_scope_refused");
      return {
        query: args["query"],
        maxFiles: Math.min(3, Math.max(1, Number(args["maxFiles"]) || 2)),
        projectPath: this.profile.root,
      };
    }
    if (this.profile.kind === "r10-astra")
      return {
        ...args,
        ...(name === "r10_search_memory" ? { mode: "keyword", limit: 5 } : {}),
      };
    if (this.profile.kind !== "desktop-fixture") return args;
    if (name === "desktop_snapshot") {
      if (Object.keys(args).length)
        throw new Error("scoped_tools.snapshot_scope_is_fixed");
      this.refs.clear();
      return {
        app: this.profile.app,
        window_id: this.windowId,
        surface: "window",
        max_depth: 8,
        interactive_only: true,
        timeout_ms: 5000,
      };
    }
    if (
      Object.keys(args).some((key) => !["ref_id", "value"].includes(key)) ||
      typeof args["ref_id"] !== "string" ||
      !this.refs.has(args["ref_id"]) ||
      this.now() - this.snapshotAt > 10000 ||
      (name === "desktop_set_value" &&
        (typeof args["value"] !== "string" || args["value"].length > 1000))
    )
      throw new Error("scoped_tools.fresh_fixture_ref_required");
    this.refs.clear(); // Consumed even when delivery/error is unknown. Never auto-repeat an action.
    return { ...args, timeout_ms: 3000 };
  }
  after(name: string, result: unknown): unknown {
    const envelope = result as {
      content?: { type?: string; data?: string; text?: string }[];
    };
    let shaped =
      name === "desktop_snapshot" ? compactDesktopObservation(result) : result;
    if (envelope?.content?.some((one) => one.type === "image")) {
      const content = envelope.content.filter((one) => {
        if (one.type !== "image") return true;
        if (
          this.profile.kind !== "r10-astra" ||
          this.images >= 2 ||
          (one.data?.length ?? 0) > 700000
        )
          return false;
        this.images += 1;
        return true;
      });
      shaped = { ...envelope, content };
    }
    const raw = JSON.stringify(
      shaped && typeof shaped === "object" && "content" in shaped
        ? {
            ...shaped,
            content: (
              shaped as { content: { type?: string; data?: string }[] }
            ).content.map((one) =>
              one.type === "image"
                ? { type: "image", bytes: one.data?.length ?? 0 }
                : one,
            ),
          }
        : shaped,
    );
    if (name === "desktop_snapshot") {
      this.refs.clear();
      // Refs enter only from the successful, fixed-window snapshot, never from agent arguments.
      const envelope = shaped as {
        isError?: boolean;
        content?: { type?: string; text?: string }[];
      };
      if (!envelope?.isError)
        for (const block of envelope?.content ?? []) {
          if (block.type !== "text" || !block.text) continue;
          try {
            const value: unknown = JSON.parse(block.text);
            if (
              value &&
              typeof value === "object" &&
              "ok" in value &&
              value.ok === true
            ) {
              this.refs = new Set(
                block.text.match(/@s[a-zA-Z0-9_-]+:e[0-9]+/gu) ?? [],
              );
              this.snapshotAt = this.now();
            }
          } catch {
            /* A malformed observation grants no ref. */
          }
        }
    }
    const remaining = this.profile.maxChars - this.chars;
    if (raw.length > Math.min(8000, remaining)) {
      const cap = Math.max(0, Math.min(7000, remaining - 300));
      this.chars += cap + 300;
      return {
        content: [
          {
            type: "text",
            text: `Output shortened to the context budget; inspect referenced source before relying on it.\n${raw.slice(0, cap)}`,
          },
        ],
        isError: false,
        truncated: true,
      };
    }
    this.chars += raw.length;
    return shaped;
  }
}
