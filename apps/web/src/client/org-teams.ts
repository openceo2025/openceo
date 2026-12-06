import type { Team, TeamDraft } from "@openceo/integration-company";

/**
 * Changes to the teams on the owner's screen (ADR 0111), before they are
 * saved. A leader is always a member: making somebody a leader puts them in
 * the team, and taking somebody out of it takes away their lead. The server
 * checks all of it again. Pure.
 */

export function draftsOf(teams: readonly Team[]): TeamDraft[] {
  return teams.map((one) => ({ ...one }));
}

export function addTeam(
  drafts: readonly TeamDraft[],
  name: string,
): TeamDraft[] {
  return [...drafts, { name, about: "", members: [], leaders: [] }];
}

/** A name not taken yet: 「新しいチーム」, then 「新しいチーム 2」. */
export function freshName(drafts: readonly TeamDraft[]): string {
  const base = "新しいチーム";
  const taken = new Set(drafts.map((one) => one.name));
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base} ${String(n)}`)) n += 1;
  return `${base} ${String(n)}`;
}

export function changeTeam(
  drafts: readonly TeamDraft[],
  index: number,
  patch: Partial<Pick<TeamDraft, "name" | "about">>,
): TeamDraft[] {
  return drafts.map((one, i) => (i === index ? { ...one, ...patch } : one));
}

export function removeTeam(
  drafts: readonly TeamDraft[],
  index: number,
): TeamDraft[] {
  return drafts.filter((_, i) => i !== index);
}

/** In the team or out of it; out of it is not leading it either. */
export function setMember(
  drafts: readonly TeamDraft[],
  index: number,
  person: string,
  on: boolean,
): TeamDraft[] {
  return drafts.map((one, i) => {
    if (i !== index) return one;
    return on
      ? {
          ...one,
          members: one.members.includes(person)
            ? one.members
            : [...one.members, person],
        }
      : {
          ...one,
          members: one.members.filter((id) => id !== person),
          leaders: one.leaders.filter((id) => id !== person),
        };
  });
}

/** Leading the team, or not; leading it puts them in it. */
export function setLeader(
  drafts: readonly TeamDraft[],
  index: number,
  person: string,
  on: boolean,
): TeamDraft[] {
  return drafts.map((one, i) => {
    if (i !== index) return one;
    if (!on) {
      return { ...one, leaders: one.leaders.filter((id) => id !== person) };
    }
    return {
      ...one,
      members: one.members.includes(person)
        ? one.members
        : [...one.members, person],
      leaders: one.leaders.includes(person)
        ? one.leaders
        : [...one.leaders, person],
    };
  });
}

/** Whether the drafts say the same as the teams they were made from. */
export function sameTeams(
  drafts: readonly TeamDraft[],
  teams: readonly Team[],
): boolean {
  return (
    JSON.stringify(drafts.map(comparable)) ===
    JSON.stringify(teams.map(comparable))
  );
}

function comparable(one: TeamDraft): unknown {
  return [one.id ?? "", one.name, one.about, one.members, one.leaders];
}
