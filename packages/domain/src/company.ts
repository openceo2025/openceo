/**
 * The company's people: who an employee is, who pays for them, and which
 * tools they may use.
 *
 * An employee is one continuing memory with a name and a look the owner gave
 * them. Who pays for them is their agency (派遣元) — a monthly plan or an API
 * contract — and the agency decides which tools they may pick up. A tool is
 * never who somebody is: Claude Code or Codex is something an employee uses,
 * and the same employee keeps their memory when their tool or model changes.
 *
 * Nothing here knows about a process, a file or a network. Whether a tool can
 * actually be reached on this machine is a separate question, answered by the
 * integration that talks to it; this module only says what is allowed.
 */

/** Where the money for an employee goes. */
export const AGENCY_KINDS = [
  "anthropic-plan",
  "anthropic-api",
  "openai-plan",
  "openai-api",
  "deepseek-api",
  "glm-api",
  "local-lmstudio",
  "local-llamacpp",
  "chatgpt-dot",
  "claude-duet",
] as const;
export type AgencyKind = (typeof AGENCY_KINDS)[number];

/** What an employee can work with. */
export const TOOL_KINDS = ["claude-code", "codex", "outside"] as const;
export type ToolKind = (typeof TOOL_KINDS)[number];

export function isOutside(tool: ToolKind): boolean {
  return tool === "outside";
}

export type Vendor = "anthropic" | "openai" | "deepseek" | "glm" | "local";
/** `none`: a model running on this PC costs nothing but electricity. */
export type Billing = "monthly" | "metered" | "none";

export interface AgencyDefinition {
  readonly kind: AgencyKind;
  readonly label: string;
  readonly vendor: Vendor;
  readonly billing: Billing;
  /**
   * The tools an employee paid from this agency may use, first choice first.
   *
   * This is the owner's rule, not a list of what happens to be installed: an
   * employee paid by OpenAI does not use Claude Code, and an employee paid by
   * DeepSeek may, because DeepSeek serves an Anthropic-compatible endpoint.
   */
  readonly tools: readonly ToolKind[];
}

export const AGENCIES: readonly AgencyDefinition[] = [
  {
    kind: "anthropic-plan",
    label: "Anthropic（月額プラン）",
    vendor: "anthropic",
    billing: "monthly",
    tools: ["claude-code"],
  },
  {
    kind: "anthropic-api",
    label: "Anthropic（API）",
    vendor: "anthropic",
    billing: "metered",
    tools: ["claude-code"],
  },
  {
    kind: "openai-plan",
    label: "OpenAI（月額プラン）",
    vendor: "openai",
    billing: "monthly",
    tools: ["codex"],
  },
  {
    kind: "openai-api",
    label: "OpenAI（API）",
    vendor: "openai",
    billing: "metered",
    tools: ["codex"],
  },
  {
    kind: "deepseek-api",
    label: "DeepSeek（API）",
    vendor: "deepseek",
    billing: "metered",
    tools: ["claude-code"],
  },
  {
    kind: "glm-api",
    label: "GLM（API）",
    vendor: "glm",
    billing: "metered",
    tools: ["claude-code"],
  },
  // A model on this PC (ADR 0121). LM Studio and llama.cpp's llama-server
  // both answer Anthropic's messages API, so Claude Code talks to them the
  // way it talks to DeepSeek.
  {
    kind: "local-lmstudio",
    label: "このPC（LM Studio）",
    vendor: "local",
    billing: "none",
    tools: ["claude-code"],
  },
  {
    kind: "local-llamacpp",
    label: "このPC（llama.cpp）",
    vendor: "local",
    billing: "none",
    tools: ["claude-code"],
  },
  {
    kind: "chatgpt-dot",
    label: "外の社員（ChatGPT dot）",
    vendor: "openai",
    billing: "monthly",
    tools: ["outside"],
  },
  {
    kind: "claude-duet",
    label: "外の社員（Claude Duet）",
    vendor: "anthropic",
    billing: "monthly",
    tools: ["outside"],
  },
];

/**
 * Where a model on this PC answers (ADR 0121): LM Studio's and llama-server's
 * own default ports. The owner can move them; see the company service.
 */
export const LOCAL_MODEL_SERVERS: Readonly<
  Partial<Record<AgencyKind, string>>
> = {
  "local-lmstudio": "http://127.0.0.1:1234",
  "local-llamacpp": "http://127.0.0.1:8080",
};

/** Whether this agency is a model on this PC rather than a company's. */
export function isLocalAgency(kind: AgencyKind): boolean {
  return agencyOf(kind).vendor === "local";
}

export const TOOL_LABELS: Readonly<Record<ToolKind, string>> = {
  "claude-code": "Claude Code",
  codex: "Codex",
  outside: "外の社員",
};

export function isAgencyKind(value: unknown): value is AgencyKind {
  return (
    typeof value === "string" &&
    (AGENCY_KINDS as readonly string[]).includes(value)
  );
}

export function isToolKind(value: unknown): value is ToolKind {
  return (
    typeof value === "string" &&
    (TOOL_KINDS as readonly string[]).includes(value)
  );
}

export function agencyOf(kind: AgencyKind): AgencyDefinition {
  const found = AGENCIES.find((agency) => agency.kind === kind);
  if (!found) throw new Error(`Unknown agency: ${kind}`);
  return found;
}

/** Whether an employee paid from `agency` may use `tool`. */
export function toolAllowed(agency: AgencyKind, tool: ToolKind): boolean {
  return agencyOf(agency).tools.includes(tool);
}

/** An employee, as the company keeps them. */
export interface HiredEmployee {
  readonly mailbox?: string;
  readonly id: string;
  /** The name the owner gave them. */
  readonly name: string;
  /** Which look they arrived with: a cast id, for the office to draw. */
  readonly look: string;
  readonly agency: AgencyKind;
  readonly tool: ToolKind;
  /** Empty means the agency's own default model. */
  readonly model: string;
  /** Empty means the tool's default. A dial, never a second person. */
  readonly effort: string;
  readonly hiredAt: string;
  /** The room they work in (ADR 0179). Absent: the company's default room. */
  readonly room?: string;
}

export const NAME_LIMIT = 20;

/** Trims a name and says whether it can be used, without guessing a fix. */
export function cleanName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.trim().replace(/\s+/gu, " ");
  if (name.length === 0 || [...name].length > NAME_LIMIT) return null;
  return name;
}

/** Somebody the owner may hire: a name and a look, and nothing else yet. */
export interface Candidate {
  readonly name: string;
  readonly look: string;
}

/** Names candidates are drawn from. None of them is somebody in the town. */
export const CANDIDATE_NAMES: readonly string[] = [
  "ソラ",
  "ユイ",
  "カイ",
  "アオイ",
  "レン",
  "ヒナ",
  "トワ",
  "ミツキ",
  "コハル",
  "イツキ",
  "ナオ",
  "サクラ",
  "リク",
  "ツムギ",
  "ハヤテ",
  "マドカ",
  "ユズ",
  "シオン",
  "ケイ",
  "ルカ",
];

/**
 * Draws candidates to meet.
 *
 * `random` is passed in so the same draw can be replayed in a test. Names the
 * company already uses are skipped, so two employees never share a name by
 * accident; the owner can still choose a duplicate on purpose by renaming.
 */
export function drawCandidates(input: {
  readonly random: () => number;
  readonly looks: readonly string[];
  readonly count: number;
  readonly taken?: readonly string[];
}): Candidate[] {
  const taken = new Set(input.taken ?? []);
  const names = shuffle(
    CANDIDATE_NAMES.filter((name) => !taken.has(name)),
    input.random,
  );
  const looks = shuffle([...input.looks], input.random);
  const count = Math.max(0, Math.min(input.count, names.length, looks.length));
  const drawn: Candidate[] = [];
  for (let index = 0; index < count; index += 1) {
    const name = names[index];
    const look = looks[index];
    if (name !== undefined && look !== undefined) drawn.push({ name, look });
  }
  return drawn;
}

function shuffle<T>(items: readonly T[], random: () => number): T[] {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    const here = copy[index];
    const there = copy[other];
    if (here === undefined || there === undefined) continue;
    copy[index] = there;
    copy[other] = here;
  }
  return copy;
}

/** What an employee is doing, as the office shows it. */
export const EMPLOYEE_STATES = [
  "idle",
  "thinking",
  "responding",
  "using_tool",
  "unavailable",
  "failed",
] as const;
export type EmployeeState = (typeof EMPLOYEE_STATES)[number];

/** One entry in an employee's memory. */
export interface MemoryEntry {
  readonly turnId?: string;
  readonly at: string;
  /**
   * `owner` is what the owner said; `self` is what the employee answered;
   * `colleague` is what another employee said to them, named in `from`.
   */
  readonly kind: "owner" | "self" | "note" | "colleague";
  readonly text: string;
  /** Who said it, for a `colleague` entry: that employee's name. */
  readonly from?: string;
}

/** Token counts for one employee. Null means nobody reported it. */
export interface TokenTotals {
  readonly runs: number;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly totalTokens: number | null;
  /**
   * Runs that reported nothing that could be counted (ADR 0112): their use
   * is unknown, not zero. Absent in totals kept before it was counted.
   */
  readonly unmeasured?: number;
}

export const NO_TOKENS: TokenTotals = {
  runs: 0,
  inputTokens: null,
  outputTokens: null,
  totalTokens: null,
};

/** Adds one run's counts to a total, keeping "unknown" distinct from zero. */
export function addTokens(
  total: TokenTotals,
  run: {
    readonly inputTokens: number | null;
    readonly outputTokens: number | null;
    readonly totalTokens: number | null;
  },
): TokenTotals {
  const plus = (a: number | null, b: number | null): number | null =>
    a === null && b === null ? null : (a ?? 0) + (b ?? 0);
  const unmeasured =
    (total.unmeasured ?? 0) +
    (run.inputTokens === null &&
    run.outputTokens === null &&
    run.totalTokens === null
      ? 1
      : 0);
  return {
    runs: total.runs + 1,
    inputTokens: plus(total.inputTokens, run.inputTokens),
    outputTokens: plus(total.outputTokens, run.outputTokens),
    totalTokens: plus(total.totalTokens, run.totalTokens),
    ...(unmeasured > 0 ? { unmeasured } : {}),
  };
}
