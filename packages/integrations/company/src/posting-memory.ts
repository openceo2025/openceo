/**
 * An employee's posting experience, and the offline pass that turns it into
 * principles (ADR 0131).
 *
 * A post is recorded when it goes out: what it was, in which form, on which
 * topic, and at what time. Its numbers come later, when the account's owner
 * or the employee reads them, so the post and the measurement are separate
 * records. When enough new records have gathered, the employee reads its own
 * recent history back, once, and rewrites a short set of principles. The
 * records are never thrown away: the principles are a compressed view of
 * them, and an older post can still be read with `before`.
 *
 * This module is pure: it decides what is due, what a reading shows, and
 * what an employee's brief says about it. The files are the store's, the
 * tools are the service's. Nothing here allows, starts or publishes anything;
 * a record is never an approval.
 */

/** What an account is trying to move (the owner decides it, not the employee). */
export const POSTING_KPIS = ["impressions", "followers", "engagement"] as const;
export type PostingKpi = (typeof POSTING_KPIS)[number];

export const POSTING_KPI_LABELS: Record<PostingKpi, string> = {
  impressions: "インプレッション",
  followers: "フォロワー・ファン",
  engagement: "いいね・リポスト・返信",
};

export function isPostingKpi(value: unknown): value is PostingKpi {
  return (
    typeof value === "string" &&
    (POSTING_KPIS as readonly string[]).includes(value)
  );
}

/** How much text a record keeps. A reading stays small on purpose. */
export const POSTING_MEMORY_LIMITS = {
  account: 60,
  goal: 600,
  form: 60,
  /** The template's name and version, e.g. 記事テンプレA v3 (ADR 0181). */
  template: 60,
  /** How many templates a reading and a brief compare. */
  templates: 5,
  topic: 80,
  gist: 240,
  note: 300,
  evidence: 300,
  title: 200,
  body: 600,
  url: 500,
  principles: 7,
  principle: 200,
  tryNext: 3,
  dreamNote: 300,
  /** How many posts one reading shows (older ones with `before`). */
  readPosts: 12,
  /** A consolidation is due after this many posts not yet compressed. */
  dreamAfterPosts: 5,
  /** Or this long after the last one, when at least one post is new. */
  dreamAfterHours: 24,
  /** One successful consolidation per local day, for every employee. */
  dreamsPerDay: 1,
} as const;

/** The account and its KPI, as the owner decided them. */
export interface PostingProfile {
  readonly account: string;
  readonly kpi: PostingKpi;
  /** The owner's words for what the account should become. May be empty. */
  readonly goal: string;
  readonly setAt: string;
  /** Who recorded it: the employee id. */
  readonly setBy: string;
  readonly version?: number;
  readonly ownerTurnId?: string;
}

/** What an employee noted about a post after writing it. */
interface PostingNote {
  readonly kind: "note";
  readonly id: string;
  readonly seq: number;
  readonly at: string;
  readonly postId: string;
  readonly form: string;
  readonly topic: string;
  readonly gist: string;
  /** Which template, at which version, the post was made from (ADR 0181). */
  readonly template?: string;
}

/** One post that went out, recorded when it did. */
interface PostingPost {
  readonly kind: "post";
  readonly id: string;
  readonly seq: number;
  readonly at: string;
  readonly account: string;
  readonly destination: "x" | "note";
  readonly requestId: string;
  readonly title: string;
  readonly body: string;
  readonly url: string;
}

/** Numbers read later, at the time they were read. */
interface PostingResult {
  readonly kind: "result";
  readonly id: string;
  readonly seq: number;
  readonly at: string;
  readonly postId: string;
  readonly observedAt: string;
  readonly impressions?: number;
  readonly likes?: number;
  readonly reposts?: number;
  readonly replies?: number;
  /** How much the follower count moved (may be negative). */
  readonly followers?: number;
  readonly note: string;
  readonly evidence: string;
}

/** One offline pass: the principles that came out of the records. */
interface PostingDream {
  readonly kind: "dream";
  readonly id: string;
  readonly seq: number;
  readonly at: string;
  readonly by: string;
  readonly version: number;
  /** The newest record seq this pass read. */
  readonly through: number;
  /** How many records were newer than the previous pass. */
  readonly basedOn: number;
  readonly principles: readonly string[];
  readonly tryNext: readonly string[];
  readonly note: string;
  readonly sourceIds?: readonly string[];
  readonly sourceRead?: "explicit_batch" | "legacy_all_records";
}

interface PostingDreamRetired {
  readonly kind: "dream_retired";
  readonly id: string;
  readonly seq: number;
  readonly at: string;
  readonly dreamId: string;
  readonly by: string;
  readonly reason: string;
}

interface PostingConfirmation {
  readonly kind: "confirmation";
  readonly id: string;
  readonly seq: number;
  readonly at: string;
  readonly postId: string;
  readonly publicationId: string;
  readonly account: string;
  readonly url: string;
  readonly basis: string;
  readonly independentlyVerified: boolean;
}

export type PostingRecord =
  | PostingPost
  | PostingNote
  | PostingResult
  | PostingDream
  | PostingConfirmation
  | PostingDreamRetired;

export type PostingRecordDraft =
  | Omit<PostingPost, "seq">
  | Omit<PostingNote, "seq">
  | Omit<PostingResult, "seq">
  | Omit<PostingDream, "seq">
  | Omit<PostingConfirmation, "seq">
  | Omit<PostingDreamRetired, "seq">;

/** The numbers a result may carry; at least one is needed. */
export interface PostingFigures {
  readonly impressions?: number;
  readonly likes?: number;
  readonly reposts?: number;
  readonly replies?: number;
  readonly followers?: number;
}

export interface PostingDreamSummary {
  readonly version: number;
  readonly at: string;
  readonly through: number;
  readonly basedOn: number;
  readonly principles: readonly string[];
  readonly tryNext: readonly string[];
}

export interface PostingPostView {
  readonly verification?: {
    readonly basis: string;
    readonly independentlyVerified: boolean;
    readonly publicationId: string;
  };
  readonly id: string;
  /** The record's seq: pass the oldest one shown as `before` to read on. */
  readonly seq: number;
  readonly at: string;
  readonly destination: "x" | "note";
  readonly title: string;
  readonly body: string;
  readonly url: string;
  readonly form?: string;
  readonly topic?: string;
  readonly note?: string;
  readonly template?: string;
  readonly result?: PostingFigures & {
    readonly observedAt: string;
    readonly note: string;
    readonly evidence: string;
  };
}

/** One employee on the owner's dreaming screen (ADR 0131). */
export interface DreamingRow {
  readonly id: string;
  readonly name: string;
  /** Their name tag's title, or "". */
  readonly title: string;
  readonly account: string;
  /** Null until the account's KPI is recorded. */
  readonly kpi: PostingKpi | null;
  readonly goal: string;
  readonly principles: PostingDreamSummary | null;
  readonly counts: PostingMemoryView["counts"];
  /** Whether a consolidation is due before the next post. */
  readonly due: boolean;
  readonly dreamedToday: boolean;
  readonly lastDreamAt?: string;
}

/** The owner's dreaming screen: what each posting employee remembers. */
export interface DreamingView {
  readonly employees: readonly DreamingRow[];
  readonly timeZone: string;
  readonly at: string;
}

/** What a reading gives back: bounded, newest first. */
/** How the posts made from one template did, from their newest numbers. */
export interface PostingTemplateSummary {
  readonly template: string;
  readonly posts: number;
  /** Posts made from it with numbers read. */
  readonly measured: number;
  /** Averages over the measured posts that have the figure, rounded. */
  readonly impressions?: number;
  /** Likes, reposts and replies together. */
  readonly engagement?: number;
  readonly followers?: number;
}

export interface PostingMemoryView {
  readonly profile: PostingProfile | null;
  readonly principles: PostingDreamSummary | null;
  /** Whether the employee should consolidate before posting again. */
  readonly due: boolean;
  /** Whether today's one pass was already written. */
  readonly dreamedToday: boolean;
  readonly counts: {
    readonly posts: number;
    readonly notes: number;
    readonly results: number;
    readonly dreams: number;
    /** Posts not yet compressed by a pass. */
    readonly sinceDreamPosts: number;
    /** Posts with no numbers read yet. */
    readonly unmeasured: number;
  };
  /** Newest first, at most `readPosts`. */
  readonly posts: readonly PostingPostView[];
  /**
   * The templates the posts were made from, most used first, with how the
   * measured ones did (ADR 0181). Empty when no note names a template.
   */
  readonly templates: readonly PostingTemplateSummary[];
  /** Older posts not shown; read them again with `before`. */
  readonly more: number;
  readonly limits: typeof POSTING_MEMORY_LIMITS;
  /** What to do next, in one line, in the employee's words. */
  readonly next: string;
}

// ------------------------------------------------------------- validation

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function count(value: unknown): number | undefined {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= 1_000_000_000_000
    ? value
    : undefined;
}

function signed(value: unknown): number | undefined {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    Math.abs(value) <= 1_000_000_000_000
    ? value
    : undefined;
}

function stamp(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const at = Date.parse(value);
  return Number.isFinite(at) ? new Date(at).toISOString() : null;
}

function list(value: unknown, max: number, each: number): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((one) => text(one, each))
    .filter(Boolean)
    .slice(0, max);
}

/** What an employee records about its account: the name and the KPI. */
export function postingProfileFrom(
  args: Record<string, unknown>,
  at: string,
  by: string,
): { ok: true; profile: PostingProfile } | { ok: false; problem: string } {
  const account = text(args["account"], POSTING_MEMORY_LIMITS.account);
  const kpi = args["kpi"];
  const goal = text(args["goal"], POSTING_MEMORY_LIMITS.goal);
  if (!account) return { ok: false, problem: "アカウント名を書いてください。" };
  if (!isPostingKpi(kpi))
    return {
      ok: false,
      problem:
        "KPI は impressions（インプレッション）・followers（フォロワー）・engagement（いいね・RT・返信）のどれかです。KPI は社長が決めたもので、自分で選び直しません。",
    };
  return {
    ok: true,
    profile: { account, kpi, goal, setAt: at, setBy: by },
  };
}

export function isPostingProfile(value: unknown): value is PostingProfile {
  if (!value || typeof value !== "object") return false;
  const one = value as Record<string, unknown>;
  return (
    typeof one["account"] === "string" &&
    one["account"].length > 0 &&
    one["account"].length <= POSTING_MEMORY_LIMITS.account &&
    isPostingKpi(one["kpi"]) &&
    typeof one["goal"] === "string" &&
    one["goal"].length <= POSTING_MEMORY_LIMITS.goal &&
    stamp(one["setAt"]) !== null &&
    typeof one["setBy"] === "string" &&
    (one["version"] === undefined ||
      (Number.isSafeInteger(one["version"]) && Number(one["version"]) > 0)) &&
    (one["ownerTurnId"] === undefined ||
      (typeof one["ownerTurnId"] === "string" &&
        one["ownerTurnId"].length <= 200))
  );
}

/** A post written by the service when Publisher says it went out. */
export function postRecordFrom(input: {
  id: string;
  at: string;
  account: string;
  destination: "x" | "note";
  requestId: string;
  title: string;
  body: string;
  url: string;
}): Omit<PostingPost, "seq"> {
  return {
    kind: "post",
    id: text(input.id, 120),
    at: input.at,
    account: text(input.account, POSTING_MEMORY_LIMITS.account),
    destination: input.destination,
    requestId: text(input.requestId, 120),
    title: text(input.title, POSTING_MEMORY_LIMITS.title),
    body: text(input.body, POSTING_MEMORY_LIMITS.body),
    url: text(input.url, POSTING_MEMORY_LIMITS.url),
  };
}

/** A note about a post: how it was made, not how it did. */
export function noteRecordFrom(
  args: Record<string, unknown>,
  postId: string,
  at: string,
  id: string,
): Omit<PostingNote, "seq"> | null {
  const form = text(args["form"], POSTING_MEMORY_LIMITS.form);
  const topic = text(args["topic"], POSTING_MEMORY_LIMITS.topic);
  const gist = text(args["gist"], POSTING_MEMORY_LIMITS.gist);
  const template = text(args["template"], POSTING_MEMORY_LIMITS.template);
  if (!form && !topic && !gist && !template) return null;
  return {
    kind: "note",
    id,
    at,
    postId,
    form,
    topic,
    gist,
    ...(template ? { template } : {}),
  };
}

/** One reading of a post's numbers. */
export function resultRecordFrom(
  args: Record<string, unknown>,
  postId: string,
  at: string,
  id: string,
): Omit<PostingResult, "seq"> | null {
  const figures: PostingFigures = {};
  for (const key of [
    "impressions",
    "likes",
    "reposts",
    "replies",
    "followers",
  ] as const) {
    const value = key === "followers" ? signed(args[key]) : count(args[key]);
    if (value !== undefined) (figures as Record<string, number>)[key] = value;
  }
  if (Object.keys(figures).length === 0) return null;
  const observedAt = stamp(args["observed_at"]) ?? at;
  return {
    kind: "result",
    id,
    at,
    postId,
    observedAt,
    ...figures,
    note: text(args["note"], POSTING_MEMORY_LIMITS.note),
    evidence: text(args["evidence"], POSTING_MEMORY_LIMITS.evidence),
  };
}

/** The principles an employee wrote from its records. */
export function dreamRecordFrom(
  args: Record<string, unknown>,
  input: {
    at: string;
    by: string;
    version: number;
    through: number;
    basedOn: number;
    id: string;
  },
):
  | { ok: true; record: Omit<PostingDream, "seq"> }
  | { ok: false; problem: string } {
  const principles = list(
    args["principles"],
    POSTING_MEMORY_LIMITS.principles,
    POSTING_MEMORY_LIMITS.principle,
  );
  const tryNext = list(
    args["try_next"],
    POSTING_MEMORY_LIMITS.tryNext,
    POSTING_MEMORY_LIMITS.principle,
  );
  if (principles.length === 0)
    return {
      ok: false,
      problem:
        "principles に、記録から分かったことを1〜7つ書いてください（1つ200文字まで）。",
    };
  return {
    ok: true,
    record: {
      kind: "dream",
      id: input.id,
      at: input.at,
      by: input.by,
      version: input.version,
      through: input.through,
      basedOn: input.basedOn,
      principles,
      tryNext,
      note: text(args["note"], POSTING_MEMORY_LIMITS.dreamNote),
    },
  };
}

export function isPostingRecord(value: unknown): value is PostingRecord {
  if (!value || typeof value !== "object") return false;
  const one = value as Record<string, unknown>;
  const seq = one["seq"];
  if (
    typeof seq !== "number" ||
    !Number.isSafeInteger(seq) ||
    seq < 1 ||
    typeof one["id"] !== "string" ||
    one["id"].length === 0 ||
    stamp(one["at"]) === null
  )
    return false;
  switch (one["kind"]) {
    case "post":
      return (
        (one["destination"] === "x" || one["destination"] === "note") &&
        typeof one["account"] === "string" &&
        typeof one["requestId"] === "string" &&
        typeof one["title"] === "string" &&
        typeof one["body"] === "string" &&
        typeof one["url"] === "string"
      );
    case "dream_retired":
      return (
        typeof one["dreamId"] === "string" &&
        typeof one["by"] === "string" &&
        typeof one["reason"] === "string"
      );
    case "confirmation":
      return (
        typeof one["postId"] === "string" &&
        typeof one["publicationId"] === "string" &&
        typeof one["account"] === "string" &&
        typeof one["url"] === "string" &&
        typeof one["basis"] === "string" &&
        typeof one["independentlyVerified"] === "boolean"
      );
    case "note":
      return (
        typeof one["postId"] === "string" &&
        typeof one["form"] === "string" &&
        typeof one["topic"] === "string" &&
        typeof one["gist"] === "string" &&
        (one["template"] === undefined || typeof one["template"] === "string")
      );
    case "result":
      return (
        typeof one["postId"] === "string" &&
        stamp(one["observedAt"]) !== null &&
        typeof one["note"] === "string" &&
        typeof one["evidence"] === "string"
      );
    case "dream":
      return (
        typeof one["by"] === "string" &&
        Number.isSafeInteger(one["version"]) &&
        Number.isSafeInteger(one["through"]) &&
        Number.isSafeInteger(one["basedOn"]) &&
        Array.isArray(one["principles"]) &&
        Array.isArray(one["tryNext"]) &&
        typeof one["note"] === "string"
      );
    default:
      return false;
  }
}

// ----------------------------------------------------------------- reading

/** The local day a moment falls on, for the one-pass-a-day cap. */
export function localDay(at: string | Date, timeZone: string): string {
  const date = typeof at === "string" ? new Date(at) : at;
  try {
    return new Intl.DateTimeFormat("en-CA", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      timeZone,
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

function latest<T extends PostingRecord>(
  records: readonly PostingRecord[],
  kind: T["kind"],
): T | null {
  let found: T | null = null;
  for (const one of records) {
    if (one.kind === kind && (found === null || one.seq > found.seq))
      found = one as T;
  }
  return found;
}

/** Newest record seq, so the next one cannot collide after a short read. */
export function lastSeq(records: readonly PostingRecord[]): number {
  let last = 0;
  for (const one of records) if (one.seq > last) last = one.seq;
  return last;
}

function newestNote(
  notes: readonly PostingNote[],
  postId: string,
): PostingNote | null {
  let found: PostingNote | null = null;
  for (const one of notes) {
    if (one.postId !== postId) continue;
    if (
      found === null ||
      one.seq > found.seq ||
      (one.seq === found.seq && one.at >= found.at)
    )
      found = one;
  }
  return found;
}

function newestResult(
  results: readonly PostingResult[],
  postId: string,
): PostingResult | null {
  let found: PostingResult | null = null;
  for (const one of results) {
    if (one.postId !== postId) continue;
    if (
      found === null ||
      one.observedAt > found.observedAt ||
      (one.observedAt === found.observedAt && one.seq > found.seq)
    )
      found = one;
  }
  return found;
}

/** The last pass, in the shape the brief and the screen show. */
export function latestDream(
  records: readonly PostingRecord[],
): PostingDreamSummary | null {
  const retired = new Set(
    records
      .filter((one): one is PostingDreamRetired => one.kind === "dream_retired")
      .map((one) => one.dreamId),
  );
  const dream = latest<PostingDream>(
    records.filter((one) => !retired.has(one.id)),
    "dream",
  );

  return dream === null
    ? null
    : {
        version: dream.version,
        at: dream.at,
        through: dream.through,
        basedOn: dream.basedOn,
        principles: dream?.principles ?? [],
        tryNext: dream?.tryNext ?? [],
      };
}

/** Latest processed pass, including retired principles, for cursor/version accounting. */
export function latestPostingPass(records: readonly PostingRecord[]) {
  return latest<PostingDream>(records, "dream");
}

/** Whether the next post should wait for a consolidation first. */
export function dreamDue(input: {
  records: readonly PostingRecord[];
  now: Date;
  timeZone: string;
}): { due: boolean; dreamedToday: boolean; sinceDreamPosts: number } {
  const { records, now, timeZone } = input;
  const dream = latest<PostingDream>(records, "dream");
  const since = dream?.through ?? 0;
  const posts = records.filter(
    (one): one is PostingPost => one.kind === "post",
  );
  const sinceDreamPosts = posts.filter((one) => one.seq > since).length;
  const dreamedToday =
    dream !== null && localDay(dream.at, timeZone) === localDay(now, timeZone);
  if (dreamedToday || sinceDreamPosts === 0)
    return { due: false, dreamedToday, sinceDreamPosts };
  const dueByCount = sinceDreamPosts >= POSTING_MEMORY_LIMITS.dreamAfterPosts;
  const first = dream?.at ?? posts[0]?.at;
  const ageHours =
    first === undefined ? 0 : (now.getTime() - Date.parse(first)) / 3_600_000;
  const dueByTime =
    ageHours >= POSTING_MEMORY_LIMITS.dreamAfterHours && sinceDreamPosts >= 1;
  return { due: dueByCount || dueByTime, dreamedToday, sinceDreamPosts };
}

/** Apply append-only confirmations for reading, preserving the original stored post. */
export function confirmedPostingRecords(
  records: readonly PostingRecord[],
): PostingRecord[] {
  return records.map((record) => {
    if (record.kind !== "post") return record;
    const confirmation = records
      .filter(
        (one): one is PostingConfirmation =>
          one.kind === "confirmation" && one.postId === record.id,
      )
      .sort((a, b) => b.seq - a.seq)[0];
    return confirmation
      ? { ...record, account: confirmation.account, url: confirmation.url }
      : record;
  });
}

/** One bounded reading of the records, newest first. */
export function postingMemoryView(input: {
  profile: PostingProfile | null;
  records: readonly PostingRecord[];
  now: Date;
  timeZone: string;
  /** Read a page further back: only records with seq < before. */
  before?: number;
}): PostingMemoryView {
  const { profile, now, timeZone, before } = input;
  const records = confirmedPostingRecords(input.records);
  const posts = records
    .filter((one): one is PostingPost => one.kind === "post")
    .sort((a, b) => b.seq - a.seq);
  const notes = records.filter(
    (one): one is PostingNote => one.kind === "note",
  );
  const results = records.filter(
    (one): one is PostingResult => one.kind === "result",
  );
  const due = dreamDue({ records, now, timeZone });
  const shown = posts
    .filter((one) => before === undefined || one.seq < before)
    .slice(0, POSTING_MEMORY_LIMITS.readPosts);
  const views: PostingPostView[] = shown.map((post) => {
    const note = newestNote(notes, post.id);
    const result = newestResult(results, post.id);
    const confirmation = records
      .filter(
        (one): one is PostingConfirmation =>
          one.kind === "confirmation" && one.postId === post.id,
      )
      .sort((a, b) => b.seq - a.seq)[0];
    return {
      ...(confirmation
        ? {
            verification: {
              basis: confirmation.basis,
              independentlyVerified: confirmation.independentlyVerified,
              publicationId: confirmation.publicationId,
            },
          }
        : {}),
      id: post.id,
      seq: post.seq,
      at: post.at,
      destination: post.destination,
      title: post.title,
      body: post.body,
      url: post.url,
      ...(note ? { form: note.form, topic: note.topic, note: note.gist } : {}),
      ...(note?.template ? { template: note.template } : {}),
      ...(result
        ? {
            result: {
              ...(result.impressions !== undefined
                ? { impressions: result.impressions }
                : {}),
              ...(result.likes !== undefined ? { likes: result.likes } : {}),
              ...(result.reposts !== undefined
                ? { reposts: result.reposts }
                : {}),
              ...(result.replies !== undefined
                ? { replies: result.replies }
                : {}),
              ...(result.followers !== undefined
                ? { followers: result.followers }
                : {}),
              observedAt: result.observedAt,
              note: result.note,
              evidence: result.evidence,
            },
          }
        : {}),
    };
  });
  const measured = new Set(results.map((one) => one.postId));
  const next =
    profile === null
      ? "アカウント名と KPI がまだありません。note_posting_kpi で、社長が決めたアカウント名・KPI・狙いを記録してください。"
      : due.due
        ? "整理の時期です。この記録を読み、write_posting_principles で原則を書き直してから次の投稿に進んでください。"
        : latestDream(records) === null
          ? `まだ原則はありません。記録が${String(POSTING_MEMORY_LIMITS.dreamAfterPosts)}件たまるか1日たつと整理です。それまでは KPI に沿って投稿し、note_post_experience と record_post_result で記録してください。`
          : "いまの原則のまま投稿してください。投稿したら note_post_experience、数字が分かったら record_post_result で記録します。";
  return {
    profile,
    principles: latestDream(records),
    due: due.due,
    dreamedToday: due.dreamedToday,
    counts: {
      posts: posts.length,
      notes: notes.length,
      results: results.length,
      dreams: records.filter((one) => one.kind === "dream").length,
      sinceDreamPosts: due.sinceDreamPosts,
      unmeasured: posts.filter((one) => !measured.has(one.id)).length,
    },
    posts: views,
    templates: templateSummaries(posts, notes, results),
    more: Math.max(
      0,
      posts.filter((one) => before === undefined || one.seq < before).length -
        views.length,
    ),
    limits: POSTING_MEMORY_LIMITS,
    next,
  };
}

/**
 * How the posts made from each template did (ADR 0181): the template each
 * post's newest note names, and the newest numbers read for it. Most used
 * first, at most `templates` of them. A post whose note names no template is
 * not counted, so the old records read as before.
 */
/** One template in a brief's line: name, posts, and the averages read. */
function templateLine(one: PostingTemplateSummary): string {
  const figures = [
    one.impressions !== undefined ? `インプ${String(one.impressions)}` : "",
    one.engagement !== undefined ? `反応${String(one.engagement)}` : "",
    one.followers !== undefined ? `フォロワー${String(one.followers)}` : "",
  ].filter(Boolean);
  return `${one.template} ${String(one.posts)}件${
    figures.length > 0 ? `（${figures.join("・")}）` : "（未計測）"
  }`;
}

function templateSummaries(
  posts: readonly PostingPost[],
  notes: readonly PostingNote[],
  results: readonly PostingResult[],
): PostingTemplateSummary[] {
  const kept = new Map<
    string,
    { posts: number; measured: number; sums: Record<string, number[]> }
  >();
  for (const post of posts) {
    const note = newestNote(notes, post.id);
    const template = note?.template;
    if (!template) continue;
    const one = kept.get(template) ?? { posts: 0, measured: 0, sums: {} };
    one.posts += 1;
    const result = newestResult(results, post.id);
    if (result) {
      one.measured += 1;
      const engagement =
        result.likes === undefined &&
        result.reposts === undefined &&
        result.replies === undefined
          ? undefined
          : (result.likes ?? 0) + (result.reposts ?? 0) + (result.replies ?? 0);
      for (const [key, value] of [
        ["impressions", result.impressions],
        ["engagement", engagement],
        ["followers", result.followers],
      ] as const) {
        if (value === undefined) continue;
        (one.sums[key] ??= []).push(value);
      }
    }
    kept.set(template, one);
  }
  const mean = (values: number[] | undefined): number | undefined =>
    values && values.length > 0
      ? Math.round(values.reduce((a, b) => a + b, 0) / values.length)
      : undefined;
  return [...kept.entries()]
    .sort((a, b) => b[1].posts - a[1].posts || a[0].localeCompare(b[0]))
    .slice(0, POSTING_MEMORY_LIMITS.templates)
    .map(([template, one]) => {
      const impressions = mean(one.sums["impressions"]);
      const engagement = mean(one.sums["engagement"]);
      const followers = mean(one.sums["followers"]);
      return {
        template,
        posts: one.posts,
        measured: one.measured,
        ...(impressions !== undefined ? { impressions } : {}),
        ...(engagement !== undefined ? { engagement } : {}),
        ...(followers !== undefined ? { followers } : {}),
      };
    });
}

/**
 * The lines an employee's brief carries: the KPI, the current principles,
 * and whether a consolidation is due. Nothing when the employee keeps no
 * posting experience, so every other brief is unchanged (ADR 0113).
 */
export function postingMemoryBrief(input: {
  profile: PostingProfile | null;
  records: readonly PostingRecord[];
  now: Date;
  timeZone: string;
}): string[] {
  const { profile, records, now, timeZone } = input;
  if (profile === null && records.length === 0) return [];
  const dream = latestDream(records);
  const due = dreamDue({ records, now, timeZone });
  const lines = ["# 発信の経験（dreaming・ADR 0131）"];
  if (profile === null) {
    lines.push(
      "- アカウント名と KPI がまだ記録されていません。note_posting_kpi で、社長が決めたアカウント名・KPI・狙いを記録してください。KPI は自分で決めません。",
    );
  } else {
    lines.push(
      `- アカウント: ${profile.account}／KPI: ${POSTING_KPI_LABELS[profile.kpi]}`,
    );
    if (profile.goal) lines.push(`- KPI の狙い（社長の言葉）: ${profile.goal}`);
  }
  if (dream) {
    lines.push(
      `- いまの原則（v${String(dream.version)}、${dream.at}、${String(dream.basedOn)}件の記録から）:`,
    );
    for (const one of dream.principles) lines.push(`  - ${one}`);
    if (dream.tryNext.length > 0) {
      lines.push("- 次に試すこと:");
      for (const one of dream.tryNext) lines.push(`  - ${one}`);
    }
  } else {
    lines.push(
      `- まだ原則はありません。記録が${String(POSTING_MEMORY_LIMITS.dreamAfterPosts)}件たまるか1日たつと、read_posting_experience で読み返し、write_posting_principles でまとめます。`,
    );
  }
  const reading = postingMemoryView({
    profile,
    records,
    now,
    timeZone,
  });
  const counts = reading.counts;
  lines.push(
    `- 記録: 投稿${String(counts.posts)}件・計測待ち${String(counts.unmeasured)}件・前回の整理から${String(counts.sinceDreamPosts)}件。`,
  );
  const templates = reading.templates;
  if (templates.length > 0)
    lines.push(
      `- テンプレートごと（計測した投稿の平均）: ${templates.map(templateLine).join("／")}`,
    );
  if (due.dreamedToday) {
    lines.push(
      "- 今日はもう整理しました。きょうは原則を書き足さず、いまの原則で投稿してください。",
    );
  } else if (due.due) {
    lines.push(
      "- 整理の時期です。投稿の前に read_posting_learning_batch で未読の先頭を読み（1回）、read_after・read_through・source_idsを添えて write_posting_principles で原則を書き直してください（1回）。整理が失敗しても、いまの原則のまま投稿を続けてください。",
    );
  }
  lines.push(
    "- 投稿したら note_post_experience（型・題材・要点、テンプレートを使ったらその名前と版）で記録します。数字が分かったら record_post_result（インプレッション・いいね・RT・返信・フォロワー増）で、見た時刻と根拠を添えて記録します。投稿の記録は Publisher が出したときに自動で残ります。",
  );
  return lines;
}
