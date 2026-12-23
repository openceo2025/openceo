/**
 * The owner's improvement screen (ADR 0181): the three loops the company runs
 * to get better, read side by side.
 *
 * 1. The tools: the version each agent tool reported at the last start
 *    (ADR 0163), and the trials of newer models (tool-trials.ts).
 * 2. The content: for each posting employee, the templates its posts came
 *    from and how they did, and what it means to try next (ADR 0131).
 * 3. The aims: each account, its KPI and the owner's words for it, and who
 *    posts for it.
 *
 * Read-only and pure: the service gathers the records, and nothing here
 * changes a model, a template, a KPI or an account.
 */

import type { PostingKpi, PostingTemplateSummary } from "./posting-memory.ts";
import type { ToolkitSnapshot } from "./toolkit.ts";
import type { ToolTrialsView } from "./tool-trials.ts";

export interface ImprovementToolRow {
  readonly provider: string;
  readonly version: string;
}

export interface ImprovementContentRow {
  readonly id: string;
  readonly name: string;
  readonly title: string;
  readonly account: string;
  readonly kpi: PostingKpi | null;
  /** The version of the principles in use, or null before the first pass. */
  readonly principlesVersion: number | null;
  readonly principlesAt: string | null;
  readonly tryNext: readonly string[];
  readonly templates: readonly PostingTemplateSummary[];
  readonly posts: number;
  readonly unmeasured: number;
}

export interface ImprovementAccountRow {
  readonly account: string;
  /** Null until a KPI is recorded; several when the posters disagree. */
  readonly kpis: readonly PostingKpi[];
  readonly goal: string;
  /** Who posts for it, by name. */
  readonly people: readonly string[];
  readonly posts: number;
}

export interface ImprovementView {
  readonly tools: {
    /** When the last start read them, or null before the first. */
    readonly at: string | null;
    readonly rows: readonly ImprovementToolRow[];
  };
  readonly trials: ToolTrialsView;
  readonly content: readonly ImprovementContentRow[];
  readonly accounts: readonly ImprovementAccountRow[];
  readonly at: string;
  readonly timeZone: string;
}

export function improvementView(input: {
  toolkit: ToolkitSnapshot | null;
  trials: ToolTrialsView;
  content: readonly (ImprovementContentRow & { readonly goal: string })[];
  at: string;
  timeZone: string;
}): ImprovementView {
  const rows: ImprovementToolRow[] = Object.entries(input.toolkit?.tools ?? {})
    .map(([provider, tool]) => ({ provider, version: tool.version }))
    .sort((a, b) => a.provider.localeCompare(b.provider));
  const accounts = new Map<
    string,
    { kpis: Set<PostingKpi>; goal: string; people: string[]; posts: number }
  >();
  for (const one of input.content) {
    if (!one.account) continue;
    const kept = accounts.get(one.account) ?? {
      kpis: new Set<PostingKpi>(),
      goal: "",
      people: [],
      posts: 0,
    };
    if (one.kpi) kept.kpis.add(one.kpi);
    if (!kept.goal && one.goal) kept.goal = one.goal;
    kept.people.push(one.name);
    kept.posts += one.posts;
    accounts.set(one.account, kept);
  }
  return {
    tools: { at: input.toolkit?.at ?? null, rows },
    trials: input.trials,
    content: input.content.map((one) => ({
      id: one.id,
      name: one.name,
      title: one.title,
      account: one.account,
      kpi: one.kpi,
      principlesVersion: one.principlesVersion,
      principlesAt: one.principlesAt,
      tryNext: one.tryNext,
      templates: one.templates,
      posts: one.posts,
      unmeasured: one.unmeasured,
    })),
    accounts: [...accounts.entries()]
      .map(([account, one]) => ({
        account,
        kpis: [...one.kpis].sort(),
        goal: one.goal,
        people: one.people,
        posts: one.posts,
      }))
      .sort((a, b) => b.posts - a.posts || a.account.localeCompare(b.account)),
    at: input.at,
    timeZone: input.timeZone,
  };
}
