import { randomUUID } from "node:crypto";
import {
  appendFile,
  copyFile,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";

import {
  NO_TOKENS,
  addTokens,
  isAgencyKind,
  isToolKind,
  type HiredEmployee,
  type MemoryEntry,
  type TokenTotals,
} from "@openceo/domain";

import {
  ACCESS_LEVELS,
  isAssignment,
  isLayoutMove,
  isSchedule,
  type CompanySettings,
  type Schedule,
  type Assignment,
  isQueuedMessage,
  isRestNote,
  type RoomLayout,
  isWorkNotice,
  isWaitNote,
  newestOf,
  type WaitNote,
  type RemovedWaitNote,
  type AccessLevel,
  type AtlasBaseline,
  type QueuedMessage,
  type CompanyRecord,
  type CompanyRecords,
  type RestNote,
  type RecordName,
  type RunUsageRecord,
  type SessionRecord,
  type WorkNotice,
  type ProfilePatch,
  patchedProfile,
  roomSaidIn,
} from "./records.ts";
import {
  isPostingProfileVersion,
  type PostingProfileVersion,
} from "./account-experience.ts";
import type { TurnView } from "./types.ts";
import {
  isPostingLevelRecord,
  postingLevelsFromLegacy,
  type PostingLevelRecord,
} from "./permissions.ts";
import { isImageName } from "./images.ts";
import { MAX_ROOM_EXTRA, roomExtraOf } from "./limits.ts";
import {
  isPostingProfile,
  isPostingRecord,
  lastSeq,
  type PostingProfile,
  type PostingRecord,
  type PostingRecordDraft,
} from "./posting-memory.ts";
import {
  attentionSettingsFrom,
  type AttentionSettings,
} from "./attention-channels.ts";
import {
  postTransaction,
  utcTimestamp,
  type DraftTransaction,
  type PostedTransaction,
} from "@openceo/domain";
import { fromWire, toWire } from "./ledger.ts";
import {
  NO_IMPROVEMENTS,
  isImprovements,
  isPractice,
  isProposal,
  type Improvements,
} from "./improvement.ts";
import { isLogEntry, type LogEntry } from "./conversation.ts";
import { isProject, type Project } from "./work.ts";
import { isPage, type Page } from "./pages.ts";
import { DUTIES_KEPT, isDuty, type Duty } from "./duties.ts";
import { isWorkState, type WorkState } from "./work-state.ts";
import {
  isToolTrial,
  type ToolTrial,
  type ToolTrialDraft,
} from "./tool-trials.ts";
import {
  isConversationMode,
  isTurnMeasure,
  type ConversationMode,
  type TurnMeasure,
} from "./conversation-mode.ts";
import {
  isFoundations,
  NO_FOUNDATIONS,
  type Foundations,
} from "./foundations.ts";
import { ServiceRefusal } from "./service.ts";
import { stat } from "node:fs/promises";
import {
  isRole,
  NO_ORGANIZATION,
  type Organization,
  type Role,
} from "./organization.ts";
import { orgTableFrom, type OrgTable } from "./org-table.ts";
import { isArtifactSetting, type ArtifactSetting } from "./room-settings.ts";
import {
  DEFAULT_ROOM,
  isRoomId,
  roomMark,
  savedRoomsFrom,
  type RoomsFile,
  type SavedRooms,
} from "./rooms.ts";
import { NO_TEAMS, keptTeams, type Teams } from "./teams.ts";
import {
  allocateTeamColours,
  readTeamColourSlots,
  type TeamColourSlots,
} from "./team-colours.ts";

export type {
  CompanyRecord,
  CompanyRecords,
  SessionRecord,
} from "./records.ts";

/**
 * The company, as files on this machine.
 *
 * One folder per company, one folder per employee. Everything is plain JSON
 * or JSON Lines so the owner can read it without OpenCEO, and every rewrite
 * goes to a temporary file first and is renamed into place, so a crash leaves
 * the previous version rather than half of a new one.
 *
 *   <dataDir>/companies/<company>/
 *     company.json
 *     employees/<id>/profile.json   who they are
 *     employees/<id>/memory.jsonl   what was said, oldest first, never edited
 *     employees/<id>/posting-experience.jsonl  posts, numbers and passes (ADR 0131)
 *     posting-profiles.json          each poster's account and KPI (ADR 0131)
 *     tool-trials.jsonl              models tried against the ones in use (ADR 0202)
 *     employees/<id>/session.json   the provider conversation to resume
 *     employees/<id>/resting.json   why they sleep, and when they may wake
 *     employees/<id>/usage.json     token totals
 *     employees/<id>/room/          the folder their runs start in
 *     turns/<id>.json               one exchange, while it runs and after
 *
 * The company's records are kept apart from OpenCEO's source and from any
 * project the company works on.
 */

const ID = /^[a-z0-9][a-z0-9-]{5,79}$/u;

export function isRecordId(value: unknown): value is string {
  return typeof value === "string" && ID.test(value);
}

export class CompanyStore implements CompanyRecords {
  readonly root: string;
  readonly dataDir: string;
  readonly companyId: string;
  private readonly now: () => Date;
  private colourWrite: Promise<void> = Promise.resolve();
  /** Posting records, one employee's writes at a time (ADR 0131). */
  private readonly postingWrites = new Map<string, Promise<unknown>>();
  /** Tool trials, one write at a time for the whole company (ADR 0202). */
  private toolTrialWrite: Promise<unknown> = Promise.resolve();
  private postingProfileWrite: Promise<void> = Promise.resolve();

  constructor(
    dataDir: string,
    companyId = "default",
    now: () => Date = () => new Date(),
  ) {
    if (!isRecordId(companyId)) {
      throw new Error("A company id is lowercase letters, digits and dashes.");
    }
    this.dataDir = dataDir;
    this.companyId = companyId;
    this.now = now;
    this.root = join(dataDir, "companies", companyId);
  }

  private employeeDir(id: string): string {
    if (!isRecordId(id)) throw new Error("Not an employee id.");
    return join(this.root, "employees", id);
  }

  roomOf(id: string): string {
    return join(this.employeeDir(id), "room");
  }

  async company(): Promise<CompanyRecord> {
    const file = join(this.root, "company.json");
    const existing = await readJson<CompanyRecord>(file);
    if (existing) return existing;
    const created: CompanyRecord = {
      id: this.companyId,
      name: "OpenCEO 株式会社",
      createdAt: this.now().toISOString(),
    };
    await writeJson(file, created);
    return created;
  }

  async employees(): Promise<HiredEmployee[]> {
    const dir = join(this.root, "employees");
    let names: string[];
    try {
      names = await readdir(dir);
    } catch {
      return [];
    }
    const found: HiredEmployee[] = [];
    for (const name of names) {
      if (!isRecordId(name)) continue;
      const profile = await this.employee(name);
      if (profile) found.push(profile);
    }
    return found.sort((a, b) => a.hiredAt.localeCompare(b.hiredAt));
  }

  async employee(id: string): Promise<HiredEmployee | null> {
    if (!isRecordId(id)) return null;
    const raw = await readJson<Record<string, unknown>>(
      join(this.employeeDir(id), "profile.json"),
    );
    return raw ? profileFrom(raw) : null;
  }

  async hire(
    input: Omit<HiredEmployee, "id" | "hiredAt">,
  ): Promise<HiredEmployee> {
    await this.company();
    const profile: HiredEmployee = {
      ...input,
      id: randomUUID(),
      hiredAt: this.now().toISOString(),
    };
    const dir = this.employeeDir(profile.id);
    await mkdir(join(dir, "room"), { recursive: true });
    await writeJson(join(dir, "profile.json"), profile);
    return profile;
  }

  async remember(
    id: string,
    entry: Omit<MemoryEntry, "at">,
  ): Promise<MemoryEntry> {
    const full: MemoryEntry = { at: this.now().toISOString(), ...entry };
    await mkdir(this.employeeDir(id), { recursive: true });
    await appendFile(
      join(this.employeeDir(id), "memory.jsonl"),
      `${JSON.stringify(full)}\n`,
      "utf8",
    );
    return full;
  }

  /**
   * Records why something failed inside the server, for whoever runs it.
   *
   * The owner is told only that it failed. The name and message, cut short,
   * go here instead of to the process console; no stack and no request body.
   */
  async diagnose(error: unknown): Promise<void> {
    const entry = {
      at: this.now().toISOString(),
      name: error instanceof Error ? error.name : typeof error,
      message: String(error instanceof Error ? error.message : error).slice(
        0,
        300,
      ),
    };
    await mkdir(this.root, { recursive: true });
    await appendFile(
      join(this.root, "diagnostics.jsonl"),
      `${JSON.stringify(entry)}\n`,
      "utf8",
    );
  }

  /** The whole memory, oldest first. Lines that do not parse are skipped. */
  async memory(id: string): Promise<MemoryEntry[]> {
    let text: string;
    try {
      text = await readFile(join(this.employeeDir(id), "memory.jsonl"), "utf8");
    } catch {
      return [];
    }
    const entries: MemoryEntry[] = [];
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      try {
        const value = JSON.parse(line) as Record<string, unknown>;
        if (
          typeof value["at"] === "string" &&
          typeof value["text"] === "string" &&
          (value["kind"] === "owner" ||
            value["kind"] === "self" ||
            value["kind"] === "note" ||
            value["kind"] === "colleague")
        ) {
          entries.push({
            at: value["at"],
            ...(typeof value["turnId"] === "string"
              ? { turnId: value["turnId"] }
              : {}),
            kind: value["kind"],
            text: value["text"],
            ...(typeof value["from"] === "string"
              ? { from: value["from"] }
              : {}),
          });
        }
      } catch {
        // A torn last line from a crash is skipped, not repaired.
      }
    }
    return entries;
  }

  async session(id: string): Promise<SessionRecord | null> {
    return await readJson<SessionRecord>(
      join(this.employeeDir(id), "session.json"),
    );
  }

  async saveSession(id: string, session: SessionRecord): Promise<void> {
    await writeJson(join(this.employeeDir(id), "session.json"), session);
  }

  async clearSession(id: string): Promise<void> {
    await rm(join(this.employeeDir(id), "session.json"), { force: true });
  }

  async restingNote(id: string): Promise<RestNote | null> {
    const raw = await readJson<Record<string, unknown>>(
      join(this.employeeDir(id), "resting.json"),
    );
    return raw && isRestNote(raw) ? raw : null;
  }

  async saveRestingNote(id: string, note: RestNote): Promise<void> {
    await writeJson(join(this.employeeDir(id), "resting.json"), note);
  }

  async clearRestingNote(id: string): Promise<void> {
    await rm(join(this.employeeDir(id), "resting.json"), { force: true });
  }

  async updateProfile(
    id: string,
    patch: ProfilePatch,
  ): Promise<HiredEmployee | null> {
    const found = await this.employee(id);
    if (!found) return null;
    const next = patchedProfile(found, patch);
    await writeJson(join(this.employeeDir(id), "profile.json"), next);
    return next;
  }

  async access(): Promise<Record<string, AccessLevel>> {
    const stored = await readJson<{ levels?: Record<string, unknown> }>(
      join(this.root, "access.json"),
    );
    const out: Record<string, AccessLevel> = {};
    for (const [id, level] of Object.entries(stored?.levels ?? {})) {
      const known = ACCESS_LEVELS.find((one) => one === level);
      if (isRecordId(id) && known) out[id] = known;
    }
    return out;
  }

  async setAccess(id: string, level: AccessLevel): Promise<void> {
    await writeJson(join(this.root, "access.json"), {
      levels: { ...(await this.access()), [id]: level },
    });
  }

  async queue(): Promise<QueuedMessage[]> {
    const stored = await readJson<{ messages?: unknown }>(
      join(this.root, "queue.json"),
    );
    return Array.isArray(stored?.messages)
      ? stored.messages.filter(isQueuedMessage)
      : [];
  }

  async saveQueue(list: readonly QueuedMessage[]): Promise<void> {
    await writeJson(join(this.root, "queue.json"), { messages: list });
  }

  async atlasBaseline(): Promise<AtlasBaseline | null> {
    const stored = await readJson<Record<string, unknown>>(
      join(this.root, "atlas-watch.json"),
    );
    if (
      !stored ||
      typeof stored["rootId"] !== "string" ||
      typeof stored["nodeCount"] !== "number"
    ) {
      return null;
    }
    return {
      rootId: stored["rootId"],
      title: String(stored["title"] ?? ""),
      nodeCount: stored["nodeCount"],
      at: String(stored["at"] ?? ""),
    };
  }

  async saveAtlasBaseline(baseline: AtlasBaseline): Promise<void> {
    await writeJson(join(this.root, "atlas-watch.json"), baseline);
  }

  /**
   * Which Mind Atlas space is each employee's and each project's (ADR 0089),
   * keyed `employee:<id>` or `project:<id>`.
   */
  async spaces(): Promise<Record<string, { id: string; title: string }>> {
    const stored = await readJson<{ spaces?: Record<string, unknown> }>(
      join(this.root, "spaces.json"),
    );
    const out: Record<string, { id: string; title: string }> = {};
    for (const [key, raw] of Object.entries(stored?.spaces ?? {})) {
      const one = (raw ?? {}) as Record<string, unknown>;
      if (/^(employee|project):/u.test(key) && typeof one["id"] === "string") {
        out[key] = { id: one["id"], title: String(one["title"] ?? "") };
      }
    }
    return out;
  }

  async saveSpace(
    key: string,
    space: { id: string; title: string },
  ): Promise<void> {
    const spaces = await this.spaces();
    await writeJson(join(this.root, "spaces.json"), {
      spaces: { ...spaces, [key]: { id: space.id, title: space.title } },
    });
  }

  async modelsInUse(): Promise<Record<string, string>> {
    const stored = await readJson<{ models?: Record<string, unknown> }>(
      join(this.root, "models.json"),
    );
    const out: Record<string, string> = {};
    for (const [id, model] of Object.entries(stored?.models ?? {})) {
      if (isRecordId(id) && typeof model === "string") out[id] = model;
    }
    return out;
  }

  async modelNeeds(): Promise<Record<string, string>> {
    const stored = await readJson<{ needs?: Record<string, unknown> }>(
      join(this.root, "model-needs.json"),
    );
    const out: Record<string, string> = {};
    for (const [model, version] of Object.entries(stored?.needs ?? {})) {
      if (typeof version === "string" && /^\d+(?:\.\d+)*$/u.test(version)) {
        out[model] = version;
      }
    }
    return out;
  }

  async saveModelNeed(model: string, version: string): Promise<void> {
    await writeJson(join(this.root, "model-needs.json"), {
      needs: { ...(await this.modelNeeds()), [model]: version },
    });
  }

  async seenTurns(): Promise<string[]> {
    const stored = await readJson<{ turns?: unknown }>(
      join(this.root, "seen.json"),
    );
    return Array.isArray(stored?.turns)
      ? stored.turns.filter((id): id is string => typeof id === "string")
      : [];
  }

  async saveSeenTurns(ids: readonly string[]): Promise<void> {
    await writeJson(join(this.root, "seen.json"), { turns: ids });
  }

  async settings(): Promise<CompanySettings> {
    const stored = await readJson<Record<string, unknown>>(
      join(this.root, "settings.json"),
    );
    return {
      ...(typeof stored?.["projectsRoot"] === "string"
        ? { projectsRoot: stored["projectsRoot"] }
        : {}),
      ...(typeof stored?.["autoApproveSince"] === "string"
        ? { autoApproveSince: stored["autoApproveSince"] }
        : {}),
      ...(typeof stored?.["restartReservedAt"] === "string"
        ? { restartReservedAt: stored["restartReservedAt"] }
        : {}),
      // Rooms added below the first (ADR 0149); anything else is none.
      ...(roomExtraOf(stored?.["roomExtra"]) > 0
        ? { roomExtra: roomExtraOf(stored?.["roomExtra"]) }
        : {}),
    };
  }

  async saveSettings(settings: CompanySettings): Promise<void> {
    await writeJson(join(this.root, "settings.json"), settings);
  }

  async schedules(): Promise<Schedule[]> {
    const stored = await readJson<{ schedules?: unknown }>(
      join(this.root, "schedules.json"),
    );
    return Array.isArray(stored?.schedules)
      ? stored.schedules.filter(isSchedule)
      : [];
  }

  async saveSchedules(list: readonly Schedule[]): Promise<void> {
    await writeJson(join(this.root, "schedules.json"), { schedules: list });
  }

  /**
   * How far each employee may post without asking, by id (ADR 0130). While
   * `posting-levels.json` is absent, the old per-destination grants
   * (ADR 0109) are read once and their employees become 「承認が必要」;
   * the old files are left untouched and never read again.
   */
  async postingLevels(): Promise<Record<string, PostingLevelRecord>> {
    const path = join(this.root, "posting-levels.json");
    const stored = await readJson<{ levels?: Record<string, unknown> }>(path);
    if (!stored) {
      const legacy = await readJson<{ grants?: Record<string, unknown> }>(
        join(this.root, "posting.json"),
      );
      const levels = postingLevelsFromLegacy(legacy?.grants);
      if (Object.keys(levels).length > 0) await writeJson(path, { levels });
      return levels;
    }
    const out: Record<string, PostingLevelRecord> = {};
    for (const [id, level] of Object.entries(stored.levels ?? {})) {
      if (isRecordId(id) && isPostingLevelRecord(level)) out[id] = level;
    }
    return out;
  }

  async savePostingLevel(
    id: string,
    level: PostingLevelRecord | null,
  ): Promise<void> {
    const levels = await this.postingLevels();
    if (level) levels[id] = level;
    else delete levels[id];
    await writeJson(join(this.root, "posting-levels.json"), { levels });
  }

  /**
   * The account and KPI each employee posts for (ADR 0131). One file for the
   * company; an employee without an entry has not kept a posting experience.
   */
  async postingProfiles(): Promise<Record<string, PostingProfile>> {
    const stored = await readJson<{ profiles?: Record<string, unknown> }>(
      join(this.root, "posting-profiles.json"),
    );
    const out: Record<string, PostingProfile> = {};
    for (const [id, profile] of Object.entries(stored?.profiles ?? {}))
      if (isRecordId(id) && isPostingProfile(profile)) out[id] = profile;
    return out;
  }

  async postingProfileVersions(): Promise<PostingProfileVersion[]> {
    const stored = await readJson<{ history?: PostingProfileVersion[] }>(
      join(this.root, "posting-profiles.json"),
    );
    if (
      stored?.history !== undefined &&
      (!Array.isArray(stored.history) ||
        !stored.history.every(isPostingProfileVersion))
    )
      throw new Error("posting_profile.history_invalid");
    return stored?.history ?? [];
  }

  async savePostingProfile(
    id: string,
    profile: PostingProfile | null,
  ): Promise<void> {
    if (!isRecordId(id)) return;
    const write = this.postingProfileWrite.then(async () => {
      const file = join(this.root, "posting-profiles.json");
      const text = await readFile(file, "utf8").catch((error: unknown) => {
        if ((error as { code?: string }).code === "ENOENT") return "{}";
        throw error;
      });
      const stored = JSON.parse(text) as { history?: PostingProfileVersion[] };
      if (
        stored.history !== undefined &&
        (!Array.isArray(stored.history) ||
          !stored.history.every(isPostingProfileVersion))
      )
        throw new Error("posting_profile.history_invalid");
      const history = stored.history ?? [];
      const profiles = await this.postingProfiles();
      const previous = profiles[id];
      const version =
        Math.max(
          previous?.version ?? (previous ? 1 : 0),
          ...history
            .filter((one) => one.employeeId === id)
            .map((one) => one.version),
          0,
        ) + 1;
      const next = profile ? { ...profile, version } : null;
      if (next) profiles[id] = next;
      else delete profiles[id];
      await writeJson(file, {
        schemaVersion: 1,
        profiles,
        history: [
          ...history,
          {
            employeeId: id,
            version,
            profile: next,
            at: profile?.setAt ?? this.now().toISOString(),
          },
        ],
      });
    });
    this.postingProfileWrite = write.catch(() => undefined);
    await write;
  }

  /**
   * Everything one employee's posting experience holds, oldest first. Lines
   * cut short by a crash are skipped; the rest is kept as recorded.
   */
  async postingRecords(id: string): Promise<PostingRecord[]> {
    if (!isRecordId(id)) return [];
    return (
      await readLines(join(this.employeeDir(id), "posting-experience.jsonl"))
    ).filter(isPostingRecord);
  }

  /**
   * Appends one record, with the next seq and never the same id twice. Writes
   * for one employee go one at a time, so two posts published together cannot
   * take the same seq.
   */
  async addPostingRecord(
    id: string,
    draft: PostingRecordDraft,
  ): Promise<PostingRecord> {
    const run = (this.postingWrites.get(id) ?? Promise.resolve()).then(
      async () => {
        const records = await this.postingRecords(id);
        const existing = records.find((one) => one.id === draft.id);
        if (existing) return existing;
        const record = { ...draft, seq: lastSeq(records) + 1 } as PostingRecord;
        await mkdir(this.employeeDir(id), { recursive: true });
        await appendFile(
          join(this.employeeDir(id), "posting-experience.jsonl"),
          `${JSON.stringify(record)}\n`,
          "utf8",
        );
        return record;
      },
    );
    this.postingWrites.set(
      id,
      run.catch(() => undefined),
    );
    return await run;
  }

  /**
   * Every model trial the company recorded, oldest first (ADR 0202). Lines
   * cut short by a crash are skipped.
   */
  async toolTrials(): Promise<ToolTrial[]> {
    return (await readLines(join(this.root, "tool-trials.jsonl"))).filter(
      isToolTrial,
    );
  }

  /**
   * Appends one trial with the next seq, and never the same id twice. Writes
   * go one at a time, so two trials recorded together cannot share a seq.
   */
  async addToolTrial(draft: ToolTrialDraft): Promise<ToolTrial> {
    const run = this.toolTrialWrite.then(async () => {
      const trials = await this.toolTrials();
      const existing = trials.find((one) => one.id === draft.id);
      if (existing) return existing;
      const seq = trials.reduce((most, one) => Math.max(most, one.seq), 0) + 1;
      const trial: ToolTrial = { ...draft, seq };
      await mkdir(this.root, { recursive: true });
      await appendFile(
        join(this.root, "tool-trials.jsonl"),
        `${JSON.stringify(trial)}\n`,
        "utf8",
      );
      return trial;
    });
    this.toolTrialWrite = run.catch(() => undefined);
    return await run;
  }

  async assignments(): Promise<Assignment[]> {
    const stored = await readJson<{ pairs?: unknown }>(
      join(this.root, "assignments.json"),
    );
    return Array.isArray(stored?.pairs)
      ? stored.pairs.filter(isAssignment)
      : [];
  }

  async saveAssignments(list: readonly Assignment[]): Promise<void> {
    await writeJson(join(this.root, "assignments.json"), { pairs: list });
  }

  /** How the owner is called (ADR 0102). The ntfy topic is kept only here. */
  async attentionSettings(): Promise<AttentionSettings> {
    return attentionSettingsFrom(
      await readJson<unknown>(join(this.root, "attention.json")),
    );
  }

  async saveAttentionSettings(settings: AttentionSettings): Promise<void> {
    await writeJson(join(this.root, "attention.json"), settings);
  }

  async onLeave(): Promise<string[]> {
    const stored = await readJson<{ ids?: unknown }>(
      join(this.root, "leave.json"),
    );
    return Array.isArray(stored?.ids)
      ? stored.ids.filter((id): id is string => typeof id === "string")
      : [];
  }

  async setLeave(id: string, on: boolean): Promise<void> {
    const ids = new Set(await this.onLeave());
    if (on) ids.add(id);
    else ids.delete(id);
    await writeJson(join(this.root, "leave.json"), { ids: [...ids] });
  }

  async dismiss(id: string): Promise<boolean> {
    if (!(await this.employee(id))) return false;
    const formerDir = join(this.root, "former");
    await mkdir(formerDir, { recursive: true });
    await rename(this.employeeDir(id), join(formerDir, id));
    await this.setLeave(id, false);
    return true;
  }

  /**
   * Where a room's moved pieces are kept (ADR 0179): the default room's in
   * `layout.json` as ever, another's in a file of its own.
   */
  private layoutFile(room: string): string {
    if (room === DEFAULT_ROOM) return join(this.root, "layout.json");
    if (!isRoomId(room)) throw new Error("Not a room's id.");
    return join(this.root, "layouts", `${room}.json`);
  }

  async layout(room: string = DEFAULT_ROOM): Promise<RoomLayout> {
    const stored = await readJson<{ moved?: Record<string, unknown> }>(
      this.layoutFile(room),
    );
    const out: Record<string, { x: number; y: number }> = {};
    for (const [key, at] of Object.entries(stored?.moved ?? {})) {
      // Anywhere the longest room reaches (ADR 0149): the room is never made
      // shorter over what stands in it, so this is the room as it is.
      if (isLayoutMove(key, at, MAX_ROOM_EXTRA)) {
        const { x, y } = at as { x: number; y: number };
        out[key] = { x, y };
      }
    }
    return out;
  }

  async saveLayout(
    layout: RoomLayout,
    room: string = DEFAULT_ROOM,
  ): Promise<void> {
    const file = this.layoutFile(room);
    await mkdir(dirname(file), { recursive: true });
    await writeJson(file, { moved: layout });
  }

  /** The broken `rooms.json` already reported, so each is reported once. */
  private brokenRooms: string | null = null;

  /**
   * The rooms in `rooms.json` (ADR 0179). One that cannot be read is left as
   * it is and reported in the diagnostics; the company is its one room then.
   */
  async savedRooms(): Promise<RoomsFile> {
    let text: string;
    try {
      text = await readFile(join(this.root, "rooms.json"), "utf8");
    } catch (error) {
      if ((error as { code?: unknown }).code === "ENOENT")
        return { state: "none" };
      throw error;
    }
    let found: SavedRooms | string;
    try {
      found = savedRoomsFrom(JSON.parse(text));
    } catch {
      found = "not JSON";
    }
    if (typeof found !== "string") return { state: "kept", rooms: found };
    if (this.brokenRooms !== text) {
      this.brokenRooms = text;
      await this.diagnose(new Error(`rooms.json was not read: ${found}`));
    }
    return { state: "broken" };
  }

  async saveRooms(rooms: SavedRooms): Promise<void> {
    await writeJson(join(this.root, "rooms.json"), rooms);
  }

  async keepBeforeRooms(at: string): Promise<void> {
    const to = join(
      this.root,
      "backups",
      `before-rooms-${at.replace(/[^0-9TZ]/gu, "-")}`,
    );
    const keep = async (from: string, into: string) => {
      await mkdir(dirname(into), { recursive: true });
      try {
        await copyFile(from, into);
      } catch (error) {
        // Not every company has every file.
        if ((error as { code?: unknown }).code !== "ENOENT") throw error;
      }
    };
    for (const file of [
      "organization.json",
      "settings.json",
      "layout.json",
      "teams.json",
      "projects.json",
    ]) {
      await keep(join(this.root, file), join(to, file));
    }
    for (const { id } of await this.employees()) {
      await keep(
        join(this.employeeDir(id), "profile.json"),
        join(to, "employees", id, "profile.json"),
      );
    }
  }

  async saveModelInUse(id: string, model: string): Promise<void> {
    const models = await this.modelsInUse();
    if (models[id] === model) return;
    await writeJson(join(this.root, "models.json"), {
      models: { ...models, [id]: model },
    });
  }

  async companyRecord(name: RecordName): Promise<unknown> {
    if (name === "conversations") {
      try {
        const data: unknown = JSON.parse(
          await readFile(join(this.root, "conversations.json"), "utf8"),
        );
        if (data === null) throw new Error();
        return data;
      } catch (error) {
        if (
          error instanceof Error &&
          "code" in error &&
          error.code === "ENOENT"
        )
          return null;
        throw new Error("本人の会話の台帳を確認できません。", { cause: error });
      }
    }
    return await readJson<unknown>(join(this.root, `${name}.json`));
  }

  async saveCompanyRecord(name: RecordName, value: unknown): Promise<void> {
    await writeJson(join(this.root, `${name}.json`), value);
  }

  async notices(): Promise<WorkNotice[]> {
    const stored = await readJson<{ notices?: unknown }>(
      join(this.root, "notices.json"),
    );
    return Array.isArray(stored?.notices)
      ? stored.notices.filter(isWorkNotice)
      : [];
  }

  async saveNotices(list: readonly WorkNotice[]): Promise<void> {
    await writeJson(join(this.root, "notices.json"), { notices: list });
  }

  async toolToken(id: string): Promise<string> {
    const file = join(this.employeeDir(id), "tool-token.json");
    const stored = await readJson<{ token?: unknown }>(file);
    if (typeof stored?.token === "string" && stored.token.length >= 32) {
      return stored.token;
    }
    const token =
      randomUUID().replace(/-/gu, "") + randomUUID().replace(/-/gu, "");
    await writeJson(file, { token });
    return token;
  }

  async tokens(id: string): Promise<TokenTotals> {
    return (
      (await readJson<TokenTotals>(join(this.employeeDir(id), "usage.json"))) ??
      NO_TOKENS
    );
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
      const file = join(this.employeeDir(id), "usage-runs.jsonl");
      let kept = "";
      try {
        kept = await readFile(file, "utf8");
      } catch {
        // None recorded yet.
      }
      const tag = `"runId":${JSON.stringify(record.runId)}`;
      if (kept.split("\n").some((line) => line.includes(tag)))
        return await this.tokens(id);
      await mkdir(this.employeeDir(id), { recursive: true });
      await appendFile(file, `${JSON.stringify(record)}\n`, "utf8");
    }
    const next = addTokens(await this.tokens(id), run);
    await writeJson(join(this.employeeDir(id), "usage.json"), next);
    return next;
  }

  async projects(): Promise<Project[]> {
    const stored = await readJson<{ projects?: unknown }>(
      join(this.root, "projects.json"),
    );
    return (Array.isArray(stored?.projects) ? stored.projects : []).filter(
      isProject,
    );
  }

  async setProjectRoom(id: string, room: string): Promise<Project | null> {
    const projects = await this.projects();
    const found = projects.find((one) => one.id === id);
    if (!found) return null;
    const { room: _was, ...rest } = found;
    void _was;
    const next: Project = { ...rest, ...roomMark(room) };
    await writeJson(join(this.root, "projects.json"), {
      projects: projects.map((one) => (one.id === id ? next : one)),
    });
    return next;
  }

  async addProject(input: {
    name: string;
    folder: string;
    atlasCard: string;
    room?: string;
  }): Promise<Project> {
    let folder: Awaited<ReturnType<typeof stat>>;
    try {
      folder = await stat(input.folder);
    } catch {
      throw new ServiceRefusal(`そのフォルダが見つかりません: ${input.folder}`);
    }
    if (!folder.isDirectory())
      throw new ServiceRefusal(`フォルダではありません: ${input.folder}`);
    if (
      /[\\/]\.(?:ssh|aws|gnupg|codex|claude)(?:[\\/]|$)/iu.test(input.folder)
    ) {
      throw new ServiceRefusal(
        "鍵や設定のフォルダは、プロジェクトにできません。",
      );
    }
    const project: Project = {
      ...input,
      id: randomUUID(),
      createdAt: this.now().toISOString(),
    };
    const kept = (await this.projects()).filter(
      (one) => one.folder.toLowerCase() !== input.folder.toLowerCase(),
    );
    await writeJson(join(this.root, "projects.json"), {
      projects: [...kept, project],
    });
    return project;
  }

  async duties(employeeId: string): Promise<Duty[]> {
    if (!isRecordId(employeeId)) return [];
    const stored = await readJson<{ duties?: unknown }>(
      join(this.employeeDir(employeeId), "duties.json"),
    );
    return (Array.isArray(stored?.duties) ? stored.duties : []).filter(isDuty);
  }

  async saveDuties(employeeId: string, duties: readonly Duty[]): Promise<void> {
    if (!isRecordId(employeeId)) return;
    await writeJson(join(this.employeeDir(employeeId), "duties.json"), {
      duties: duties.slice(-DUTIES_KEPT),
    });
  }

  /** The work states OpenCEO keeps (ADR 0124). */
  async publicationAttempts(): Promise<string[]> {
    const entries = await readLines(
      join(this.root, "publication-attempts.jsonl"),
    );
    return [
      ...new Set(
        entries.flatMap((one) => {
          const id =
            one && typeof one === "object" && "turnId" in one
              ? one.turnId
              : null;
          return isRecordId(id) ? [id] : [];
        }),
      ),
    ];
  }
  async notePublicationAttempt(turnId: string): Promise<void> {
    if (!isRecordId(turnId))
      throw new Error("publication_attempt.turn_invalid");
    await mkdir(this.root, { recursive: true });
    await appendFile(
      join(this.root, "publication-attempts.jsonl"),
      `${JSON.stringify({ schemaVersion: 1, turnId, at: this.now().toISOString() })}\n`,
      "utf8",
    );
  }

  async workStates(): Promise<WorkState[]> {
    const stored = await readJson<{ states?: unknown }>(
      join(this.root, "work-states.json"),
    );
    return (Array.isArray(stored?.states) ? stored.states : []).filter(
      isWorkState,
    );
  }

  /**
   * Keeps the states, and every written version in a log beside them, so
   * how a piece of work moved can be read back (ADR 0124).
   */
  async saveWorkStates(
    states: readonly WorkState[],
    written: WorkState,
  ): Promise<void> {
    await mkdir(this.root, { recursive: true });
    await appendFile(
      join(this.root, "work-states.jsonl"),
      `${JSON.stringify(written)}
`,
      "utf8",
    );
    await writeJson(join(this.root, "work-states.json"), { states });
  }

  async workStateVersions(): Promise<WorkState[]> {
    return (await readLines(join(this.root, "work-states.jsonl"))).filter(
      isWorkState,
    );
  }

  /** How each employee's conversation goes on (ADR 0129). */
  async conversationModes(): Promise<Record<string, ConversationMode>> {
    const stored = await readJson<{ modes?: Record<string, unknown> }>(
      join(this.root, "conversation-modes.json"),
    );
    const out: Record<string, ConversationMode> = {};
    for (const [id, mode] of Object.entries(stored?.modes ?? {}))
      if (isRecordId(id) && isConversationMode(mode)) out[id] = mode;
    return out;
  }

  async setConversationMode(id: string, mode: ConversationMode): Promise<void> {
    await writeJson(join(this.root, "conversation-modes.json"), {
      modes: { ...(await this.conversationModes()), [id]: mode },
    });
  }

  /** Whether each employee's room offers the Artifact tools (ADR 0165). */
  async artifactSettings(): Promise<Record<string, ArtifactSetting>> {
    const stored = await readJson<{ rooms?: Record<string, unknown> }>(
      join(this.root, "artifact.json"),
    );
    const out: Record<string, ArtifactSetting> = {};
    for (const [id, value] of Object.entries(stored?.rooms ?? {}))
      if (isRecordId(id) && isArtifactSetting(value)) out[id] = value;
    return out;
  }

  async setArtifactSetting(id: string, value: ArtifactSetting): Promise<void> {
    await writeJson(join(this.root, "artifact.json"), {
      rooms: { ...(await this.artifactSettings()), [id]: value },
    });
  }

  /**
   * The room's `.claude/settings.json`, changed by `change` (ADR 0165): left
   * alone when it says the same, not made when `change` gives null.
   */
  async furnishRoomSettings(
    id: string,
    change: (existing: unknown) => Record<string, unknown> | null,
  ): Promise<void> {
    const file = join(this.roomOf(id), ".claude", "settings.json");
    const raw = await readFile(file, "utf8").catch(() => null);
    let existing: unknown = null;
    if (raw !== null) {
      try {
        existing = JSON.parse(raw) as unknown;
      } catch {
        // Not JSON: left as it is rather than written over.
        return;
      }
    }
    const next = change(existing);
    if (next === null) return;
    const text = `${JSON.stringify(next, null, 2)}\n`;
    if (raw === text) return;
    await mkdir(join(this.roomOf(id), ".claude"), { recursive: true });
    await writeAtomically(file, text);
  }

  /** One ended turn, once, in turn-measures.jsonl (ADR 0129). */
  async addTurnMeasure(record: TurnMeasure): Promise<void> {
    const file = join(this.root, "turn-measures.jsonl");
    const tag = `"turnId":${JSON.stringify(record.turnId)}`;
    let kept = "";
    try {
      kept = await readFile(file, "utf8");
    } catch {
      // None recorded yet.
    }
    if (kept.split("\n").some((line) => line.includes(tag))) return;
    await mkdir(this.root, { recursive: true });
    await appendFile(file, `${JSON.stringify(record)}\n`, "utf8");
  }

  async turnMeasures(): Promise<TurnMeasure[]> {
    return (await readLines(join(this.root, "turn-measures.jsonl"))).filter(
      isTurnMeasure,
    );
  }

  async foundations(): Promise<Foundations> {
    const stored = await readJson<unknown>(join(this.root, "foundations.json"));
    return isFoundations(stored) ? stored : NO_FOUNDATIONS;
  }

  async saveFoundations(state: Foundations): Promise<void> {
    await writeJson(join(this.root, "foundations.json"), state);
  }

  async setProjectOneAtATime(id: string, on: boolean): Promise<Project | null> {
    const projects = await this.projects();
    const found = projects.find((one) => one.id === id);
    if (!found) return null;
    const next: Project = { ...found, oneAtATime: on };
    await writeJson(join(this.root, "projects.json"), {
      projects: projects.map((one) => (one.id === id ? next : one)),
    });
    return next;
  }

  async pages(): Promise<Page[]> {
    const stored = await readJson<{ pages?: unknown }>(
      join(this.root, "pages.json"),
    );
    return (Array.isArray(stored?.pages) ? stored.pages : []).filter(isPage);
  }

  async savePages(pages: readonly Page[]): Promise<void> {
    await writeJson(join(this.root, "pages.json"), {
      pages: [...pages],
    });
  }

  async setProjectShared(id: string, shared: boolean): Promise<Project | null> {
    const projects = await this.projects();
    const found = projects.find((one) => one.id === id);
    if (!found) return null;
    const next: Project = { ...found, shared };
    await writeJson(join(this.root, "projects.json"), {
      projects: projects.map((one) => (one.id === id ? next : one)),
    });
    return next;
  }

  async appendLog(entry: Omit<LogEntry, "at">): Promise<LogEntry> {
    const from = await this.employee(entry.from);
    const room = roomSaidIn(from, from ? null : await this.employee(entry.to));
    const full: LogEntry = { at: this.now().toISOString(), ...room, ...entry };
    await mkdir(this.root, { recursive: true });
    await appendFile(
      join(this.root, "company-log.jsonl"),
      `${JSON.stringify(full)}\n`,
      "utf8",
    );
    return full;
  }

  async companyLog(limit = 200): Promise<LogEntry[]> {
    let text: string;
    try {
      text = await readFile(join(this.root, "company-log.jsonl"), "utf8");
    } catch {
      return [];
    }
    const entries: LogEntry[] = [];
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      try {
        const value = JSON.parse(line) as unknown;
        if (isLogEntry(value)) entries.push(value);
      } catch {
        // A torn last line from a crash is skipped, not repaired.
      }
    }
    return entries.slice(-Math.max(1, limit));
  }

  async organization(): Promise<Organization> {
    const stored = await readJson<{ roles?: unknown; secretary?: unknown }>(
      join(this.root, "organization.json"),
    );
    const raw = (stored?.roles ?? {}) as Record<string, unknown>;
    const roles: Record<string, Role> = {};
    for (const [id, role] of Object.entries(raw)) {
      if (isRecordId(id) && isRole(role)) roles[id] = role;
    }
    const secretary =
      typeof stored?.secretary === "string" && isRecordId(stored.secretary)
        ? stored.secretary
        : null;
    if (!Object.keys(roles).length && !secretary) return NO_ORGANIZATION;
    return { roles, ...(secretary ? { secretary } : {}) };
  }

  async setRole(employeeId: string, role: Role): Promise<Organization> {
    const current = await this.organization();
    const next = {
      ...current,
      roles: { ...current.roles, [employeeId]: role },
    };
    await writeJson(join(this.root, "organization.json"), next);
    return next;
  }

  async setSecretary(employeeId: string | null): Promise<Organization> {
    const next = {
      roles: (await this.organization()).roles,
      ...(employeeId ? { secretary: employeeId } : {}),
    };
    await writeJson(join(this.root, "organization.json"), next);
    return next;
  }

  async orgTable(): Promise<OrgTable | null> {
    const stored = await readJson<{ updatedAt?: unknown }>(
      join(this.root, "org-table.json"),
    );
    if (!stored || typeof stored.updatedAt !== "string") return null;
    const table = orgTableFrom(stored, stored.updatedAt);
    return typeof table === "string" ? null : table;
  }

  async saveOrgTable(table: OrgTable): Promise<void> {
    await writeJson(join(this.root, "org-table.json"), table);
  }

  async teams(profiles?: readonly HiredEmployee[]): Promise<Teams> {
    const stored = await readJson<unknown>(join(this.root, "teams.json"));
    if (!stored) return NO_TEAMS;
    return keptTeams(
      stored,
      (profiles ?? (await this.employees())).map((one) => one.id),
    );
  }

  async saveTeams(teams: Teams): Promise<void> {
    await writeJson(join(this.root, "teams.json"), teams);
  }

  teamColourSlots(ids: readonly string[]): Promise<TeamColourSlots> {
    // Polls from a PC and a phone may arrive together. Allocate and persist
    // before either sees a new colour, rather than racing two first reads.
    const result = this.colourWrite.then(async () => {
      const file = join(this.root, "team-colours.json");
      const text = await readFile(file, "utf8").catch((error: unknown) => {
        if (
          error &&
          typeof error === "object" &&
          "code" in error &&
          error.code === "ENOENT"
        )
          return null;
        throw error;
      });
      const kept = readTeamColourSlots(text === null ? null : JSON.parse(text));
      const next = allocateTeamColours(kept, ids);
      if (Object.keys(next).length !== Object.keys(kept).length) {
        await writeJson(file, { version: 1, slots: next });
      }
      return next;
    });
    // A caller sees any write error; subsequent polls may try again.
    this.colourWrite = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  async improvements(): Promise<Improvements> {
    const stored = await readJson<unknown>(
      join(this.root, "improvements.json"),
    );
    if (!isImprovements(stored)) return NO_IMPROVEMENTS;
    return {
      practices: stored.practices.filter(isPractice),
      proposals: stored.proposals.filter(isProposal),
      sinceRetrospective: stored.sinceRetrospective,
      lastRetrospectiveAt:
        typeof stored.lastRetrospectiveAt === "string"
          ? stored.lastRetrospectiveAt
          : null,
      ...(stored.auto === false ? { auto: false } : {}),
    };
  }

  async saveImprovements(next: Improvements): Promise<void> {
    await writeJson(join(this.root, "improvements.json"), next);
  }

  async ledger(): Promise<PostedTransaction[]> {
    let text: string;
    try {
      text = await readFile(join(this.root, "ledger.jsonl"), "utf8");
    } catch {
      return [];
    }
    const out: PostedTransaction[] = [];
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      try {
        const posted = fromWire(JSON.parse(line) as unknown);
        if (posted) out.push(posted);
      } catch {
        // A torn last line from a crash is skipped, not repaired.
      }
    }
    return out;
  }

  async post(drafts: readonly DraftTransaction[]): Promise<void> {
    if (drafts.length === 0) return;
    const known = new Set(
      (await this.ledger()).map((one) => one.source.reference),
    );
    await mkdir(this.root, { recursive: true });
    for (const draft of drafts) {
      if (known.has(draft.source.reference)) continue;
      const posted = postTransaction(
        draft,
        randomUUID(),
        utcTimestamp(this.now().toISOString()),
      );
      await appendFile(
        join(this.root, "ledger.jsonl"),
        `${JSON.stringify(toWire(posted))}\n`,
        "utf8",
      );
      known.add(draft.source.reference);
    }
  }

  async saveTurn(turn: TurnView): Promise<void> {
    const file = join(this.root, "turns", `${turn.id}.json`);
    await writeJson(file, turn);
    // What was just written is what the next look finds, without reading
    // it back (11/07 lag).
    const written = await stat(file).catch(() => null);
    if (written)
      this.turnCache.set(`${turn.id}.json`, {
        mtimeMs: written.mtimeMs,
        size: written.size,
        turn,
      });
  }

  async turn(id: string): Promise<TurnView | null> {
    if (!isRecordId(id)) return null;
    return await readJson<TurnView>(join(this.root, "turns", `${id}.json`));
  }

  /**
   * Turns read before, by file name, with the file's time and size then.
   * A file that still has both is not read again; one written since, by
   * this process or another, is (11/07 lag: every look used to read and
   * parse every turn, about 46 times for one office refresh).
   */
  private readonly turnCache = new Map<
    string,
    { mtimeMs: number; size: number; turn: TurnView | null }
  >();

  /** Every saved exchange, grouped by employee, in one look. */
  async turnsByEmployee(): Promise<ReadonlyMap<string, readonly TurnView[]>> {
    const dir = join(this.root, "turns");
    let names: string[];
    try {
      names = (await readdir(dir)).filter((name) => name.endsWith(".json"));
    } catch {
      return new Map();
    }
    const present = new Set(names);
    for (const name of [...this.turnCache.keys()]) {
      if (!present.has(name)) this.turnCache.delete(name);
    }
    // Keep the file queue available to individual reads (including the
    // relay) even on a cold start. Preserve readdir order for tied turns.
    const turns: (TurnView | null)[] = [];
    const width = 32;
    for (let offset = 0; offset < names.length; offset += width) {
      turns.push(
        ...(await Promise.all(
          names
            .slice(offset, offset + width)
            .map(async (name): Promise<TurnView | null> => {
              if (!isRecordId(name.slice(0, -5))) return null;
              const file = join(dir, name);
              const now = await stat(file).catch(() => null);
              if (!now) return null;
              const kept = this.turnCache.get(name);
              if (
                kept &&
                kept.mtimeMs === now.mtimeMs &&
                kept.size === now.size
              )
                return kept.turn;
              const turn = await readJson<TurnView>(file);
              this.turnCache.set(name, {
                mtimeMs: now.mtimeMs,
                size: now.size,
                turn,
              });
              return turn;
            }),
        )),
      );
    }
    const out = new Map<string, TurnView[]>();
    for (const turn of turns) {
      if (!turn || typeof turn.employeeId !== "string") continue;
      const list = out.get(turn.employeeId);
      if (list) list.push(turn);
      else out.set(turn.employeeId, [turn]);
    }
    return out;
  }

  /** Every exchange with somebody, in no particular order. */
  async turnsOf(employeeId: string): Promise<TurnView[]> {
    return [...((await this.turnsByEmployee()).get(employeeId) ?? [])];
  }

  /** The newest exchange with somebody, finished or not. */
  async latestTurn(employeeId: string): Promise<TurnView | null> {
    return (await this.latestTurns(employeeId)).latest;
  }

  /** The newest exchange, and the newest that answers the owner (ADR 0104). */
  async latestTurns(
    employeeId: string,
  ): Promise<{ latest: TurnView | null; owner: TurnView | null }> {
    return newestOf((await this.turnsByEmployee()).get(employeeId) ?? []);
  }

  /** What each employee said they wait for (ADR 0104). */
  async waitNotes(): Promise<Record<string, WaitNote>> {
    const stored = await readJson<Record<string, unknown>>(
      join(this.root, "waits.json"),
    );
    const out: Record<string, WaitNote> = {};
    for (const [id, note] of Object.entries(stored ?? {})) {
      if (isRecordId(id) && isWaitNote(note)) out[id] = note;
    }
    return out;
  }

  async saveWaitNotes(
    notes: Readonly<Record<string, WaitNote>>,
  ): Promise<void> {
    await writeJson(join(this.root, "waits.json"), notes);
  }

  /**
   * Writes each removed note to `waits-removed.jsonl` first, then the notes
   * left to `waits.json` (ADR 0128). A crash between the two leaves the note
   * in both, and it is removed again, not lost unrecorded.
   */
  async removeWaitNotes(
    kept: Readonly<Record<string, WaitNote>>,
    removed: readonly RemovedWaitNote[],
  ): Promise<void> {
    await mkdir(this.root, { recursive: true });
    if (removed.length > 0)
      await appendFile(
        join(this.root, "waits-removed.jsonl"),
        removed.map((one) => `${JSON.stringify(one)}\n`).join(""),
        "utf8",
      );
    await writeJson(join(this.root, "waits.json"), kept);
  }

  /** Writes a file into somebody's room, where their runs start. */
  /**
   * Keeps an image the owner attached, in the employee's room, where their
   * runs can open it (CO-067). Returns where it is. The name is OpenCEO's.
   */
  async saveImage(
    id: string,
    name: string,
    bytes: Uint8Array,
  ): Promise<string> {
    if (!isImageName(name)) throw new Error("Not an image name.");
    const dir = join(this.roomOf(id), "images");
    await mkdir(dir, { recursive: true });
    const file = join(dir, name);
    await writeFile(file, bytes, { flag: "wx" });
    return file;
  }

  /** Where a kept image of this employee's is, or null when there is none. */
  async imageOf(id: string, name: string): Promise<string | null> {
    if (!isImageName(name)) return null;
    const file = join(this.roomOf(id), "images", name);
    try {
      return (await stat(file)).isFile() ? file : null;
    } catch {
      return null;
    }
  }

  async furnishRoom(id: string, file: string, text: string): Promise<void> {
    if (!/^[A-Za-z0-9._-]+$/u.test(file)) throw new Error("Not a file name.");
    const room = this.roomOf(id);
    await mkdir(room, { recursive: true });
    // Left alone when it says the same (ADR 0113).
    const kept = await readFile(join(room, file), "utf8").catch(() => null);
    if (kept === text) return;
    await writeAtomically(join(room, file), text);
  }
}

function profileFrom(raw: Record<string, unknown>): HiredEmployee | null {
  const text = (key: string): string | null =>
    typeof raw[key] === "string" ? raw[key] : null;
  const id = text("id");
  const name = text("name");
  const look = text("look");
  const agency = raw["agency"];
  const tool = raw["tool"];
  const hiredAt = text("hiredAt");
  if (
    !id ||
    !name ||
    !look ||
    !hiredAt ||
    !isAgencyKind(agency) ||
    !isToolKind(tool)
  ) {
    return null;
  }
  return {
    id,
    name,
    look,
    agency,
    tool,
    ...(tool === "outside" && text("mailbox")
      ? { mailbox: text("mailbox")! }
      : {}),
    model: text("model") ?? "",
    effort: text("effort") ?? "",
    hiredAt,
    ...(isRoomId(raw["room"]) ? roomMark(raw["room"]) : {}),
  };
}

export async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as T;
  } catch {
    return null;
  }
}

/** Each line of a JSON-lines file that parses; none when it is not there. */
async function readLines(file: string): Promise<unknown[]> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch {
    return [];
  }
  const out: unknown[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      // A line cut short by a crash is skipped.
    }
  }
  return out;
}

export async function writeJson(file: string, value: unknown): Promise<void> {
  await writeAtomically(file, `${JSON.stringify(value, null, 2)}\n`);
}

async function writeAtomically(file: string, text: string): Promise<void> {
  const dir = file.slice(
    0,
    Math.max(file.lastIndexOf("/"), file.lastIndexOf("\\")),
  );
  if (dir) await mkdir(dir, { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  await writeFile(temporary, text, "utf8");
  await renameRetrying(temporary, file);
}

/**
 * On Windows a rename onto a file another write or a read has open fails for
 * a moment (EPERM, EACCES, EBUSY), as two requests at once — the PC and a
 * phone — can make happen. Tried again briefly; any other error, or one that
 * lasts, is thrown as it was.
 */
async function renameRetrying(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      const passing = code === "EPERM" || code === "EACCES" || code === "EBUSY";
      if (!passing || attempt >= 20) throw error;
      await new Promise((resolve) => setTimeout(resolve, 10 + attempt * 10));
    }
  }
}
