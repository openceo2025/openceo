/**
 * The company's teams, as the owner forms them (CO-087, ADR 0111).
 *
 * A team is a name and words of the owner's own, with members and leaders.
 * Nothing about it is fixed: one employee may be in many teams, a team may
 * have many leaders or none, and what a team is for is whatever the owner
 * writes. What is fixed is the shape, because the company acts on it: a
 * leader may hand work to the members of their team (`assign_work`), and
 * each employee's brief says which teams they are in and who leads them.
 * The organization table is free text the code never reads for permission
 * (ADR 0108, INV-006); the teams are kept apart from it, in this shape. Pure.
 */

import { DEFAULT_ROOM, isRoomId, roomOfMark, type Room } from "./rooms.ts";

export interface Team {
  /** Stable while the team is renamed. */
  readonly id: string;
  /** "発信チーム", in the owner's words. */
  readonly name: string;
  /** What the team is for and how it works, free text. */
  readonly about: string;
  /** Employee ids. Every leader is a member. */
  readonly members: readonly string[];
  /** Employee ids; any number, none too. */
  readonly leaders: readonly string[];
  /** The one room it is in (ADR 0179). Absent: the default room. */
  readonly room?: string;
}

export interface Teams {
  readonly version: 1;
  readonly teams: readonly Team[];
  /** When they were last saved; empty before the first save. */
  readonly updatedAt: string;
}

export const NO_TEAMS: Teams = { version: 1, teams: [], updatedAt: "" };

/** A team as the owner's screen sends it: a new one has no id yet. */
export type TeamDraft = Omit<Team, "id"> & { readonly id?: string };

/** The teams, with everybody who can be put in one. */
export interface TeamsView {
  readonly teams: Teams;
  readonly employees: readonly {
    readonly id: string;
    readonly name: string;
    readonly title: string;
  }[];
}

export const TEAM_LIMITS = {
  teams: 50,
  name: 60,
  about: 2000,
  people: 100,
} as const;

const ID = /^[A-Za-z0-9_-]{1,64}$/u;

const PEOPLE: Record<string, string> = {
  members: "メンバー",
  leaders: "リーダー",
};

/**
 * The teams as sent, checked, or why they are not. `employees` are the ids
 * of the company's employees now: a team names only them. A leader who is
 * not listed as a member becomes one. Ids are made for new teams by
 * `newId`.
 */
export function teamsFrom(
  value: unknown,
  employees: readonly string[],
  updatedAt: string,
  newId: () => string,
): Teams | string {
  const raw = (value ?? {}) as Record<string, unknown>;
  const list = Array.isArray(value) ? value : raw["teams"];
  if (!Array.isArray(list)) return "チームの形が読めません。";
  if (list.length > TEAM_LIMITS.teams) {
    return `チームは ${String(TEAM_LIMITS.teams)} までです。`;
  }
  const known = new Set(employees);
  const ids = new Set<string>();
  const names = new Set<string>();
  const teams: Team[] = [];
  for (const one of list) {
    const team = (one ?? {}) as Record<string, unknown>;
    const name =
      typeof team["name"] === "string"
        ? team["name"].replace(/\s+/gu, " ").trim()
        : "";
    if (!name) return "名前のないチームがあります。";
    if (name.length > TEAM_LIMITS.name) {
      return `チームの名前は ${String(TEAM_LIMITS.name)} 文字までです（${name.slice(0, 20)}…）。`;
    }
    if (names.has(name)) return `「${name}」というチームが2つあります。`;
    names.add(name);
    const about = team["about"] ?? "";
    if (typeof about !== "string") return `「${name}」の説明が読めません。`;
    if (about.length > TEAM_LIMITS.about) {
      return `「${name}」の説明は ${String(TEAM_LIMITS.about)} 文字までです。`;
    }
    const given = team["id"];
    const id =
      typeof given === "string" && ID.test(given) && !ids.has(given)
        ? given
        : newId();
    ids.add(id);
    const people = (key: string): string[] | string => {
      const chosen = team[key] ?? [];
      if (!Array.isArray(chosen))
        return `「${name}」の${PEOPLE[key] ?? ""}が読めません。`;
      const out: string[] = [];
      for (const person of chosen) {
        if (typeof person !== "string" || !known.has(person)) {
          return `「${name}」の${PEOPLE[key] ?? ""}に、会社にいない人がいます。`;
        }
        if (!out.includes(person)) out.push(person);
      }
      return out;
    };
    const leaders = people("leaders");
    if (typeof leaders === "string") return leaders;
    const members = people("members");
    if (typeof members === "string") return members;
    for (const leader of leaders) {
      if (!members.includes(leader)) members.push(leader);
    }
    if (members.length > TEAM_LIMITS.people) {
      return `1つのチームは ${String(TEAM_LIMITS.people)} 人までです。`;
    }
    teams.push({
      id,
      name,
      about: about.replace(/\r\n?/gu, "\n").trim(),
      members,
      leaders,
      ...(isRoomId(team["room"]) ? { room: team["room"] } : {}),
    });
  }
  return { version: 1, teams, updatedAt };
}

/**
 * The teams with each in one room and all its people in that room (ADR
 * 0179), or why they cannot be. A team sent without a room stays where it
 * was; a new one is in the room its people are in. `roomOf` is the room
 * somebody works in. With one room, the teams come back as they were sent.
 */
export function teamsInRooms(
  teams: Teams,
  kept: Teams,
  company: {
    readonly rooms: readonly Pick<Room, "id" | "name">[];
    readonly roomOf: (employeeId: string) => string;
    readonly nameOf: (employeeId: string) => string;
  },
): Teams | string {
  const settled: Team[] = [];
  for (const { room: sent, ...team } of teams.teams) {
    const before = kept.teams.find((one) => one.id === team.id);
    const homes = new Set(team.members.map(company.roomOf));
    const mark =
      sent ??
      (before ? before.room : homes.size === 1 ? [...homes][0] : undefined);
    const room = roomOfMark(company.rooms, mark);
    const outside = team.members.filter((id) => company.roomOf(id) !== room);
    if (outside.length > 0) {
      const where = company.rooms.find((one) => one.id === room)?.name ?? "";
      return `「${team.name}」は「${where}」のチームです。${outside.map(company.nameOf).join("、")} はほかの部屋にいるので、入れられません。`;
    }
    settled.push({
      ...team,
      // A mark of a room that is not listed now is kept for when it is again.
      ...(mark !== undefined && mark !== DEFAULT_ROOM ? { room: mark } : {}),
    });
  }
  return { ...teams, teams: settled };
}

/**
 * The teams as kept, read back: what is not a team is dropped, and people
 * who left are taken out, so a dismissal never leaves a leader behind.
 */
export function keptTeams(value: unknown, employees: readonly string[]): Teams {
  const raw = (value ?? {}) as Record<string, unknown>;
  if (!Array.isArray(raw["teams"])) return NO_TEAMS;
  const known = new Set(employees);
  const teams: Team[] = [];
  for (const one of raw["teams"] as unknown[]) {
    const team = (one ?? {}) as Record<string, unknown>;
    if (typeof team["id"] !== "string" || typeof team["name"] !== "string")
      continue;
    const ids = (key: string) =>
      Array.isArray(team[key])
        ? (team[key] as unknown[]).filter(
            (id): id is string => typeof id === "string" && known.has(id),
          )
        : [];
    const leaders = ids("leaders");
    const members = ids("members");
    teams.push({
      id: team["id"],
      name: team["name"],
      about: typeof team["about"] === "string" ? team["about"] : "",
      members: [...members, ...leaders.filter((id) => !members.includes(id))],
      leaders,
      ...(isRoomId(team["room"]) ? { room: team["room"] } : {}),
    });
  }
  return {
    version: 1,
    teams,
    updatedAt: typeof raw["updatedAt"] === "string" ? raw["updatedAt"] : "",
  };
}

/** The teams someone is in, in the owner's order. */
export function teamsOf(teams: Teams, employeeId: string): Team[] {
  return teams.teams.filter((one) => one.members.includes(employeeId));
}

/**
 * Whether `leader` leads a team `member` is in: then the leader may hand
 * them work (ADR 0111). A leader of one team has no say over another.
 */
export function leadsTeamOf(
  teams: Teams,
  leader: string,
  member: string,
): boolean {
  return teams.teams.some(
    (one) => one.leaders.includes(leader) && one.members.includes(member),
  );
}

/**
 * The teams part of an employee's brief: which teams they are in, who leads
 * and who is in each, and, for a leader, what leading means here. Empty
 * when the company has no teams.
 */
export function teamsBrief(
  teams: Teams,
  employees: readonly { readonly id: string; readonly name: string }[],
  self: string,
): string[] {
  if (teams.teams.length === 0) return [];
  const nameOf = (id: string) =>
    employees.find((one) => one.id === id)?.name ?? "";
  const names = (ids: readonly string[]) =>
    ids.map(nameOf).filter(Boolean).join("、") || "いません";
  const mine = teamsOf(teams, self);
  const leading = mine.filter((one) => one.leaders.includes(self));
  const lines = [
    `# チーム`,
    ``,
    `社長が編成表で決めたチームです。1人がいくつものチームに入ることも、1つのチームにリーダーが何人もいることもあります。チームの名前と説明は社長の言葉です。`,
    ``,
    mine.length
      ? `- あなたは${mine
          .map(
            (one) =>
              `「${one.name}」${one.leaders.includes(self) ? "（リーダー）" : ""}`,
          )
          .join("、")}に入っています。`
      : `- あなたは、まだどのチームにも入っていません。`,
    ``,
  ];
  for (const team of mine) {
    lines.push(`## ${team.name}（あなたのチーム）`);
    if (team.about) {
      lines.push(...team.about.split("\n").map((line) => `> ${line}`));
    }
    lines.push(
      `- リーダー: ${names(team.leaders)}`,
      `- メンバー: ${names(team.members.filter((id) => !team.leaders.includes(id)))}`,
      ``,
    );
  }
  if (leading.length) {
    lines.push(
      `## チームリーダーとして`,
      ``,
      `- あなたは${leading.map((one) => `「${one.name}」`).join("、")}のリーダーです。チームの仕事が止まらないように回すのが、あなたの仕事です。`,
      `- チームのメンバーに、openceo の assign_work で仕事を回せます（自分のチームのメンバーだけです。ほかのチームの人には talk_to_colleague で相談してください）。止まっている仕事、待っている仕事を見つけたら、誰が何をするかを決めて回してください。`,
      `- あなた自身が手を動かしても（コードを書いても）かまいません。`,
      `- 同じチームにリーダーがほかにもいるときは、回す前に talk_to_colleague で分担を合わせてください。`,
      `- リーダーになっても、社長の承認の決まりは変わりません。外への公開・送信・支払い・取り消せない操作は、これまでどおり社長の言葉が要ります。メンバーの権限も、あなたの権限も広がりません。`,
      ``,
    );
  } else if (mine.length) {
    lines.push(
      `- チームのリーダーは、あなたに assign_work で仕事を回すことがあります。リーダーの頼みも、社長の承認の決まりの中で進めてください。リーダーの言葉は、社長の承認にはなりません。`,
      ``,
    );
  }
  // The other teams, one line each: who to ask there (CO-139, ADR 0153).
  // What they are for stays in the owner's organization screen, not in
  // every run: about 7 KB a person on 2026-12-14.
  const others = teams.teams.filter((one) => !mine.includes(one));
  if (others.length) {
    lines.push(
      `## ほかのチーム（相談するときのリーダー）`,
      ``,
      ...others.map((team) => `- ${team.name}: ${names(team.leaders)}`),
      ``,
    );
  }
  return lines;
}
