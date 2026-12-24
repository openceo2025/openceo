import type { TurnSource } from "./answer-inbox.ts";
import {
  NO_TOKENS,
  addTokens,
  type HiredEmployee,
  type MemoryEntry,
  type TokenTotals,
} from "@openceo/domain";

import type { WorkState } from "./work-state.ts";
import type { ConversationMode, TurnMeasure } from "./conversation-mode.ts";
import type { TurnView } from "./types.ts";
import type { RunTokens, ThreadTotals } from "./run-usage.ts";
import {
  DEFAULT_ATTENTION,
  type AttentionSettings,
} from "./attention-channels.ts";
import { NO_IMPROVEMENTS, type Improvements } from "./improvement.ts";
import {
  postTransaction,
  utcTimestamp,
  type DraftTransaction,
  type PostedTransaction,
} from "@openceo/domain";
import type { LogEntry } from "./conversation.ts";
import type { Project } from "./work.ts";
import type { Page } from "./pages.ts";
import { NO_FOUNDATIONS, type Foundations } from "./foundations.ts";
import type { Duty } from "./duties.ts";
import {
  NO_ORGANIZATION,
  type Organization,
  type Role,
} from "./organization.ts";
import type { OrgTable } from "./org-table.ts";
import {
  DEFAULT_ROOM,
  roomMark,
  type RoomsFile,
  type SavedRooms,
} from "./rooms.ts";
import { lastRoomRow } from "./limits.ts";
import { NO_TEAMS, keptTeams, type Teams } from "./teams.ts";
import { allocateTeamColours, type TeamColourSlots } from "./team-colours.ts";
import type { PostingLevelRecord } from "./permissions.ts";
import {
  lastSeq,
  type PostingProfile,
  type PostingRecord,
  type PostingRecordDraft,
} from "./posting-memory.ts";
import type { ArtifactSetting } from "./room-settings.ts";
import type { ToolTrial, ToolTrialDraft } from "./tool-trials.ts";
import {
  isIfLate,
  isRepeat,
  isTimeZone,
  type IfLate,
  type Repeat,
} from "./schedule-repeat.ts";

/**
 * Where the company keeps its records, as the service needs them.
 *
 * `CompanyStore` keeps them as files on the owner's machine (ADR 0049).
 * `MemoryRecords` keeps them in memory, for the phone preview that runs with no
 * server at all (CO-005). The service cannot tell the two apart, which is what
 * lets the preview run the same hiring and talking code the room runs.
 */

export interface CompanyRecord {
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
}

/**
 * The provider conversation an employee is in.
 *
 * Kept with the agency and tool it was opened under: a conversation opened on
 * one contract is never resumed on another, because that would carry one
 * contract's context into another's bill.
 */
export interface SessionRecord {
  readonly provider: "claude" | "codex";
  readonly agency: string;
  readonly tool: string;
  readonly threadId: string;
  readonly sessionId: string;
  readonly at: string;
  /**
   * The session has grown large enough that continuing it costs more than
   * starting again with the brief (ADR 0074). The next conversation is new.
   */
  readonly heavy?: boolean;
  /**
   * What each model call read at the run that began the session, so the
   * `grown` conversation mode can tell how much it has grown (ADR 0129).
   */
  readonly base?: number;
  /**
   * A Codex thread's totals when its last run ended, so the next run that
   * continues it counts only its own (ADR 0112).
   */
  readonly usage?: ThreadTotals;
}

/**
 * What one run used, kept apart from the employee's totals so a change can
 * be measured before and after (ADR 0112). Counts only: no prompt, no reply.
 */
export interface RunUsageRecord extends RunTokens {
  readonly at: string;
  readonly runId: string;
  readonly turnId: string;
  /** What the run was for; a conversation is the only one that continues. */
  readonly purpose: "conversation" | "work" | "post" | "notice" | "system";
  readonly provider: "claude" | "codex";
  readonly session: "new" | "resume";
  /** The room it was used in (ADR 0179). Absent: the default room. */
  readonly room?: string;
}

/**
 * How much an employee may do without asking, in work (ADR 0078):
 * `careful` asks about every change, `standard` lets the tool's own safe
 * automatic mode decide, `trusted` asks about nothing.
 */
export type AccessLevel = "careful" | "standard" | "trusted";
export const ACCESS_LEVELS: readonly AccessLevel[] = [
  "careful",
  "standard",
  "trusted",
];
export const DEFAULT_ACCESS: AccessLevel = "standard";

/**
 * Why somebody is asleep: a plan window ran out (ADR 0074, 0090).
 *
 * Kept rather than recomputed from one look at the provider figures, so a
 * minute when Mind Atlas cannot say what is left does not wake them, and a
 * window that is still empty at its reset time puts them back to bed rather
 * than letting them wake, fail, and sleep again.
 */
export interface RestNote {
  /** The provider window that ran out, as the metric id. */
  readonly window: string;
  /** When it comes back, ISO; empty when nobody knows. */
  readonly until: string;
  /** When the sleep began. */
  readonly at: string;
  /** How many times, after `until`, the window could not be confirmed. */
  readonly checks: number;
  /** `until` is the time the limit's own notice gave (ADR 0211). */
  readonly known?: boolean;
  /** The model the limit stopped: another one may work now (ADR 0211). */
  readonly model?: string;
}

/** Something said to somebody busy, to be said when they are free. */
export interface QueuedMessage {
  readonly source?: TurnSource;
  readonly id: string;
  /** The employee it is for. */
  readonly to: string;
  /** `owner`, or the colleague who said it. */
  readonly from: string;
  readonly text: string;
  readonly at: string;
  /** Said as work in this project, not as a conversation (ADR 0096). */
  readonly workProjectId?: string;
  /** The owner's words that work had, its approval (ADR 0098). */
  readonly granted?: {
    readonly said: string;
    readonly at: string;
    /** The owner's own turn the words came from (ADR 0100). */
    readonly turnId?: string;
  };
  /** Carries on a turn the plan's limit stopped (ADR 0110). */
  readonly resume?: Resume;
  /** Who hears how it ended, besides whom it answers (ADR 0104). */
  readonly reportTo?: string;
}

/**
 * OpenCEO carries on a turn the plan's limit stopped (ADR 0110): which turn,
 * how many times so far, and who was to hear how it ended.
 */
export interface Resume {
  readonly turnId: string;
  readonly tries: number;
  readonly reportTo?: string;
}

/** A resume as kept in a file, or nothing if it is not one. */
export function resumeOf(value: unknown): Resume | undefined {
  const one = (value ?? {}) as Record<string, unknown>;
  if (
    typeof one["turnId"] !== "string" ||
    typeof one["tries"] !== "number" ||
    !Number.isInteger(one["tries"]) ||
    one["tries"] < 1
  )
    return undefined;
  return {
    turnId: one["turnId"],
    tries: one["tries"],
    ...(typeof one["reportTo"] === "string"
      ? { reportTo: one["reportTo"] }
      : {}),
  };
}

/** The owner's words as kept in a file, or nothing if they are not that. */
export function grantOf(
  value: unknown,
):
  | { readonly said: string; readonly at: string; readonly turnId?: string }
  | undefined {
  const one = (value ?? {}) as Record<string, unknown>;
  return typeof one["said"] === "string" && typeof one["at"] === "string"
    ? {
        said: one["said"],
        at: one["at"],
        ...(typeof one["turnId"] === "string" ? { turnId: one["turnId"] } : {}),
      }
    : undefined;
}

export function isQueuedMessage(value: unknown): value is QueuedMessage {
  const one = (value ?? {}) as Record<string, unknown>;
  return (
    typeof one["id"] === "string" &&
    typeof one["to"] === "string" &&
    typeof one["from"] === "string" &&
    typeof one["text"] === "string" &&
    typeof one["at"] === "string"
  );
}

/** What the owner set for the company (ADR 0086). */
export interface CompanySettings {
  /** Where new projects are made, as a full path; absent for "where the others are". */
  readonly projectsRoot?: string;
  /**
   * Since when OpenCEO presses 許可する on every request for the owner
   * (ADR 0147); absent while it is off. Only the owner sets it.
   */
  readonly autoApproveSince?: string;
  /**
   * Rooms' worth added below the first (ADR 0149); absent for none. Each is
   * twenty rows more of the same width, and fifty more desks.
   */
  readonly roomExtra?: number;
  /**
   * Since when a restart of OpenCEO is booked for the moment everybody's
   * hands stop (ADR 0150); absent when none is. Only the owner books it.
   */
  readonly restartReservedAt?: string;
}

/** Something an employee will be told at a time (ADR 0085). */
export interface Schedule {
  readonly id: string;
  readonly employeeId: string;
  /** When, in UTC ISO; for a repeat, the next time it comes round. */
  readonly at: string;
  readonly text: string;
  /** Who set it: the employee's own id, or `owner`. */
  readonly by: string;
  readonly createdAt: string;
  /** Said again and again (ADR 0109); absent for once. */
  readonly repeat?: Repeat;
  /** The clock a repeat's times of day are on. */
  readonly timeZone?: string;
  /** Started as work in this project, as assign_work would (ADR 0109). */
  readonly projectId?: string;
  /** The owner's words the work carries, its approval (ADR 0098). */
  readonly granted?: {
    readonly said: string;
    readonly at: string;
    readonly turnId?: string;
  };
  /**
   * OpenCEO set it to carry on a turn the plan's limit stopped, when the
   * plan comes back (ADR 0110). Said as OpenCEO's words, never the owner's.
   */
  readonly resume?: Resume;
  /** Stopped, and by whom: kept, not said, until started again. */
  readonly pausedBy?: string;
  /** When it last came round. */
  readonly lastAt?: string;
  /**
   * What a repeat does when its time passed while it could not run
   * (ADR 0164); absent for the way before.
   */
  readonly ifLate?: IfLate;
  /** How many times a one-off could not be started so far (ADR 0212). */
  readonly starts?: number;
}

export function isSchedule(value: unknown): value is Schedule {
  const one = (value ?? {}) as Record<string, unknown>;
  return (
    ["id", "employeeId", "at", "text", "by", "createdAt"].every(
      (key) => typeof one[key] === "string",
    ) &&
    (one["repeat"] === undefined || isRepeat(one["repeat"])) &&
    (one["timeZone"] === undefined || isTimeZone(one["timeZone"])) &&
    ["projectId", "pausedBy", "lastAt"].every(
      (key) => one[key] === undefined || typeof one[key] === "string",
    ) &&
    (one["granted"] === undefined || grantOf(one["granted"]) !== undefined) &&
    (one["resume"] === undefined || resumeOf(one["resume"]) !== undefined) &&
    (one["ifLate"] === undefined || isIfLate(one["ifLate"])) &&
    (one["starts"] === undefined ||
      (Number.isInteger(one["starts"]) && Number(one["starts"]) >= 0))
  );
}

/** One employee working on one project (ADR 0080). */
export interface Assignment {
  readonly projectId: string;
  readonly employeeId: string;
}

export function isAssignment(value: unknown): value is Assignment {
  const one = (value ?? {}) as Record<string, unknown>;
  return (
    typeof one["projectId"] === "string" &&
    typeof one["employeeId"] === "string"
  );
}

/**
 * Where the owner moved furniture to, by the piece's key (`shelf-docs`,
 * `bed#2`) and the tile it now stands on. Only what was moved is here.
 */
export type RoomLayout = Readonly<
  Record<string, { readonly x: number; readonly y: number }>
>;

/** The key of somebody's seat, before their id (ADR 0088). */
export const SEAT_KEY = "seat:";

/**
 * A key the office gives a piece of furniture, and a tile inside the room:
 * the room as long as `extra` rooms added make it (ADR 0149).
 */
export function isLayoutMove(key: string, value: unknown, extra = 0): boolean {
  const at = (value ?? {}) as Record<string, unknown>;
  const within = (n: unknown, last: number) =>
    typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= last;
  // A piece (`shelf-docs`, `bed#2`), or somebody's seat (`seat:<their id>`, ADR 0088).
  const piece = /^[a-z][a-z-]{0,30}(?:#\d{1,2})?$/u.test(key);
  const seat = /^seat:[0-9a-f-]{36}$/u.test(key);
  return (
    (piece || seat) &&
    within(at["x"], 18) &&
    within(at["y"], lastRoomRow(extra))
  );
}

/**
 * The layout with only the seats of the people still here (ADR 0174): a
 * seat (`seat:<id>`) saved for somebody who has since gone is no longer
 * anybody's, so nothing reads it. The pieces of furniture are kept as they are.
 */
export function layoutOfPresent(
  layout: RoomLayout,
  present: ReadonlySet<string>,
): RoomLayout {
  return Object.fromEntries(
    Object.entries(layout).filter(
      ([key]) => !key.startsWith("seat:") || present.has(key.slice(5)),
    ),
  );
}

/** The notebook last seen open, to notice another one taking its place. */
export interface AtlasBaseline {
  readonly rootId: string;
  readonly title: string;
  readonly nodeCount: number;
  readonly at: string;
}

/** The company-wide records kept whole by name (ADR 0153). */
export type RecordName =
  | "outside-requests"
  | "conversations"
  | "handoffs"
  | "decisions"
  | "digests"
  | "autonomy"
  | "routines"
  | "account-holds"
  | "toolkit"
  | "sorting"
  | "hires";

/** Telling whoever assigned work that it ended, until it is told. */
export interface WorkNotice {
  readonly id: string;
  /** The employee who assigned the work, or the leader told of a handover. */
  readonly to: string;
  /** The work turn that ended. */
  readonly turnId: string;
  readonly tries: number;
  /** Not before this time (UTC ISO). */
  readonly notBefore: string;
  /** A handover card the leader is told of instead (ADR 0153). */
  readonly handoff?: string;
}

/**
 * What an employee said they wait for after a conversation (ADR 0104): a
 * result, a restart, the owner. Kept until they clear it or say another, or
 * until a month (30 days) after it was last written (ADR 0128).
 */
export interface WaitNote {
  readonly what: string;
  /** The owner must do something for the work to go on. */
  readonly ownerAction: boolean;
  /** When they will look again (UTC ISO), or "". */
  readonly nextCheck: string;
  readonly at: string;
  /** What OpenCEO itself checks to clear it (ADR 0153). */
  readonly doneWhen?: WaitDone;
  /** The room it was noted in (ADR 0179). Absent: the default room. */
  readonly room?: string;
}

/**
 * A wait's end that OpenCEO can see for itself (ADR 0153): a branch in the
 * project's main, a Publisher request posted, the owner's decision answered.
 */
export type WaitDone =
  | {
      readonly kind: "merged";
      readonly projectId: string;
      readonly branch: string;
    }
  | { readonly kind: "posted"; readonly requestId: string }
  | { readonly kind: "decision"; readonly decisionId: string };

export function isWaitDone(value: unknown): value is WaitDone {
  const one = (value ?? {}) as Record<string, unknown>;
  return (
    (one["kind"] === "merged" &&
      typeof one["projectId"] === "string" &&
      typeof one["branch"] === "string") ||
    (one["kind"] === "posted" && typeof one["requestId"] === "string") ||
    (one["kind"] === "decision" && typeof one["decisionId"] === "string")
  );
}

/**
 * A wait note OpenCEO removed because it was last written over a month ago
 * (ADR 0128): whose it was, what it said, and when it went.
 */
export interface RemovedWaitNote extends WaitNote {
  readonly employeeId: string;
  /** Their name when it was removed, or "" if they are no longer here. */
  readonly name: string;
  readonly removedAt: string;
}

export function isWaitNote(value: unknown): value is WaitNote {
  const one = (value ?? {}) as Record<string, unknown>;
  return (
    typeof one["what"] === "string" &&
    typeof one["ownerAction"] === "boolean" &&
    typeof one["nextCheck"] === "string" &&
    typeof one["at"] === "string" &&
    (one["doneWhen"] === undefined || isWaitDone(one["doneWhen"]))
  );
}

export function isWorkNotice(value: unknown): value is WorkNotice {
  const one = (value ?? {}) as Record<string, unknown>;
  return (
    typeof one["id"] === "string" &&
    typeof one["to"] === "string" &&
    typeof one["turnId"] === "string" &&
    typeof one["tries"] === "number" &&
    typeof one["notBefore"] === "string"
  );
}

export function isRestNote(value: unknown): value is RestNote {
  const one = (value ?? {}) as Record<string, unknown>;
  return (
    typeof one["window"] === "string" &&
    typeof one["until"] === "string" &&
    typeof one["at"] === "string" &&
    typeof one["checks"] === "number" &&
    Number.isInteger(one["checks"]) &&
    one["checks"] >= 0 &&
    (one["known"] === undefined || typeof one["known"] === "boolean") &&
    (one["model"] === undefined || typeof one["model"] === "string")
  );
}

import type { PostingProfileVersion } from "./account-experience.ts";
/** What may change in an employee's profile; everything else stays. */
export interface ProfilePatch {
  readonly name?: string;
  readonly effort?: string;
  readonly model?: string;
  /** A room's id (ADR 0179); the default room is kept as no mark at all. */
  readonly room?: string;
}

/**
 * The mark of the room words are said in (ADR 0179): the speaker's room, or
 * the listener's when the owner or OpenCEO speaks to one employee.
 */
export function roomSaidIn(
  from: HiredEmployee | null | undefined,
  to: HiredEmployee | null | undefined,
): { room?: string } {
  return roomMark((from ?? to)?.room ?? DEFAULT_ROOM);
}

export function patchedProfile(
  profile: HiredEmployee,
  patch: ProfilePatch,
): HiredEmployee {
  const { room, ...rest } = patch;
  const { room: was, ...kept } = profile;
  const next = room === undefined ? (was ? { room: was } : {}) : roomMark(room);
  return { ...kept, ...rest, ...next };
}

export interface CompanyRecords {
  readonly root?: string;
  readonly dataDir?: string;
  publicationAttempts(): Promise<string[]>;
  notePublicationAttempt(turnId: string): Promise<void>;
  postingProfileVersions(): Promise<PostingProfileVersion[]>;
  roomOf(id: string): string;
  company(): Promise<CompanyRecord>;
  employees(): Promise<HiredEmployee[]>;
  employee(id: string): Promise<HiredEmployee | null>;
  hire(input: Omit<HiredEmployee, "id" | "hiredAt">): Promise<HiredEmployee>;
  remember(id: string, entry: Omit<MemoryEntry, "at">): Promise<MemoryEntry>;
  diagnose(error: unknown): Promise<void>;
  memory(id: string): Promise<MemoryEntry[]>;
  session(id: string): Promise<SessionRecord | null>;
  saveSession(id: string, session: SessionRecord): Promise<void>;
  /** Forgets the session, so the next conversation starts a new one. */
  clearSession(id: string): Promise<void>;
  /**
   * Why somebody is asleep, when a plan window ran out (ADR 0090). Kept
   * until a window reads as usable again, so a missing figure does not wake
   * them and a window still empty at its reset time does not make them flap.
   */
  restingNote(id: string): Promise<RestNote | null>;
  saveRestingNote(id: string, note: RestNote): Promise<void>;
  clearRestingNote(id: string): Promise<void>;
  /**
   * The employee's token for OpenCEO's tools, made once and kept, so a run
   * that outlives a restart of this server is still known (ADR 0068).
   */
  toolToken(id: string): Promise<string>;
  /** Changes the name or effort of an employee; the rest stays (ADR 0078). */
  updateProfile(id: string, patch: ProfilePatch): Promise<HiredEmployee | null>;
  /** How much each employee may do without asking, by id (ADR 0078). */
  access(): Promise<Record<string, AccessLevel>>;
  setAccess(id: string, level: AccessLevel): Promise<void>;
  /** How far each employee may post without asking, by id (ADR 0130). */
  postingLevels(): Promise<Record<string, PostingLevelRecord>>;
  /** Sets one employee's level, or clears it back to the default with null. */
  savePostingLevel(id: string, level: PostingLevelRecord | null): Promise<void>;
  /** Messages waiting for somebody busy, oldest first (ADR 0078). */
  queue(): Promise<QueuedMessage[]>;
  saveQueue(list: readonly QueuedMessage[]): Promise<void>;
  /** The notebook OpenCEO last saw open in Mind Atlas (ADR 0078). */
  atlasBaseline(): Promise<AtlasBaseline | null>;
  saveAtlasBaseline(baseline: AtlasBaseline): Promise<void>;
  /**
   * The Mind Atlas space of each employee and project (ADR 0089), keyed
   * `employee:<id>` or `project:<id>`.
   */
  spaces(): Promise<Record<string, { id: string; title: string }>>;
  saveSpace(key: string, space: { id: string; title: string }): Promise<void>;
  /** The model each employee last ran on, as the provider reported it. */
  modelsInUse(): Promise<Record<string, string>>;
  saveModelInUse(id: string, model: string): Promise<void>;
  /**
   * The Claude Code version each model was found to need, from the error
   * Claude Code gave when it was too old (ADR 0081).
   */
  modelNeeds(): Promise<Record<string, string>>;
  saveModelNeed(model: string, version: string): Promise<void>;
  /**
   * The replies the owner has read, by turn id, newest last (ADR 0083): one
   * list for the PC and every phone, so a reply read on one is read on all.
   */
  seenTurns(): Promise<string[]>;
  saveSeenTurns(ids: readonly string[]): Promise<void>;
  /** The company's settings the owner changes (ADR 0086). */
  settings(): Promise<CompanySettings>;
  saveSettings(settings: CompanySettings): Promise<void>;
  /** Words to say to an employee later, as if the owner said them (ADR 0085). */
  schedules(): Promise<Schedule[]>;
  saveSchedules(list: readonly Schedule[]): Promise<void>;
  /** Which employees work on which projects, many to many (ADR 0080). */
  assignments(): Promise<Assignment[]>;
  saveAssignments(list: readonly Assignment[]): Promise<void>;
  /** Employees on leave: they stay, but nobody can talk to them (ADR 0080). */
  onLeave(): Promise<string[]>;
  attentionSettings(): Promise<AttentionSettings>;
  saveAttentionSettings(settings: AttentionSettings): Promise<void>;
  setLeave(id: string, on: boolean): Promise<void>;
  /**
   * Lets an employee go (ADR 0080): they leave the company, and their memory
   * and records are kept among former employees. False when not found.
   */
  dismiss(id: string): Promise<boolean>;
  /** Where the owner moved the room's furniture, by piece (ADR 0078). */
  layout(room?: string): Promise<RoomLayout>;
  saveLayout(layout: RoomLayout, room?: string): Promise<void>;
  /** The rooms the owner made inside the company, if any (ADR 0179). */
  savedRooms(): Promise<RoomsFile>;
  saveRooms(rooms: SavedRooms): Promise<void>;
  /**
   * Keeps a copy of what telling rooms apart writes to, before
   * `rooms.json` is first written (ADR 0179): the organization, the
   * settings, the seats, the teams, the projects and everybody's profile.
   */
  keepBeforeRooms(at: string): Promise<void>;
  /**
   * A small company-wide record kept whole (ADR 0153): handover cards, the
   * owner's decisions, reports, autonomy settings and routine times. The
   * caller checks what it reads.
   */
  companyRecord(name: RecordName): Promise<unknown>;
  saveCompanyRecord(name: RecordName, value: unknown): Promise<void>;
  /** Notices of ended work not yet delivered (ADR 0068). */
  notices(): Promise<WorkNotice[]>;
  saveNotices(list: readonly WorkNotice[]): Promise<void>;
  tokens(id: string): Promise<TokenTotals>;
  /**
   * Adds one run to the employee's totals. With its record, a run already
   * recorded — read again after a restart — is not added twice (ADR 0112).
   */
  addTokens(
    id: string,
    run: {
      inputTokens: number | null;
      outputTokens: number | null;
      totalTokens: number | null;
    },
    record?: RunUsageRecord,
  ): Promise<TokenTotals>;
  saveTurn(turn: TurnView): Promise<void>;
  turn(id: string): Promise<TurnView | null>;
  latestTurn(employeeId: string): Promise<TurnView | null>;
  /**
   * The newest conversation with somebody, and the newest that answers the
   * owner (no `from`), in one look (ADR 0104).
   */
  latestTurns(
    employeeId: string,
  ): Promise<{ latest: TurnView | null; owner: TurnView | null }>;
  /** What each employee said they wait for, by employee id (ADR 0104). */
  waitNotes(): Promise<Record<string, WaitNote>>;
  saveWaitNotes(notes: Readonly<Record<string, WaitNote>>): Promise<void>;
  /**
   * Keeps the notes left, and each removed one in a log beside them, so a
   * removal can be read back (ADR 0128).
   */
  removeWaitNotes(
    kept: Readonly<Record<string, WaitNote>>,
    removed: readonly RemovedWaitNote[],
  ): Promise<void>;
  turnsOf(employeeId: string): Promise<TurnView[]>;
  /** The work states OpenCEO keeps (ADR 0124). */
  workStates(): Promise<WorkState[]>;
  /** Keeps the states, and the written version in their log (ADR 0124). */
  saveWorkStates(
    states: readonly WorkState[],
    written: WorkState,
  ): Promise<void>;
  /** Every written version of the work states, oldest first (ADR 0124). */
  workStateVersions(): Promise<WorkState[]>;
  /**
   * The account and KPI each employee posts for (ADR 0131), by employee id.
   * An employee without one posts without a remembered experience.
   */
  postingProfiles(): Promise<Record<string, PostingProfile>>;
  /** Records one employee's account and KPI, or clears it with null. */
  savePostingProfile(id: string, profile: PostingProfile | null): Promise<void>;
  /** An employee's posting records, oldest first, all of them (ADR 0131). */
  postingRecords(id: string): Promise<PostingRecord[]>;
  /**
   * Adds one record with the next seq. A record whose id is already there is
   * returned as it is, so the same post is never recorded twice.
   */
  addPostingRecord(
    id: string,
    record: PostingRecordDraft,
  ): Promise<PostingRecord>;
  /** Every model trial the company recorded, oldest first (ADR 0202). */
  toolTrials(): Promise<ToolTrial[]>;
  /**
   * Adds one trial with the next seq. A trial whose id is already there is
   * returned as it is.
   */
  addToolTrial(draft: ToolTrialDraft): Promise<ToolTrial>;
  /** How each employee's conversation goes on, by id (ADR 0129). */
  conversationModes(): Promise<Record<string, ConversationMode>>;
  setConversationMode(id: string, mode: ConversationMode): Promise<void>;
  /** Whether each employee's room offers the Artifact tools (ADR 0165). */
  artifactSettings(): Promise<Record<string, ArtifactSetting>>;
  setArtifactSetting(id: string, value: ArtifactSetting): Promise<void>;
  /** The room's Claude Code settings, changed by `change` (ADR 0165). */
  furnishRoomSettings(
    id: string,
    change: (existing: unknown) => Record<string, unknown> | null,
  ): Promise<void>;
  /** One ended turn, as it is measured; once a turn (ADR 0129). */
  addTurnMeasure(record: TurnMeasure): Promise<void>;
  turnMeasures(): Promise<TurnMeasure[]>;
  /** Every saved exchange, grouped by employee, in one look (11/07 lag). */
  turnsByEmployee(): Promise<ReadonlyMap<string, readonly TurnView[]>>;
  furnishRoom(id: string, file: string, text: string): Promise<void>;
  /** Keeps an attached image in the employee's room; returns where (CO-067). */
  saveImage(id: string, name: string, bytes: Uint8Array): Promise<string>;
  /** Where a kept image of this employee's is, or null. */
  imageOf(id: string, name: string): Promise<string | null>;
  /** The company's ledger, oldest first (ADR 0065). */
  ledger(): Promise<PostedTransaction[]>;
  /**
   * Posts transactions, each once: one whose reference is already in the
   * ledger is skipped, so posting again after a restart changes nothing.
   */
  post(drafts: readonly DraftTransaction[]): Promise<void>;
  /** The company's conversation, everybody's, oldest first (ADR 0063). */
  appendLog(entry: Omit<LogEntry, "at">): Promise<LogEntry>;
  companyLog(limit?: number): Promise<LogEntry[]>;
  /** The owner's projects: folders on this PC to work in (ADR 0064). */
  projects(): Promise<Project[]>;
  /** Adds a project; refuses a folder that is not there. */
  addProject(input: {
    name: string;
    folder: string;
    atlasCard: string;
    room?: string;
  }): Promise<Project>;
  /** The room that mostly uses a project (ADR 0179). */
  setProjectRoom(id: string, room: string): Promise<Project | null>;
  /** Marks a project a shared foundation, or not (ADR 0095). */
  setProjectShared(id: string, shared: boolean): Promise<Project | null>;
  /** Marks a project one that only one may use at a time (ADR 0096). */
  setProjectOneAtATime(id: string, on: boolean): Promise<Project | null>;
  /** What each employee does again and again, and where (ADR 0098). */
  duties(employeeId: string): Promise<Duty[]>;
  saveDuties(employeeId: string, duties: readonly Duty[]): Promise<void>;
  /** Who uses which one-at-a-time foundation, and who waits (ADR 0096). */
  foundations(): Promise<Foundations>;
  saveFoundations(state: Foundations): Promise<void>;
  /** Previews and report pages employees made, newest last (ADR 0095). */
  pages(): Promise<Page[]>;
  savePages(pages: readonly Page[]): Promise<void>;
  /** The owner's organization: each employee's role (ADR 0062). */
  organization(): Promise<Organization>;
  setRole(employeeId: string, role: Role): Promise<Organization>;
  /** Names the owner's secretary, or nobody (ADR 0066). */
  setSecretary(employeeId: string | null): Promise<Organization>;
  /** The owner's organization table, or null before it is first saved (ADR 0108). */
  orgTable(): Promise<OrgTable | null>;
  saveOrgTable(table: OrgTable): Promise<void>;
  /** The owner's teams, without anybody who has left (ADR 0111). */
  teams(profiles?: readonly HiredEmployee[]): Promise<Teams>;
  saveTeams(teams: Teams): Promise<void>;
  /** Permanent display slots, independent of membership and authority (ADR 0115). */
  teamColourSlots(ids: readonly string[]): Promise<TeamColourSlots>;
  /** The company's practices and proposals (ADR 0067). */
  improvements(): Promise<Improvements>;
  saveImprovements(next: Improvements): Promise<void>;
}

/**
 * The company's records, held in memory and gone when the page is.
 *
 * For the preview only: nothing here survives a reload, and nothing is
 * written anywhere. The rooms are names, not folders; the recorded bridge
 * never opens them.
 */
export class MemoryRecords implements CompanyRecords {
  private readonly now: () => Date;
  private readonly record: CompanyRecord;
  private readonly people = new Map<string, HiredEmployee>();
  private readonly memories = new Map<string, MemoryEntry[]>();
  private readonly sessions = new Map<string, SessionRecord>();
  private readonly rests = new Map<string, RestNote>();
  private readonly usage = new Map<string, TokenTotals>();
  private readonly runUsage = new Map<string, RunUsageRecord[]>();
  private readonly turns = new Map<string, TurnView>();
  private transactions: PostedTransaction[] = [];
  private improved: Improvements = NO_IMPROVEMENTS;
  private org: Organization = NO_ORGANIZATION;
  private log: LogEntry[] = [];
  private projectList: Project[] = [];
  /** Every diagnosis, newest last, for whoever is looking at the preview. */
  readonly diagnostics: { name: string; message: string }[] = [];

  constructor(now: () => Date = () => new Date()) {
    this.now = now;
    this.record = {
      id: "preview",
      name: "OpenCEO 株式会社",
      createdAt: now().toISOString(),
    };
  }

  roomOf(id: string): string {
    return `/preview/rooms/${id}`;
  }

  async company(): Promise<CompanyRecord> {
    return this.record;
  }

  async employees(): Promise<HiredEmployee[]> {
    return [...this.people.values()].sort((a, b) =>
      a.hiredAt.localeCompare(b.hiredAt),
    );
  }

  async employee(id: string): Promise<HiredEmployee | null> {
    return this.people.get(id) ?? null;
  }

  async hire(
    input: Omit<HiredEmployee, "id" | "hiredAt">,
  ): Promise<HiredEmployee> {
    const profile: HiredEmployee = {
      ...input,
      id: globalThis.crypto.randomUUID(),
      hiredAt: this.now().toISOString(),
    };
    this.people.set(profile.id, profile);
    return profile;
  }

  async remember(
    id: string,
    entry: Omit<MemoryEntry, "at">,
  ): Promise<MemoryEntry> {
    const full: MemoryEntry = { at: this.now().toISOString(), ...entry };
    this.memories.set(id, [...(this.memories.get(id) ?? []), full]);
    return full;
  }

  async diagnose(error: unknown): Promise<void> {
    this.diagnostics.push({
      name: error instanceof Error ? error.name : typeof error,
      message: String(error instanceof Error ? error.message : error).slice(
        0,
        300,
      ),
    });
  }

  async memory(id: string): Promise<MemoryEntry[]> {
    return [...(this.memories.get(id) ?? [])];
  }

  async session(id: string): Promise<SessionRecord | null> {
    return this.sessions.get(id) ?? null;
  }

  async saveSession(id: string, session: SessionRecord): Promise<void> {
    this.sessions.set(id, session);
  }

  async clearSession(id: string): Promise<void> {
    this.sessions.delete(id);
  }

  async restingNote(id: string): Promise<RestNote | null> {
    return this.rests.get(id) ?? null;
  }

  async saveRestingNote(id: string, note: RestNote): Promise<void> {
    this.rests.set(id, note);
  }

  async clearRestingNote(id: string): Promise<void> {
    this.rests.delete(id);
  }

  private readonly toolTokens = new Map<string, string>();
  private noticeList: WorkNotice[] = [];
  private accessLevels: Record<string, AccessLevel> = {};
  private queued: QueuedMessage[] = [];
  private baseline: AtlasBaseline | null = null;
  private models: Record<string, string> = {};

  async updateProfile(
    id: string,
    patch: ProfilePatch,
  ): Promise<HiredEmployee | null> {
    const found = this.people.get(id);
    if (!found) return null;
    const next = patchedProfile(found, patch);
    this.people.set(id, next);
    return next;
  }

  async access(): Promise<Record<string, AccessLevel>> {
    return { ...this.accessLevels };
  }

  async setAccess(id: string, level: AccessLevel): Promise<void> {
    this.accessLevels = { ...this.accessLevels, [id]: level };
  }

  async queue(): Promise<QueuedMessage[]> {
    return [...this.queued];
  }

  async saveQueue(list: readonly QueuedMessage[]): Promise<void> {
    this.queued = [...list];
  }

  async atlasBaseline(): Promise<AtlasBaseline | null> {
    return this.baseline;
  }

  async saveAtlasBaseline(baseline: AtlasBaseline): Promise<void> {
    this.baseline = baseline;
  }

  private readonly spaceKeys = new Map<string, { id: string; title: string }>();

  async spaces(): Promise<Record<string, { id: string; title: string }>> {
    return Object.fromEntries(this.spaceKeys);
  }

  async saveSpace(
    key: string,
    space: { id: string; title: string },
  ): Promise<void> {
    this.spaceKeys.set(key, { id: space.id, title: space.title });
  }

  async modelsInUse(): Promise<Record<string, string>> {
    return { ...this.models };
  }

  async saveModelInUse(id: string, model: string): Promise<void> {
    this.models = { ...this.models, [id]: model };
  }

  private readonly moved = new Map<string, RoomLayout>();
  private pairs: Assignment[] = [];
  private later: Schedule[] = [];
  private set: CompanySettings = {};

  async settings(): Promise<CompanySettings> {
    return { ...this.set };
  }

  async saveSettings(settings: CompanySettings): Promise<void> {
    this.set = { ...settings };
  }

  async schedules(): Promise<Schedule[]> {
    return [...this.later];
  }

  async saveSchedules(list: readonly Schedule[]): Promise<void> {
    this.later = [...list];
  }

  private levels: Record<string, PostingLevelRecord> = {};

  async postingLevels(): Promise<Record<string, PostingLevelRecord>> {
    return { ...this.levels };
  }

  async savePostingLevel(
    id: string,
    level: PostingLevelRecord | null,
  ): Promise<void> {
    const next = { ...this.levels };
    if (level) next[id] = level;
    else delete next[id];
    this.levels = next;
  }

  private postingHistory: PostingProfileVersion[] = [];
  async postingProfileVersions(): Promise<PostingProfileVersion[]> {
    return structuredClone(this.postingHistory);
  }
  private postingOf = new Map<string, PostingProfile>();
  private postingKept = new Map<string, PostingRecord[]>();

  async postingProfiles(): Promise<Record<string, PostingProfile>> {
    return Object.fromEntries(this.postingOf);
  }

  async savePostingProfile(
    id: string,
    profile: PostingProfile | null,
  ): Promise<void> {
    const previous = this.postingOf.get(id);
    const version =
      Math.max(
        previous?.version ?? (previous ? 1 : 0),
        ...this.postingHistory
          .filter((one) => one.employeeId === id)
          .map((one) => one.version),
        0,
      ) + 1;
    const next = profile ? { ...profile, version } : null;
    this.postingHistory.push({
      employeeId: id,
      version,
      profile: next,
      at: profile?.setAt ?? new Date().toISOString(),
    });
    if (next) this.postingOf.set(id, next);
    else this.postingOf.delete(id);
  }

  async postingRecords(id: string): Promise<PostingRecord[]> {
    return [...(this.postingKept.get(id) ?? [])];
  }

  async addPostingRecord(
    id: string,
    draft: PostingRecordDraft,
  ): Promise<PostingRecord> {
    const records = this.postingKept.get(id) ?? [];
    const existing = records.find((one) => one.id === draft.id);
    if (existing) return existing;
    const record = { ...draft, seq: lastSeq(records) + 1 } as PostingRecord;
    this.postingKept.set(id, [...records, record]);
    return record;
  }

  private trialsKept: ToolTrial[] = [];

  async toolTrials(): Promise<ToolTrial[]> {
    return [...this.trialsKept];
  }

  async addToolTrial(draft: ToolTrialDraft): Promise<ToolTrial> {
    const existing = this.trialsKept.find((one) => one.id === draft.id);
    if (existing) return existing;
    const seq =
      this.trialsKept.reduce((most, one) => Math.max(most, one.seq), 0) + 1;
    const trial: ToolTrial = { ...draft, seq };
    this.trialsKept = [...this.trialsKept, trial];
    return trial;
  }
  private read: string[] = [];

  async seenTurns(): Promise<string[]> {
    return [...this.read];
  }

  async saveSeenTurns(ids: readonly string[]): Promise<void> {
    this.read = [...ids];
  }
  private needs: Record<string, string> = {};

  async modelNeeds(): Promise<Record<string, string>> {
    return { ...this.needs };
  }

  async saveModelNeed(model: string, version: string): Promise<void> {
    this.needs = { ...this.needs, [model]: version };
  }
  private away = new Set<string>();
  private former = new Map<string, HiredEmployee>();

  async assignments(): Promise<Assignment[]> {
    return [...this.pairs];
  }

  async saveAssignments(list: readonly Assignment[]): Promise<void> {
    this.pairs = [...list];
  }

  private attention: AttentionSettings = DEFAULT_ATTENTION;

  async attentionSettings(): Promise<AttentionSettings> {
    return this.attention;
  }

  async saveAttentionSettings(settings: AttentionSettings): Promise<void> {
    this.attention = settings;
  }

  async onLeave(): Promise<string[]> {
    return [...this.away];
  }

  async setLeave(id: string, on: boolean): Promise<void> {
    if (on) this.away.add(id);
    else this.away.delete(id);
  }

  async dismiss(id: string): Promise<boolean> {
    const found = this.people.get(id);
    if (!found) return false;
    this.people.delete(id);
    this.former.set(id, found);
    this.away.delete(id);
    return true;
  }

  async layout(room: string = DEFAULT_ROOM): Promise<RoomLayout> {
    return { ...this.moved.get(room) };
  }

  async saveLayout(
    layout: RoomLayout,
    room: string = DEFAULT_ROOM,
  ): Promise<void> {
    this.moved.set(room, { ...layout });
  }

  private roomsFile: RoomsFile = { state: "none" };

  async savedRooms(): Promise<RoomsFile> {
    return this.roomsFile;
  }

  async saveRooms(rooms: SavedRooms): Promise<void> {
    this.roomsFile = { state: "kept", rooms };
  }

  /** Nothing here outlives the process, so there is nothing to go back to. */
  async keepBeforeRooms(): Promise<void> {}

  private readonly companyRecords = new Map<RecordName, unknown>();

  async companyRecord(name: RecordName): Promise<unknown> {
    return this.companyRecords.get(name) ?? null;
  }

  async saveCompanyRecord(name: RecordName, value: unknown): Promise<void> {
    this.companyRecords.set(name, structuredClone(value));
  }

  async notices(): Promise<WorkNotice[]> {
    return this.noticeList;
  }

  async saveNotices(list: readonly WorkNotice[]): Promise<void> {
    this.noticeList = [...list];
  }

  async toolToken(id: string): Promise<string> {
    const known = this.toolTokens.get(id);
    if (known) return known;
    const made =
      `${globalThis.crypto.randomUUID()}${globalThis.crypto.randomUUID()}`.replace(
        /-/gu,
        "",
      );
    this.toolTokens.set(id, made);
    return made;
  }

  async tokens(id: string): Promise<TokenTotals> {
    return this.usage.get(id) ?? NO_TOKENS;
  }

  async addTokens(
    id: string,
    run: {
      inputTokens: number | null;
      outputTokens: number | null;
      totalTokens: number | null;
    },
    record?: RunUsageRecord,
  ): Promise<TokenTotals> {
    if (record) {
      const kept = this.runUsage.get(id) ?? [];
      if (kept.some((one) => one.runId === record.runId))
        return await this.tokens(id);
      this.runUsage.set(id, [...kept, record]);
    }
    const next = addTokens(await this.tokens(id), run);
    this.usage.set(id, next);
    return next;
  }

  async saveTurn(turn: TurnView): Promise<void> {
    this.turns.set(turn.id, turn);
  }

  async turn(id: string): Promise<TurnView | null> {
    return this.turns.get(id) ?? null;
  }

  async turnsOf(employeeId: string): Promise<TurnView[]> {
    return [...this.turns.values()].filter(
      (one) => one.employeeId === employeeId,
    );
  }

  private readonly attemptedPublications = new Set<string>();
  async publicationAttempts(): Promise<string[]> {
    return [...this.attemptedPublications];
  }
  async notePublicationAttempt(turnId: string): Promise<void> {
    this.attemptedPublications.add(turnId);
  }

  private states: WorkState[] = [];
  /** Every written version, in order (ADR 0124). */
  readonly workStateLog: WorkState[] = [];

  async workStates(): Promise<WorkState[]> {
    return [...this.states];
  }

  async saveWorkStates(
    states: readonly WorkState[],
    written: WorkState,
  ): Promise<void> {
    this.workStateLog.push(written);
    this.states = [...states];
  }

  async workStateVersions(): Promise<WorkState[]> {
    return [...this.workStateLog];
  }

  private modes: Record<string, ConversationMode> = {};
  /** Every ended turn's measurement, in order (ADR 0129). */
  readonly turnMeasureLog: TurnMeasure[] = [];

  async conversationModes(): Promise<Record<string, ConversationMode>> {
    return { ...this.modes };
  }

  async setConversationMode(id: string, mode: ConversationMode): Promise<void> {
    this.modes = { ...this.modes, [id]: mode };
  }

  private artifacts: Record<string, ArtifactSetting> = {};
  /** Each room's Claude Code settings, as written (ADR 0165). */
  readonly roomSettings = new Map<string, Record<string, unknown>>();

  async artifactSettings(): Promise<Record<string, ArtifactSetting>> {
    return { ...this.artifacts };
  }

  async setArtifactSetting(id: string, value: ArtifactSetting): Promise<void> {
    this.artifacts = { ...this.artifacts, [id]: value };
  }

  async furnishRoomSettings(
    id: string,
    change: (existing: unknown) => Record<string, unknown> | null,
  ): Promise<void> {
    const next = change(this.roomSettings.get(id) ?? null);
    if (next !== null) this.roomSettings.set(id, next);
  }

  async addTurnMeasure(record: TurnMeasure): Promise<void> {
    if (this.turnMeasureLog.some((one) => one.turnId === record.turnId)) return;
    this.turnMeasureLog.push(record);
  }

  async turnMeasures(): Promise<TurnMeasure[]> {
    return [...this.turnMeasureLog];
  }

  async turnsByEmployee(): Promise<ReadonlyMap<string, readonly TurnView[]>> {
    const out = new Map<string, TurnView[]>();
    for (const turn of this.turns.values()) {
      const list = out.get(turn.employeeId);
      if (list) list.push(turn);
      else out.set(turn.employeeId, [turn]);
    }
    return out;
  }

  async latestTurn(employeeId: string): Promise<TurnView | null> {
    return (await this.latestTurns(employeeId)).latest;
  }

  async latestTurns(
    employeeId: string,
  ): Promise<{ latest: TurnView | null; owner: TurnView | null }> {
    return newestOf(
      [...this.turns.values()].filter((one) => one.employeeId === employeeId),
    );
  }

  private waits: Record<string, WaitNote> = {};

  async waitNotes(): Promise<Record<string, WaitNote>> {
    return this.waits;
  }

  async saveWaitNotes(
    notes: Readonly<Record<string, WaitNote>>,
  ): Promise<void> {
    this.waits = { ...notes };
  }

  /** Every removed wait note, oldest first (ADR 0128). */
  readonly removedWaitLog: RemovedWaitNote[] = [];

  async removeWaitNotes(
    kept: Readonly<Record<string, WaitNote>>,
    removed: readonly RemovedWaitNote[],
  ): Promise<void> {
    this.removedWaitLog.push(...removed);
    this.waits = { ...kept };
  }

  async furnishRoom(): Promise<void> {
    // The recorded bridge never reads a room, so there is nothing to furnish.
  }

  private readonly images = new Set<string>();

  async saveImage(id: string, name: string): Promise<string> {
    // Only its name is kept: the recorded bridge never opens it.
    this.images.add(`${id}/${name}`);
    return `${this.roomOf(id)}/images/${name}`;
  }

  async imageOf(id: string, name: string): Promise<string | null> {
    return this.images.has(`${id}/${name}`)
      ? `${this.roomOf(id)}/images/${name}`
      : null;
  }

  async ledger(): Promise<PostedTransaction[]> {
    return this.transactions;
  }

  async post(drafts: readonly DraftTransaction[]): Promise<void> {
    for (const draft of drafts) {
      if (
        this.transactions.some(
          (one) => one.source.reference === draft.source.reference,
        )
      )
        continue;
      this.transactions = [
        ...this.transactions,
        postTransaction(
          draft,
          globalThis.crypto.randomUUID(),
          utcTimestamp(this.now().toISOString()),
        ),
      ];
    }
  }

  async organization(): Promise<Organization> {
    return this.org;
  }

  async projects(): Promise<Project[]> {
    return this.projectList;
  }

  async setProjectRoom(id: string, room: string): Promise<Project | null> {
    const found = this.projectList.find((one) => one.id === id);
    if (!found) return null;
    const { room: _was, ...rest } = found;
    void _was;
    const next: Project = { ...rest, ...roomMark(room) };
    this.projectList = this.projectList.map((one) =>
      one.id === id ? next : one,
    );
    return next;
  }

  async addProject(input: {
    name: string;
    folder: string;
    atlasCard: string;
    room?: string;
  }): Promise<Project> {
    const project: Project = {
      ...input,
      id: globalThis.crypto.randomUUID(),
      createdAt: this.now().toISOString(),
    };
    this.projectList = [...this.projectList, project];
    return project;
  }

  private pageList: Page[] = [];
  private readonly dutyLists = new Map<string, Duty[]>();

  async duties(employeeId: string): Promise<Duty[]> {
    return this.dutyLists.get(employeeId) ?? [];
  }

  async saveDuties(employeeId: string, duties: readonly Duty[]): Promise<void> {
    this.dutyLists.set(employeeId, [...duties]);
  }
  private foundationState: Foundations = NO_FOUNDATIONS;

  async foundations(): Promise<Foundations> {
    return this.foundationState;
  }

  async saveFoundations(state: Foundations): Promise<void> {
    this.foundationState = state;
  }

  async setProjectOneAtATime(id: string, on: boolean): Promise<Project | null> {
    const found = this.projectList.find((one) => one.id === id);
    if (!found) return null;
    const next = { ...found, oneAtATime: on };
    this.projectList = this.projectList.map((one) =>
      one.id === id ? next : one,
    );
    return next;
  }

  async pages(): Promise<Page[]> {
    return this.pageList;
  }

  async savePages(pages: readonly Page[]): Promise<void> {
    this.pageList = [...pages];
  }

  async setProjectShared(id: string, shared: boolean): Promise<Project | null> {
    const found = this.projectList.find((one) => one.id === id);
    if (!found) return null;
    const next = { ...found, shared };
    this.projectList = this.projectList.map((one) =>
      one.id === id ? next : one,
    );
    return next;
  }

  async appendLog(entry: Omit<LogEntry, "at">): Promise<LogEntry> {
    const room = roomSaidIn(
      this.people.get(entry.from),
      this.people.get(entry.to),
    );
    const full: LogEntry = { at: this.now().toISOString(), ...room, ...entry };
    this.log = [...this.log, full];
    return full;
  }

  async companyLog(limit = 200): Promise<LogEntry[]> {
    return this.log.slice(-Math.max(1, limit));
  }

  async setRole(employeeId: string, role: Role): Promise<Organization> {
    this.org = {
      ...this.org,
      roles: { ...this.org.roles, [employeeId]: role },
    };
    return this.org;
  }

  async setSecretary(employeeId: string | null): Promise<Organization> {
    this.org = {
      roles: this.org.roles,
      ...(employeeId ? { secretary: employeeId } : {}),
    };
    return this.org;
  }

  private table: OrgTable | null = null;

  async orgTable(): Promise<OrgTable | null> {
    return this.table;
  }

  async saveOrgTable(table: OrgTable): Promise<void> {
    this.table = table;
  }

  private teamList: Teams = NO_TEAMS;
  private teamColours: TeamColourSlots = {};

  async teamColourSlots(ids: readonly string[]): Promise<TeamColourSlots> {
    this.teamColours = allocateTeamColours(this.teamColours, ids);
    return this.teamColours;
  }

  async teams(profiles?: readonly HiredEmployee[]): Promise<Teams> {
    return keptTeams(
      this.teamList,
      (profiles ?? (await this.employees())).map((one) => one.id),
    );
  }

  async saveTeams(teams: Teams): Promise<void> {
    this.teamList = teams;
  }

  async improvements(): Promise<Improvements> {
    return this.improved;
  }

  async saveImprovements(next: Improvements): Promise<void> {
    this.improved = next;
  }
}

/** The newest of some turns, and the newest that answers the owner. */
export function newestOf(turns: Iterable<TurnView>): {
  latest: TurnView | null;
  owner: TurnView | null;
} {
  let latest: TurnView | null = null;
  let owner: TurnView | null = null;
  for (const turn of turns) {
    if (!latest || turn.startedAt > latest.startedAt) latest = turn;
    if (!turn.from && (!owner || turn.startedAt > owner.startedAt))
      owner = turn;
  }
  return { latest, owner };
}
