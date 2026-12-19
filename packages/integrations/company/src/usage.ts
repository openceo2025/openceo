/**
 * What the owner has left to spend, at a glance (CO-016, ADR 0061).
 *
 * Plans have windows (five hours, a week) and say how much of each is left;
 * APIs have money. Each figure says where it came from and how fresh it is,
 * because a number nobody confirmed must not look like one somebody did.
 *
 * Money is kept as integer micro-dollars (millionths of a US dollar), never a
 * float that drifts as it is added up (INV-008). Pure.
 */

export type ApiVendor = "anthropic" | "openai";

/** The owner's budget for one API, and what OpenCEO's employees spent since. */
export interface ApiBudget {
  readonly vendor: ApiVendor;
  readonly budgetMicroUsd: number;
  readonly spentMicroUsd: number;
  /** When the owner set the budget; spending counts from here. */
  readonly setAt: string;
}

/** One figure on the strip at the edge of the room. */
export interface UsageItem {
  readonly id: string;
  /** Short, for the strip: "Codex 5h". */
  readonly label: string;
  readonly kind: "window" | "money";
  /** 0–100 of what is left, or null when nobody knows. */
  readonly percentLeft: number | null;
  /** What to print beside the bar: "45%", "$33.63", "?". */
  readonly value: string;
  /** When the window starts again, ISO; empty when unknown or not a window. */
  readonly resetAt: string;
  /** True for a figure OpenCEO worked out rather than was told. */
  readonly estimated: boolean;
  /** One line for the owner on where this came from. */
  readonly note: string;
}

export interface UsageView {
  readonly items: readonly UsageItem[];
  readonly fetchedAt: string;
  /** Each employee's use since `employeesSince` (ADR 0161). */
  readonly employees?: readonly EmployeeUsage[];
  readonly employeesSince?: string;
  /** Each room's use, in a company of more than one (ADR 0179). */
  readonly rooms?: readonly RoomUsage[];
}

/** A provider figure as Mind Atlas's /api/provider-usage reports it. */
export interface ProviderMetric {
  readonly id: string;
  readonly available: boolean;
  readonly value?: number;
  readonly unit?: string;
  readonly displayValue?: string;
  readonly barPercent?: number;
  readonly resetAt?: string;
  readonly detail?: string;
  /** "allowed": the tool says there is room, without saying how much. */
  readonly status?: string;
  /** Where the figure came from; "claude-oauth-usage" is /usage's own (ADR 0087). */
  readonly source?: string;
}

/** Dollars as typed by a person ("120", "120.5", "$1,200.00") → micro-dollars. */
export function parseUsd(text: unknown): number | null {
  if (typeof text !== "string") return null;
  const clean = text
    .replace(/[\s$,，＄]/gu, "")
    .replace(/[０-９．]/gu, (one) =>
      String.fromCharCode(one.charCodeAt(0) - 0xfee0),
    );
  const match = /^(\d{1,7})(?:\.(\d{1,6}))?$/u.exec(clean);
  if (!match) return null;
  const whole = Number(match[1]);
  const fraction = Number((match[2] ?? "").padEnd(6, "0"));
  return whole * 1_000_000 + fraction;
}

/** Claude Code's reported cost in dollars → micro-dollars, or null. */
export function microUsdOf(cost: unknown): number | null {
  if (typeof cost !== "number" || !Number.isFinite(cost) || cost < 0)
    return null;
  return Math.round(cost * 1_000_000);
}

export function formatUsd(micro: number): string {
  const cents = Math.round(micro / 10_000);
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}$${String(Math.floor(abs / 100))}.${String(abs % 100).padStart(2, "0")}`;
}

/**
 * The strip, from Mind Atlas's provider figures and the owner's API budgets.
 * `now` decides whether a window has started again since it was reported.
 */
export function usageView(
  metrics: readonly ProviderMetric[] | null,
  budgets: readonly ApiBudget[],
  now: Date,
): UsageView {
  const byId = new Map((metrics ?? []).map((one) => [one.id, one]));
  const window = (id: string, label: string, source: string): UsageItem => {
    const metric = byId.get(id);
    const resetAt = metric?.resetAt ?? "";
    const reset = resetAt !== "" && Date.parse(resetAt) <= now.getTime();
    // Room, without a share (ADR 0085): Claude Code tells how much is used
    // only near its limit. Said as it is, not as a number nobody gave.
    if (
      metric?.available &&
      typeof metric.value !== "number" &&
      metric.status === "allowed" &&
      !reset
    ) {
      return {
        id,
        label,
        kind: "window",
        percentLeft: null,
        value: "余裕あり",
        resetAt,
        estimated: false,
        note: `${source}が「まだ使える」と知らせています。残りの割合は、残りが少なくなって警告が出るまで知らされません。`,
      };
    }
    if (!metric || !metric.available || typeof metric.value !== "number") {
      return {
        id,
        label,
        kind: "window",
        percentLeft: null,
        value: "?",
        resetAt: "",
        estimated: false,
        note:
          metrics === null
            ? "Mind Atlas のブリッジに届かないため、分かりません。"
            : `${source}からまだ知らされていません。`,
      };
    }
    if (reset) {
      // The window has started again since this was reported: full again,
      // as an estimate, rather than "?" (ADR 0080). Use outside OpenCEO
      // since then is not counted until the next report.
      return {
        id,
        label,
        kind: "window",
        percentLeft: 100,
        value: "100%",
        resetAt: "",
        estimated: true,
        note: `推定。前に知らされた枠は ${resetAt.slice(0, 16).replace("T", " ")}（UTC）に戻りました。そのあと OpenCEO の外で使った分は、次に${source}が知らせるまで入りません。`,
      };
    }
    const left = clamp(metric.value);
    return {
      id,
      label,
      kind: "window",
      percentLeft: left,
      value: `${String(Math.round(left))}%`,
      resetAt,
      estimated: false,
      note:
        metric.source === "claude-oauth-usage"
          ? "Claude Code の /usage と同じところから読んだ残り（1分ごと）。"
          : `${source}が知らせた残り。`,
    };
  };

  const items: UsageItem[] = [
    window("openai-rate-primary", "Codex 5h", "Codex "),
    window("openai-rate-secondary", "Codex 週", "Codex "),
    window(
      "claude-plan-five-hour",
      "Claude 5h",
      "Claude Code の作業中に Claude ",
    ),
    window(
      "claude-plan-seven-day",
      "Claude 週",
      "Claude Code の作業中に Claude ",
    ),
    apiItem("anthropic", "Claude API", budgets),
    apiItem("openai", "OpenAI API", budgets),
    deepSeek(byId.get("deepseek-balance"), metrics === null),
  ];
  return { items, fetchedAt: now.toISOString() };
}

function apiItem(
  vendor: ApiVendor,
  label: string,
  budgets: readonly ApiBudget[],
): UsageItem {
  const budget = budgets.find((one) => one.vendor === vendor);
  const id = `${vendor}-api`;
  if (!budget || budget.budgetMicroUsd <= 0) {
    return {
      id,
      label,
      kind: "money",
      percentLeft: null,
      value: "予算なし",
      resetAt: "",
      estimated: true,
      note: `${label} の残額を返す公式の仕組みはありません。予算を入れると、社員が使った分を引いた推定残額を出します。`,
    };
  }
  const left = budget.budgetMicroUsd - budget.spentMicroUsd;
  return {
    id,
    label,
    kind: "money",
    percentLeft: clamp((left / budget.budgetMicroUsd) * 100),
    value: formatUsd(left),
    resetAt: "",
    estimated: true,
    note: `推定。予算 ${formatUsd(budget.budgetMicroUsd)}（${budget.setAt.slice(0, 10)}）から、OpenCEO の社員が使った ${formatUsd(budget.spentMicroUsd)} を引いた額です。OpenCEO の外で使った分は入りません。`,
  };
}

function deepSeek(
  metric: ProviderMetric | undefined,
  unreachable: boolean,
): UsageItem {
  if (!metric || !metric.available || typeof metric.value !== "number") {
    return {
      id: "deepseek",
      label: "DeepSeek",
      kind: "money",
      percentLeft: null,
      value: "?",
      resetAt: "",
      estimated: false,
      note: unreachable
        ? "Mind Atlas のブリッジに届かないため、分かりません。"
        : "DeepSeek の残額を読めませんでした。",
    };
  }
  const unit = metric.unit === "CNY" ? "¥" : "$";
  return {
    id: "deepseek",
    label: "DeepSeek",
    kind: "money",
    // DeepSeek says what is left, not of how much: no bar to draw.
    percentLeft: null,
    value: `${unit}${metric.value.toFixed(2)}`,
    resetAt: "",
    estimated: false,
    note: "DeepSeek の公式の残額。",
  };
}

function clamp(value: number): number {
  return Math.max(0, Math.min(100, value));
}

/** How many days the owner's per-employee figures cover (ADR 0161). */
export const EMPLOYEE_USAGE_DAYS = 7;

/** One employee's use over the last days, as the 利用状況 lists it. */
export interface EmployeeUsage {
  readonly employeeId: string;
  readonly name: string;
  /** The agency's label: which contract it came out of. */
  readonly agency: string;
  readonly turns: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  /**
   * What the API charged for their runs, in micro-dollars, from the ledger;
   * null for an agency billed monthly or not at all (no per-token bill).
   */
  readonly spentMicroUsd: number | null;
}

/** A turn's measure, only the parts the per-employee figures read. */
export interface MeasuredTurn {
  readonly at: string;
  readonly employeeId: string;
  readonly runId: string | null;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
}

/** How much was used over a time: turns, and the tokens the tools reported. */
export interface UsedOver {
  readonly turns: number;
  readonly tokens: number;
}

/**
 * One room's use of the plans every room shares (CO-187, ADR 0179). A turn
 * counts where it was done, so somebody who moved takes none of it along.
 */
export interface RoomUsage {
  /** Null for rooms the owner has removed since. */
  readonly room: string | null;
  readonly name: string;
  /** Since midnight on the owner's clock. */
  readonly day: UsedOver;
  /** Over the same last days as `employees`. */
  readonly week: UsedOver;
}

/**
 * Each room's use since `day` and since `week`, in the owner's order, and
 * removed rooms last where they used any. Every turn measured is in exactly
 * one row, so the rows add up to the company's use. Pure.
 */
export function roomUsage(
  measures: readonly (MeasuredTurn & { readonly room?: string })[],
  rooms: readonly { readonly id: string; readonly name: string }[],
  defaultRoom: string,
  since: { readonly day: string; readonly week: string },
): RoomUsage[] {
  const known = new Set(rooms.map((one) => one.id));
  const over = (room: string | null, from: string): UsedOver => {
    const theirs = measures.filter((one) => {
      const at = one.room ?? defaultRoom;
      return one.at >= from && (known.has(at) ? at : null) === room;
    });
    return {
      turns: theirs.length,
      tokens: theirs.reduce(
        (sum, one) =>
          sum +
          Math.max(0, one.inputTokens ?? 0) +
          Math.max(0, one.outputTokens ?? 0),
        0,
      ),
    };
  };
  const rows = [...rooms, { id: null, name: "" }].map(
    ({ id, name }): RoomUsage => ({
      room: id,
      name,
      day: over(id, since.day),
      week: over(id, since.week),
    }),
  );
  return rows.filter((one) => one.room !== null || one.week.turns > 0);
}

/** A ledger charge, only the parts the per-employee figures read. */
export interface RunCharge {
  readonly reference: string;
  readonly microUsd: number;
}

/**
 * Each employee's turns, tokens and API charges since `since`, the busiest
 * first. Tokens are what the tools reported (turn measures); money is what
 * the ledger charged per run, never an estimate from tokens (INV-008). Pure.
 */
export function employeeUsage(
  measures: readonly MeasuredTurn[],
  charges: readonly RunCharge[],
  employees: readonly {
    readonly id: string;
    readonly name: string;
    readonly agencyLabel: string;
    readonly metered: boolean;
  }[],
  since: string,
): EmployeeUsage[] {
  const charged = new Map<string, number>();
  for (const one of charges) {
    const run = /^run:(.+):charge$/u.exec(one.reference)?.[1];
    if (run) charged.set(run, (charged.get(run) ?? 0) + one.microUsd);
  }
  const out: EmployeeUsage[] = [];
  for (const employee of employees) {
    const mine = measures.filter(
      (one) => one.employeeId === employee.id && one.at >= since,
    );
    if (mine.length === 0) continue;
    const sum = (pick: (one: MeasuredTurn) => number | null) =>
      mine.reduce((total, one) => total + Math.max(0, pick(one) ?? 0), 0);
    const runs = new Set(
      mine.map((one) => one.runId).filter((one): one is string => Boolean(one)),
    );
    out.push({
      employeeId: employee.id,
      name: employee.name,
      agency: employee.agencyLabel,
      turns: mine.length,
      inputTokens: sum((one) => one.inputTokens),
      outputTokens: sum((one) => one.outputTokens),
      spentMicroUsd: employee.metered
        ? [...runs].reduce((total, run) => total + (charged.get(run) ?? 0), 0)
        : null,
    });
  }
  return out.sort(
    (a, b) => b.inputTokens + b.outputTokens - (a.inputTokens + a.outputTokens),
  );
}
