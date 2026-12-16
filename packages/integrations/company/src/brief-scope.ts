/**
 * What of the company an employee's brief and tools carry (CO-139, ADR 0153).
 * Pure.
 *
 * Every brief carried all of the company's practices, every team, the
 * Publisher paragraph and every colleague tool: about 54 KB a person on
 * 2026-12-14, a third of it practices for work most never do (R10, X, note,
 * YouTube, Roblox, the GPU). The rules here say, in words a test can hold,
 * which of it reaches whom:
 *
 * - A practice is about the topics its own words name (TOPIC_WORDS). One that
 *   names none is for everybody. One that names some goes to an employee
 *   whose reach has one of them.
 * - An employee's reach is read from what the owner and they wrote of their
 *   work: their role, their teams, their duties, their schedules, and their
 *   posting level. A sentence every team shares (the company's standing
 *   rules, like "R10/PC操作は…") says nothing about one person's work and is
 *   not read. The secretary routes everything, so has every topic. A leader
 *   is not given their members' topics: the work they hand on carries its
 *   own (below), and a member in two teams would bring one team's rules to
 *   the other's leader.
 * - A work run adds the topics of its project and of what it was asked to do,
 *   so the rules for that work are there when the work is.
 *
 * Leaving a rule out of a brief takes no authority away and gives none: the
 * practices are still all in `list_practices`, and approvals, posting levels
 * and the server's checks stay where they are.
 */

export type BriefTopic =
  "r10" | "x" | "note" | "youtube" | "roblox" | "gpu" | "publisher";

export const BRIEF_TOPICS: readonly BriefTopic[] = [
  "r10",
  "x",
  "note",
  "youtube",
  "roblox",
  "gpu",
  "publisher",
];

/**
 * The words that put a text on a topic. Broad on purpose: a rule given to
 * somebody who does not need it costs a few hundred bytes, a rule missing
 * where the work is costs a mistake.
 */
export const TOPIC_WORDS: Readonly<Record<BriefTopic, RegExp>> = {
  r10: /r10/iu,
  // X the service: a lone capital X, its addresses, or its words.
  x: /(?<![A-Za-z0-9_])X(?![A-Za-z0-9_])|x\.com|twitter|ツイート/u,
  note: /(?<![A-Za-z0-9_])note(?![A-Za-z0-9_])|note\.com/iu,
  youtube: /youtube|shorts|ショート動画|ユーチューブ/iu,
  roblox: /roblox|ロブロックス|luau|rojo|\.rbxlx?|publish-place/iu,
  gpu: /gpu|comfyui|nvidia-smi|画像生成|見出し画像|トップ絵/iu,
  // Its own name only: "投稿" and "発信" are in rules about not posting too
  // ("テーマや投稿…を勝手に作らない"). Posting itself comes from the
  // posting level, and a run asked to post says so (RUN_POSTING).
  publisher: /publisher|publicher/iu,
};

/** In the words a work run was asked: posting work, even unnamed. */
const RUN_POSTING = /投稿|発信|公開して/u;

/** What the posting level lets somebody do reaches all of posting. */
const POSTING: readonly BriefTopic[] = [
  "publisher",
  "r10",
  "x",
  "note",
  "youtube",
];

export function topicsOf(text: string): Set<BriefTopic> {
  const found = new Set<BriefTopic>();
  for (const topic of BRIEF_TOPICS) {
    if (TOPIC_WORDS[topic].test(text)) found.add(topic);
  }
  return found;
}

export interface BriefReach {
  /** The secretary: every topic, and the tools that change the company. */
  readonly secretary: boolean;
  /** Leads a team: the tools that change the company. */
  readonly leader: boolean;
  readonly topics: ReadonlySet<BriefTopic>;
}

export interface ReachSource {
  readonly organization: {
    readonly secretary?: string | null;
    readonly roles: Readonly<
      Record<string, { readonly title: string; readonly mission: string }>
    >;
  };
  readonly teams: readonly {
    readonly name: string;
    readonly about: string;
    readonly members: readonly string[];
    readonly leaders: readonly string[];
  }[];
  /** Their posting level: anything but "forbidden" posts. */
  readonly postingLevels: Readonly<Record<string, string | undefined>>;
  /** What they do again and again (ADR 0098), by employee. */
  readonly duties: Readonly<
    Record<
      string,
      readonly {
        readonly duty: string;
        readonly project: string;
        readonly where: string;
      }[]
    >
  >;
  readonly schedules: readonly {
    readonly employeeId: string;
    readonly text: string;
    /** The project's name, when the schedule starts work in one. */
    readonly project?: string;
  }[];
}

/** One work run: its project and the words it was asked. */
export interface RunScope {
  readonly project: string;
  readonly folder: string;
  readonly said: string;
  /** Asked by Publisher (a post to write or send): posting work. */
  readonly publisher?: boolean;
}

/**
 * The lines two or more teams share: the company's standing rules, written
 * into every team, so not a clue to anybody's own work.
 */
export function sharedLines(teams: ReachSource["teams"]): Set<string> {
  const seen = new Map<string, number>();
  for (const team of teams) {
    for (const line of new Set(linesOf(team.about))) {
      seen.set(line, (seen.get(line) ?? 0) + 1);
    }
  }
  return new Set([...seen].filter(([, n]) => n >= 2).map(([line]) => line));
}

function linesOf(text: string): string[] {
  return text
    .split(/\n/u)
    .map((line) => line.trim())
    .filter(Boolean);
}

/** A secretary by the owner's choice (ADR 0066) or by the title (ADR 0080). */
export function isSecretary(source: ReachSource, self: string): boolean {
  return (
    source.organization.secretary === self ||
    (source.organization.roles[self]?.title ?? "").startsWith("秘書")
  );
}

export function isLeader(source: ReachSource, self: string): boolean {
  return source.teams.some((team) => team.leaders.includes(self));
}

/** The topics of one person's own work, without their members'. */
function ownTopics(
  source: ReachSource,
  self: string,
  shared: ReadonlySet<string>,
): Set<BriefTopic> {
  const said = (text: string) =>
    linesOf(text)
      .map((line) => line.replace(/^[^：:\n]{1,30}チーム[：:]/u, ""))
      .filter((line) => !shared.has(line))
      .join("\n");
  const role = source.organization.roles[self];
  const texts = [
    role?.title ?? "",
    said(role?.mission ?? ""),
    ...source.teams
      .filter((team) => team.members.includes(self))
      .flatMap((team) => [team.name, said(team.about)]),
    ...(source.duties[self] ?? []).flatMap((one) => [
      one.duty,
      one.project,
      one.where,
    ]),
    ...source.schedules
      .filter((one) => one.employeeId === self)
      .flatMap((one) => [one.text, one.project ?? ""]),
  ];
  const topics = topicsOf(texts.join("\n"));
  const level = source.postingLevels[self];
  if (level && level !== "forbidden") for (const t of POSTING) topics.add(t);
  return topics;
}

export function reachOf(
  source: ReachSource,
  self: string,
  run?: RunScope,
): BriefReach {
  const secretary = isSecretary(source, self);
  const shared = sharedLines(source.teams);
  const topics = secretary
    ? new Set(BRIEF_TOPICS)
    : ownTopics(source, self, shared);
  if (run) {
    for (const t of topicsOf(`${run.project}\n${run.folder}\n${run.said}`))
      topics.add(t);
    if (run.publisher || RUN_POSTING.test(run.said)) topics.add("publisher");
  }
  return { secretary, leader: isLeader(source, self), topics };
}

/** Whether a practice's words put it in this reach. */
export function practiceReaches(text: string, reach: BriefReach): boolean {
  const topics = topicsOf(text);
  if (topics.size === 0) return true;
  for (const t of topics) if (reach.topics.has(t)) return true;
  return false;
}

/**
 * The tools that change the company's shape: projects, roles, the
 * organization table and teams. Only the secretary and team leaders are
 * offered them (ADR 0153). `assign_work` is not one: everybody gives work to
 * themselves with it, and only the secretary, a boss or a leader may give it
 * to a colleague, as before.
 */
export const COMPANY_SHAPE_TOOLS: ReadonlySet<string> = new Set([
  "add_project",
  "create_project",
  "assign_project",
  "set_role",
  "edit_org_table",
  "set_team",
  "hire_colleague",
]);

/** Publisher's tools and the posting records: for posting work only. */
export const PUBLISHER_TOOLS: ReadonlySet<string> = new Set([
  "publisher_intake_request",
  "publisher_review_request",
  "publisher_list_requests",
  "publisher_get_request",
  "publisher_claim_request",
  "publisher_submit_draft",
  "publisher_publish",
  "publisher_block_request",
  "publisher_reconcile_publication",
  "publisher_record_observation",
  "note_posting_kpi",
  "read_posting_experience",
  "note_post_experience",
  "record_post_result",
  "write_posting_principles",
  "retire_posting_principles",
  "read_posting_learning_batch",
  "read_account_posting_experience",
]);

/** The colleague tools this reach is not offered, as the MCP server reads them. */
export function toolsOff(reach: BriefReach): string[] {
  return [
    ...(reach.secretary || reach.leader ? [] : [...COMPANY_SHAPE_TOOLS]),
    ...(reach.topics.has("publisher") ? [] : [...PUBLISHER_TOOLS]),
  ];
}
