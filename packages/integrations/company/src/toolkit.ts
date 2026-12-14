/**
 * What the tools OpenCEO runs could do at a start, and what is new since the
 * start before (ADR 0163). The tools change under the company: Claude Code
 * and Codex add tools, permission modes, models and efforts in their own
 * releases. Each start OpenCEO writes down what the bridge reported and the
 * models every agency offers, and says what was added since the last time.
 *
 * Pure: the service reads the bridge and keeps the record.
 */

/** One tool's side of a start: what it reported of itself. */
export interface ToolkitTool {
  readonly version: string;
  /** What the bridge said the tool supports (streaming, resume, …). */
  readonly supports: readonly string[];
  /** Built-in tools it listed (MCP servers' tools are not counted). */
  readonly builtins: readonly string[];
  /** The permission modes it listed. */
  readonly modes: readonly string[];
}

export interface ToolkitSnapshot {
  /** When it was read (UTC ISO). */
  readonly at: string;
  /** By provider: `claude`, `codex`. */
  readonly tools: Readonly<Record<string, ToolkitTool>>;
  /** By agency: each model the picker offers, with its efforts. */
  readonly models: Readonly<
    Record<string, Readonly<Record<string, readonly string[]>>>
  >;
  /** By provider: the long options its `--help` listed. */
  readonly options: Readonly<Record<string, readonly string[]>>;
}

/** What the bridge reported of one tool, as `capabilities()` gives it. */
export interface ToolkitToolReading {
  readonly provider: string;
  readonly available: boolean;
  readonly version?: string;
  readonly supports?: readonly string[];
  readonly tools?: readonly string[];
  readonly permissionModes?: readonly string[];
}

/** One agency's picker, as the catalogue gives it. */
export interface ToolkitAgencyReading {
  readonly agency: string;
  /** Empty when the list was read; why not otherwise. */
  readonly detail: string;
  readonly options: readonly {
    readonly model: string;
    readonly efforts?: readonly string[];
  }[];
}

export type ToolkitChange =
  | {
      readonly kind: "version";
      readonly provider: string;
      readonly from: string;
      readonly to: string;
    }
  | {
      readonly kind: "feature" | "tool" | "mode" | "option";
      readonly provider: string;
      readonly names: readonly string[];
    }
  | {
      readonly kind: "model";
      readonly agency: string;
      readonly model: string;
      readonly efforts: readonly string[];
    }
  | {
      readonly kind: "effort";
      readonly agency: string;
      readonly model: string;
      readonly names: readonly string[];
    };

const sorted = (list: readonly string[]): string[] =>
  [...new Set(list.filter((one) => one !== ""))].sort();

/**
 * What this start read. A tool the bridge did not report, or an agency whose
 * list could not be read, is left out: not read is not gone.
 */
export function toolkitReading(
  at: string,
  tools: readonly ToolkitToolReading[],
  agencies: readonly ToolkitAgencyReading[],
  cli: Readonly<Record<string, readonly string[]>> = {},
): ToolkitSnapshot {
  const sides: Record<string, ToolkitTool> = {};
  for (const one of tools) {
    if (!one.available || !one.provider) continue;
    sides[one.provider] = {
      version: one.version ?? "",
      supports: sorted(one.supports ?? []),
      builtins: sorted(
        (one.tools ?? []).filter((name) => !name.startsWith("mcp__")),
      ),
      modes: sorted(one.permissionModes ?? []),
    };
  }
  const models: Record<string, Record<string, readonly string[]>> = {};
  for (const one of agencies) {
    if (one.detail !== "") continue;
    const listed: Record<string, readonly string[]> = {};
    for (const option of one.options) {
      if (option.model === "") continue;
      listed[option.model] = sorted(option.efforts ?? []);
    }
    if (Object.keys(listed).length > 0) models[one.agency] = listed;
  }
  const options: Record<string, readonly string[]> = {};
  for (const [provider, listed] of Object.entries(cli)) {
    if (listed.length > 0) options[provider] = sorted(listed);
  }
  return { at, tools: sides, models, options };
}

/** The record to keep: this start's reading over what it could not read. */
export function keptToolkit(
  before: ToolkitSnapshot | null,
  now: ToolkitSnapshot,
): ToolkitSnapshot {
  return {
    at: now.at,
    tools: { ...(before?.tools ?? {}), ...now.tools },
    models: { ...(before?.models ?? {}), ...now.models },
    options: { ...(before?.options ?? {}), ...now.options },
  };
}

const added = (before: readonly string[], now: readonly string[]): string[] => {
  const had = new Set(before);
  return now.filter((one) => !had.has(one));
};

/**
 * What is new since the start before: a version that changed, and what was
 * added. Nothing is new against no record (the first start), and a tool or
 * agency not read before is not reported piece by piece.
 */
export function toolkitChanges(
  before: ToolkitSnapshot | null,
  now: ToolkitSnapshot,
): ToolkitChange[] {
  if (!before) return [];
  const changes: ToolkitChange[] = [];
  for (const [provider, side] of Object.entries(now.tools)) {
    const was = before.tools[provider];
    if (!was) continue;
    if (side.version && was.version && side.version !== was.version) {
      changes.push({
        kind: "version",
        provider,
        from: was.version,
        to: side.version,
      });
    }
    const pairs = [
      ["tool", was.builtins, side.builtins],
      ["feature", was.supports, side.supports],
      ["mode", was.modes, side.modes],
    ] as const;
    for (const [kind, then, nowList] of pairs) {
      const names = added(then, nowList);
      if (names.length > 0) changes.push({ kind, provider, names });
    }
  }
  for (const [provider, listed] of Object.entries(now.options)) {
    const was = before.options[provider];
    if (!was) continue;
    const names = added(was, listed);
    if (names.length > 0) changes.push({ kind: "option", provider, names });
  }
  for (const [agency, listed] of Object.entries(now.models)) {
    const was = before.models[agency];
    if (!was) continue;
    for (const [model, efforts] of Object.entries(listed)) {
      const had = was[model];
      if (!had) {
        changes.push({ kind: "model", agency, model, efforts });
        continue;
      }
      const names = added(had, efforts);
      if (names.length > 0)
        changes.push({ kind: "effort", agency, model, names });
    }
  }
  return changes;
}

const PROVIDER_LABELS: Readonly<Record<string, string>> = {
  claude: "Claude Code",
  codex: "Codex",
};

const providerLabel = (provider: string): string =>
  PROVIDER_LABELS[provider] ?? provider;

/** The lines the owner reads, one per change. */
export function toolkitLines(
  changes: readonly ToolkitChange[],
  agencyLabel: (agency: string) => string,
): string[] {
  return changes.map((change) => {
    switch (change.kind) {
      case "version":
        return `${providerLabel(change.provider)} が ${change.from} から ${change.to} になりました`;
      case "tool":
        return `${providerLabel(change.provider)} の新しい道具: ${change.names.join("、")}`;
      case "feature":
        return `${providerLabel(change.provider)} で新しくできること: ${change.names.join("、")}`;
      case "option":
        return `${providerLabel(change.provider)} の新しいオプション: ${change.names.join("、")}`;
      case "mode":
        return `${providerLabel(change.provider)} の新しい権限の型: ${change.names.join("、")}`;
      case "model":
        return `${agencyLabel(change.agency)}の新しいモデル: ${change.model}${
          change.efforts.length > 0
            ? `（本気度 ${change.efforts.join("・")}）`
            : ""
        }`;
      case "effort":
        return `${agencyLabel(change.agency)}の ${change.model} に新しい本気度: ${change.names.join("・")}`;
    }
  });
}

/** Whether a stored value is a snapshot this module wrote. */
export function isToolkitSnapshot(value: unknown): value is ToolkitSnapshot {
  if (typeof value !== "object" || value === null) return false;
  const one = value as Record<string, unknown>;
  if (typeof one["at"] !== "string") return false;
  const tools = one["tools"];
  const models = one["models"];
  const options = one["options"];
  if (typeof tools !== "object" || tools === null) return false;
  if (typeof models !== "object" || models === null) return false;
  if (typeof options !== "object" || options === null) return false;
  const strings = (list: unknown): boolean =>
    Array.isArray(list) && list.every((item) => typeof item === "string");
  for (const side of Object.values(tools)) {
    if (typeof side !== "object" || side === null) return false;
    const s = side as Record<string, unknown>;
    if (typeof s["version"] !== "string") return false;
    if (!strings(s["supports"]) || !strings(s["builtins"])) return false;
    if (!strings(s["modes"])) return false;
  }
  for (const listed of Object.values(options)) {
    if (!strings(listed)) return false;
  }
  for (const listed of Object.values(models)) {
    if (typeof listed !== "object" || listed === null) return false;
    for (const efforts of Object.values(listed)) {
      if (!strings(efforts)) return false;
    }
  }
  return true;
}
