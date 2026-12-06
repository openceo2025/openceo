import {
  confirmedPostingRecords,
  isPostingProfile,
  postingMemoryView,
  type PostingProfile,
  type PostingRecord,
} from "./posting-memory.ts";
export interface PostingProfileVersion {
  readonly employeeId: string;
  readonly version: number;
  readonly profile: PostingProfile | null;
  readonly at: string;
}
export function accountExperience(input: {
  readonly account: string;
  readonly performers: readonly {
    id: string;
    name: string;
    profile: PostingProfile | null;
    records: readonly PostingRecord[];
  }[];
  readonly now: Date;
  readonly timeZone: string;
}): unknown {
  const performers = input.performers
    .map((person) => {
      const effective = confirmedPostingRecords(person.records);
      const posts = effective.filter(
        (one) => one.kind === "post" && one.account === input.account,
      );
      const ids = new Set(posts.map((one) => one.id));
      const scoped = effective.filter((one) =>
        one.kind === "post"
          ? ids.has(one.id)
          : one.kind === "dream"
            ? person.profile?.account === input.account
            : one.kind === "dream_retired"
              ? true
              : ids.has(one.postId),
      );
      const profile =
        person.profile?.account === input.account ? person.profile : null;
      const view = postingMemoryView({
        profile,
        records: scoped,
        now: input.now,
        timeZone: input.timeZone,
      });
      return { id: person.id, name: person.name, profile, view };
    })
    .filter((one) => one.profile !== null || one.view.counts.posts > 0);
  const kpis = new Set(
    performers.flatMap((one) => (one.profile ? [one.profile.kpi] : [])),
  );
  const posts = performers
    .flatMap((one) =>
      one.view.posts.map((post) => ({
        ...post,
        performer: one.id,
        name: one.name,
      })),
    )
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 12);
  const unique = new Set(
    posts.map((post) => post.url || `${post.performer}/${post.id}`),
  );
  return {
    schemaVersion: 1,
    account: input.account,
    at: input.now.toISOString(),
    kpiConflict: kpis.size > 1,
    kpis: [...kpis],
    provenanceMissing: performers
      .filter((one) => one.profile && !one.profile.ownerTurnId)
      .map((one) => one.id),
    performers: performers.map((one) => ({
      id: one.id,
      name: one.name,
      profile: one.profile,
      counts: one.view.counts,
      principles: one.view.principles,
      more: one.view.more,
      source: `read_posting_experience performer=${one.id}`,
    })),
    posts,
    shownUniquePublications: unique.size,
    note: "担当者ごとの正本を参照しています。直近最大12件。計測期間と根拠が異なる数字を合算せず、KPIの不一致は社長の方針で解決してください。",
  };
}

export function isPostingProfileVersion(
  value: unknown,
): value is PostingProfileVersion {
  if (!value || typeof value !== "object") return false;
  const one = value as Record<string, unknown>;
  return (
    typeof one["employeeId"] === "string" &&
    Number.isSafeInteger(one["version"]) &&
    Number(one["version"]) > 0 &&
    typeof one["at"] === "string" &&
    Number.isFinite(Date.parse(one["at"])) &&
    (one["profile"] === null || isPostingProfile(one["profile"]))
  );
}
