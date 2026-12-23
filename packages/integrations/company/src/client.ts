import type { CompanyService } from "./service.ts";
import type { ScheduleRunsView } from "./schedule-runs.ts";
import type { OrgTable } from "./org-table.ts";
import type { RequestsView } from "./request-list.ts";
import type { TeamDraft, TeamsView } from "./teams.ts";
import type { LogEntry } from "./conversation.ts";
import type { LedgerView } from "./ledger.ts";
import type { DreamingView } from "./posting-memory.ts";
import type { ImprovementView } from "./improvement-view.ts";
import type {
  AttentionView,
  AutonomyChange,
  BroadcastView,
  CompanyView,
  DeviceSummary,
  EmployeeView,
  HireRequest,
  MemoryView,
  ModelCatalogue,
  ModelChoices,
  PairingView,
  RoomsChangedView,
  TurnView,
  WakeView,
  ImprovementsView,
  PermissionsView,
  PublicationBinding,
  ScheduleView,
} from "./types.ts";

/**
 * The server would answer, but not this browser: a phone that is not paired,
 * or whose pairing the owner took back (ADR 0057).
 */
export class PairingNeeded extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PairingNeeded";
  }
}

/**
 * The browser's side of the company.
 *
 * The office talks only to OpenCEO's own server, on the same origin. The
 * server is what reaches Mind Atlas; nothing here ever addresses the bridge.
 */
export class CompanyClient {
  private readonly base: string;
  /**
   * Counts words this tab sent. A look asked before the newest was sent
   * can come back after it with the employee still free, and is not shown
   * (11/07: the desk went back to 待機中 after a request).
   */
  private sent = 0;
  /** Watches to ask again at once, after words were sent. */
  private readonly wakers = new Set<() => void>();

  constructor(base = "/api/company") {
    this.base = base;
  }

  async nativeDesk(body: unknown) {
    const answer = await this.call<ConversationResponse>("/conversations", {
      method: "POST",
      body,
    });
    if ("on" in answer) this.sent += 1;
    return answer;
  }
  private async call<T>(
    path: string,
    /** `type` sends `body` as it is, under that type: an image (CO-067). */
    init?: { method: string; body: unknown; type?: string },
  ): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${this.base}${path}`, {
        method: init?.method ?? "GET",
        headers: init
          ? {
              "content-type": init.type ?? "application/json",
              ...(path === "/conversations"
                ? { "x-openceo-owner": "conversations" }
                : {}),
            }
          : {},
        ...(init
          ? {
              body: init.type ? (init.body as Blob) : JSON.stringify(init.body),
            }
          : {}),
        cache: "no-store",
      });
    } catch {
      const failure = new Error("OpenCEO のサーバーに届きません。");
      if (path === "/conversations") failure.name = "ConversationOffline";
      throw failure;
    }
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const message =
        body && typeof body === "object" && "error" in body
          ? String((body as { error: unknown }).error)
          : `うまくいきませんでした（${response.status}）`;
      if (
        response.status === 401 &&
        body &&
        typeof body === "object" &&
        (body as { signIn?: unknown }).signIn === true
      ) {
        throw new PairingNeeded(message);
      }
      throw new Error(message);
    }
    return body as T;
  }

  /**
   * Whether this tab shows notifications itself (CO-076). Said with every
   * look, so OpenCEO on the PC leaves calling the owner to this tab.
   */
  notifies: () => boolean = () => false;

  /**
   * This tab's own id, said with `notify=1`: OpenCEO counts each tab on
   * its own, so one closed does not hide another still open (CO-106).
   */
  tab = "";

  view(): Promise<CompanyView> {
    return this.call<CompanyView>(
      this.notifies()
        ? `?notify=1${this.tab ? `&tab=${encodeURIComponent(this.tab)}` : ""}`
        : "",
    );
  }

  /**
   * This tab is closing (CO-106): from now on Windows notifications call
   * the owner again, unless another tab is open. Sent so that it still
   * goes out while the tab closes; nothing waits for the answer.
   */
  leave(): void {
    if (!this.tab) return;
    try {
      void fetch(`${this.base}/tab`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tab: this.tab }),
        keepalive: true,
      }).catch(() => undefined);
    } catch {
      // A tab already gone.
    }
  }

  /**
   * What became of a call this tab was left (CO-113). Lost on the way, the
   * call goes out as a Windows notification when its time is up.
   */
  tabNotice(
    call: string,
    outcome: "shown" | "in-front" | "failed",
    reason = "",
  ): void {
    try {
      void fetch(`${this.base}/tab/notice`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ call, outcome, reason }),
        keepalive: true,
      }).catch(() => undefined);
    } catch {
      // A tab already gone.
    }
  }

  hire(request: HireRequest): Promise<EmployeeView> {
    return this.call<EmployeeView>("/employees", {
      method: "POST",
      body: request,
    });
  }

  talk(
    employeeId: string,
    text: string,
    publicationReview?: PublicationBinding,
    images?: readonly string[],
  ): Promise<TurnView> {
    // Counted before it goes: a look already on its way when the answer
    // comes was asked before the words were kept.
    this.sent += 1;
    return this.call<TurnView>(
      `/employees/${encodeURIComponent(employeeId)}/talk`,
      {
        method: "POST",
        body: {
          text,
          ...(publicationReview ? { publicationReview } : {}),
          ...(images && images.length > 0 ? { images } : {}),
        },
      },
    ).then((turn) => {
      this.sent += 1;
      for (const wake of this.wakers) wake();
      return turn;
    });
  }

  /**
   * Sends one image, as its own bytes, for the next words to this employee
   * (CO-067). Returns the name those words carry.
   */
  async attachImage(employeeId: string, file: Blob): Promise<string> {
    const answer = await this.call<{ image: string }>(
      `/employees/${encodeURIComponent(employeeId)}/images`,
      { method: "POST", body: file, type: file.type },
    );
    return answer.image;
  }

  /** How the owner is called (ADR 0102). */
  attention(): Promise<AttentionView> {
    return this.call<AttentionView>("/attention");
  }

  setAttention(change: {
    pc?: boolean;
    phone?: "on" | "off" | "renew";
  }): Promise<AttentionView> {
    return this.call<AttentionView>("/attention", {
      method: "POST",
      body: change,
    });
  }

  testAttention(): Promise<{ sent: string[]; failed: string[] }> {
    return this.call("/attention/test", { method: "POST", body: {} });
  }

  turn(turnId: string): Promise<TurnView> {
    return this.call<TurnView>(`/turns/${encodeURIComponent(turnId)}`);
  }

  memory(employeeId: string): Promise<MemoryView> {
    return this.call<MemoryView>(
      `/employees/${encodeURIComponent(employeeId)}/memory`,
    );
  }

  /** Adds a project: name, folder and Mind Atlas card, one per line. */
  addProject(text: string): Promise<unknown> {
    return this.call("/projects", { method: "POST", body: { text } });
  }

  /** Marks a project a shared foundation, or not (ADR 0095). */
  setProjectShared(projectId: string, shared: boolean): Promise<unknown> {
    return this.call("/projects/shared", {
      method: "POST",
      body: { projectId, shared },
    });
  }

  /** Says which room mostly uses a project (ADR 0179). */
  setProjectRoom(projectId: string, room: string): Promise<unknown> {
    return this.call("/projects/shared", {
      method: "POST",
      body: { projectId, room },
    });
  }

  /** Marks a foundation one that only one may use at a time (ADR 0096). */
  setProjectOneAtATime(projectId: string, on: boolean): Promise<unknown> {
    return this.call("/projects/shared", {
      method: "POST",
      body: { projectId, oneAtATime: on },
    });
  }

  /** Asks an employee to work in a project. */
  work(employeeId: string, projectId: string, text: string): Promise<TurnView> {
    return this.call<TurnView>(
      `/employees/${encodeURIComponent(employeeId)}/work`,
      { method: "POST", body: { projectId, text } },
    );
  }

  /** The owner turns pressing 許可する on everything on or off (ADR 0147). */
  setAutoApprove(on: boolean): Promise<{ autoApprove: boolean }> {
    return this.call<{ autoApprove: boolean }>("/approvals/auto", {
      method: "POST",
      body: { on },
    }).finally(() => {
      // Turning it on may have answered what was waiting.
      this.sent += 1;
      for (const wake of this.wakers) wake();
    });
  }

  /** The owner's decision on a request for approval. */
  decide(
    requestId: string,
    fingerprint: string,
    decision: "allow" | "deny",
  ): Promise<unknown> {
    return this.call("/approvals", {
      method: "POST",
      body: { requestId, fingerprint, decision },
    }).finally(() => {
      // The result may reveal the next approval for the same employee.
      this.sent += 1;
      for (const wake of this.wakers) wake();
    });
  }

  /** Says something to everybody; everybody who can answers. */
  broadcast(text: string): Promise<BroadcastView> {
    return this.call<BroadcastView>("/broadcast", {
      method: "POST",
      body: { text },
    });
  }

  /** Names the owner's secretary, or nobody (ADR 0066). */
  setSecretary(
    employeeId: string | null,
    /** Whose secretary to put down, when nobody is named (ADR 0179). */
    room?: string,
  ): Promise<unknown> {
    return this.call<unknown>("/secretary", {
      method: "POST",
      body: { employeeId, ...(room ? { room } : {}) },
    });
  }

  /**
   * A change to the rooms (ADR 0179). A look asked before it was written
   * would put the rooms back as they were, so it is asked again.
   */
  private changeRooms<T>(path: string, body: unknown): Promise<T> {
    return this.call<T>(path, { method: "POST", body }).finally(() => {
      this.sent += 1;
      for (const wake of this.wakers) wake();
    });
  }

  /** The owner moves an employee to another room (ADR 0179). */
  moveToRoom(employeeId: string, room: string): Promise<EmployeeView> {
    return this.changeRooms(
      `/employees/${encodeURIComponent(employeeId)}/room`,
      { room },
    );
  }

  /** The owner makes an empty room (ADR 0179). */
  makeRoom(name: string): Promise<RoomsChangedView> {
    return this.changeRooms("/rooms", { name });
  }

  /** The owner gives a room another name (ADR 0179). */
  renameRoom(id: string, name: string): Promise<RoomsChangedView> {
    return this.changeRooms(`/rooms/${encodeURIComponent(id)}`, { name });
  }

  /** The owner removes a room nobody and nothing is in (ADR 0179). */
  removeRoom(id: string): Promise<RoomsChangedView> {
    return this.changeRooms(`/rooms/${encodeURIComponent(id)}/remove`, {
      confirm: true,
    });
  }

  /** The company's practices and proposals (ADR 0067). */
  improvements(): Promise<ImprovementsView> {
    return this.call<ImprovementsView>("/improvements");
  }

  /** The owner adopts or declines a proposal. */
  decideImprovement(
    id: string,
    decision: "adopted" | "declined",
  ): Promise<ImprovementsView> {
    return this.call<ImprovementsView>("/improvements", {
      method: "POST",
      body: { id, decision },
    });
  }

  /** The owner asks the secretary to look back now. */
  retrospect(): Promise<TurnView> {
    return this.call<TurnView>("/retrospective", { method: "POST", body: {} });
  }

  /** Renames an employee (ADR 0078). */
  rename(employeeId: string, name: string): Promise<unknown> {
    return this.call<unknown>(
      `/employees/${encodeURIComponent(employeeId)}/name`,
      {
        method: "POST",
        body: { name },
      },
    );
  }

  /** The owner answers a decision an employee asked for (ADR 0153). */
  answerDecision(id: string, option: number): Promise<unknown> {
    return this.call<unknown>(`/decisions/${encodeURIComponent(id)}/answer`, {
      method: "POST",
      body: { option },
    });
  }

  /**
   * Makes somebody an autonomous employee, sets them back to a waiting one,
   * or changes how they are woken (ADR 0153). Only what is given changes.
   */
  setAutonomy(
    employeeId: string,
    change: AutonomyChange,
  ): Promise<EmployeeView> {
    return this.call<EmployeeView>(
      `/employees/${encodeURIComponent(employeeId)}/autonomy`,
      { method: "POST", body: change },
    );
  }

  /** The owner read a morning or evening report (ADR 0153). */
  /** The owner passed an account's check and lifts its hold (ADR 0154). */
  liftAccountHold(account: string): Promise<unknown> {
    return this.call<unknown>("/account-holds/lift", {
      method: "POST",
      body: { account },
    });
  }

  readDigest(id: string): Promise<unknown> {
    return this.call<unknown>(`/digests/${encodeURIComponent(id)}/read`, {
      method: "POST",
      body: {},
    });
  }

  /** Sets how much an employee may do without asking (ADR 0078). */
  setAccess(
    employeeId: string,
    level: "careful" | "standard" | "trusted",
  ): Promise<unknown> {
    return this.call<unknown>(
      `/employees/${encodeURIComponent(employeeId)}/access`,
      {
        method: "POST",
        body: { level },
      },
    );
  }

  /** Turns the automatic retrospective on or off (ADR 0078). */
  setRetrospectiveAuto(auto: boolean): Promise<ImprovementsView> {
    return this.call<ImprovementsView>("/retrospective/auto", {
      method: "POST",
      body: { auto },
    });
  }

  /** Says the notebook open in Mind Atlas now is the right one (ADR 0078). */
  acceptAtlas(): Promise<unknown> {
    return this.call<unknown>("/atlas", { method: "POST", body: {} });
  }

  /** The models somebody from an agency may run on (ADR 0079). */
  modelChoices(agency: string): Promise<ModelChoices> {
    return this.call<ModelChoices>(
      `/models?agency=${encodeURIComponent(agency)}`,
    );
  }

  /** Every agency's models at once, for the 図鑑 (ADR 0158). */
  modelCatalogue(): Promise<ModelCatalogue> {
    return this.call<ModelCatalogue>("/models/catalogue");
  }

  /** Changes the model an employee runs on (ADR 0079). */
  setModel(employeeId: string, model: string): Promise<EmployeeView> {
    return this.call<EmployeeView>(
      `/employees/${encodeURIComponent(employeeId)}/model`,
      { method: "POST", body: { model } },
    );
  }

  /** Sets where new projects are made; "" for where the others are (ADR 0086). */
  setProjectsRoot(folder: string): Promise<unknown> {
    return this.call<unknown>("/settings", {
      method: "POST",
      body: { folder },
    });
  }

  /** Shows a path from a reply in Explorer, on the PC (ADR 0085). */
  showPath(path: string): Promise<unknown> {
    return this.call<unknown>("/open", { method: "POST", body: { path } });
  }

  /** Takes a schedule back (ADR 0085). */
  cancelSchedule(id: string): Promise<unknown> {
    return this.call<unknown>("/schedules/cancel", {
      method: "POST",
      body: { id },
    });
  }

  /** The owner read a reply; every device sees it as read (ADR 0083). */
  markSeen(turnId: string): Promise<unknown> {
    return this.call<unknown>("/seen", { method: "POST", body: { turnId } });
  }

  /** Sets how hard an employee thinks; "" is the default (ADR 0080). */
  setEffort(employeeId: string, effort: string): Promise<EmployeeView> {
    return this.call<EmployeeView>(
      `/employees/${encodeURIComponent(employeeId)}/effort`,
      { method: "POST", body: { effort } },
    );
  }

  /** Puts somebody on a project, or takes them off (ADR 0080). */
  setAssignment(
    projectId: string,
    employeeId: string,
    assigned: boolean,
  ): Promise<unknown> {
    return this.call<unknown>("/assignments", {
      method: "POST",
      body: { projectId, employeeId, assigned },
    });
  }

  /** Stops what somebody is doing, at once (ADR 0114). */
  stop(employeeId: string): Promise<TurnView> {
    return this.call<TurnView>(
      `/employees/${encodeURIComponent(employeeId)}/stop`,
      { method: "POST", body: {} },
    );
  }

  /** Puts somebody on leave, or back (ADR 0080). */
  setLeave(employeeId: string, onLeave: boolean): Promise<EmployeeView> {
    return this.call<EmployeeView>(
      `/employees/${encodeURIComponent(employeeId)}/leave`,
      { method: "POST", body: { onLeave } },
    );
  }

  /** Lets an employee go; their memory is kept (ADR 0080). */
  dismiss(employeeId: string): Promise<unknown> {
    return this.call<unknown>(
      `/employees/${encodeURIComponent(employeeId)}/dismiss`,
      { method: "POST", body: { confirm: true } },
    );
  }

  /** Deletes one practice or proposal, or (all) the whole retrospective. */
  deleteImprovement(
    target: { id: string } | { all: true },
  ): Promise<ImprovementsView> {
    return this.call<ImprovementsView>("/improvements/delete", {
      method: "POST",
      body: target,
    });
  }

  /** Moves a piece of furniture, or (null) puts it back (ADR 0078). */
  /** The owner's organization table (ADR 0108). */
  orgTable(): Promise<{ table: OrgTable; seeded: boolean }> {
    return this.call("/org-table");
  }

  linkOrgRows(
    basedOn: string,
    formal: string,
    details: string,
    review?: string,
  ): Promise<{ table: OrgTable; review: string }> {
    return this.call("/org-table", {
      method: "POST",
      body: { basedOn, formal, details, review },
    });
  }

  /** Saves it over the one it was made from, `basedOn` its `updatedAt`. */
  saveOrgTable(
    table: OrgTable,
    basedOn: string,
    syncDirectory = false,
  ): Promise<{ table: OrgTable; seeded: boolean }> {
    return this.call("/org-table", {
      method: "PUT",
      body: { table, basedOn, ...(syncDirectory ? { syncDirectory } : {}) },
    });
  }

  /** The owner's teams, and everybody who can be put in one (ADR 0111). */
  teams(): Promise<TeamsView> {
    return this.call("/teams");
  }

  /** Saves the teams over the ones read, `basedOn` their `updatedAt`. */
  saveTeams(teams: readonly TeamDraft[], basedOn: string): Promise<TeamsView> {
    return this.call("/teams", { method: "PUT", body: { teams, basedOn } });
  }

  /** Every employee against every permission, and the schedules (ADR 0109). */
  permissions(): Promise<PermissionsView> {
    return this.call("/permissions");
  }

  /** What the owner asked of whom, and what became of it (ADR 0116). */
  requests(): Promise<RequestsView> {
    return this.call("/requests");
  }

  /** Each schedule's runs and the result it last reported (ADR 0137). */
  scheduleRuns(): Promise<ScheduleRunsView> {
    return this.call("/schedule-runs");
  }

  /** What each posting employee remembers, and its KPI (ADR 0131). */
  dreaming(): Promise<DreamingView> {
    return this.call("/dreaming");
  }

  /** The three improvement loops, side by side (ADR 0202). */
  improvement(): Promise<ImprovementView> {
    return this.call("/improvement-loops");
  }

  /**
   * Sets one permission of one employee: `access` and `posting` take a
   * level, `conversation` takes how the conversation goes on (ADR 0130).
   * Posting is `forbidden`, `ask` or `free`, or null for the default.
   */
  setPermission(
    employeeId: string,
    permission: string,
    value: unknown,
  ): Promise<PermissionsView> {
    return this.call("/permissions", {
      method: "PUT",
      body: { employeeId, permission, value },
    });
  }

  /** The owner sets a schedule for an employee (ADR 0109). */
  createSchedule(schedule: {
    employeeId: string;
    text: string;
    repeat?: string;
    project?: string;
    at?: string;
  }): Promise<ScheduleView> {
    return this.call("/schedules", { method: "POST", body: schedule });
  }

  /** Stops a schedule, or starts it again (ADR 0109). */
  pauseSchedule(id: string, paused: boolean): Promise<ScheduleView> {
    return this.call("/schedules/pause", {
      method: "POST",
      body: { id, paused },
    });
  }

  /**
   * Sets what a repeat does when it comes round late (ADR 0164): the way
   * before, at once, skipped, or inside a window of the day.
   */
  setScheduleIfLate(
    id: string,
    ifLate: {
      do: "default" | "now" | "skip" | "cheap";
      from?: string;
      to?: string;
    },
  ): Promise<ScheduleView> {
    return this.call("/schedules/pause", {
      method: "POST",
      body: { id, ifLate },
    });
  }

  moveFurniture(
    key: string,
    x: number | null,
    y: number | null,
    /** Which room, when the company has more than one (ADR 0179). */
    room?: string,
  ): Promise<unknown> {
    return this.call<unknown>("/layout", {
      method: "POST",
      body: { key, x, y, ...(room ? { room } : {}) },
    });
  }

  /** The owner books a restart for when everybody stops, or takes it back (ADR 0150). */
  reserveRestart(on: boolean): Promise<{ reserved: boolean }> {
    return this.call<{ reserved: boolean }>("/restart", {
      method: "POST",
      body: { on },
    }).finally(() => {
      this.sent += 1;
      for (const wake of this.wakers) wake();
    });
  }

  /** The owner makes the room longer or shorter, in whole rooms (ADR 0149). */
  setRoomSize(extra: number, room?: string): Promise<{ roomExtra: number }> {
    return this.call<{ roomExtra: number }>("/room", {
      method: "POST",
      body: { extra, ...(room ? { room } : {}) },
    }).finally(() => {
      this.sent += 1;
      for (const wake of this.wakers) wake();
    });
  }

  /** The company's ledgers, one per API (ADR 0065). */
  ledgers(): Promise<{ ledgers: LedgerView[] }> {
    return this.call<{ ledgers: LedgerView[] }>("/ledger");
  }

  /** Everybody's conversation, newest last. */
  conversation(): Promise<{ entries: LogEntry[] }> {
    return this.call<{ entries: LogEntry[] }>("/conversation");
  }

  /**
   * Sets an employee's role: `text` is the title on its first line and the
   * mission below; `reportsTo` is "owner" or another employee's id.
   */
  setRole(
    employeeId: string,
    change: { text?: string; reportsTo?: string },
  ): Promise<unknown> {
    return this.call(`/employees/${encodeURIComponent(employeeId)}/role`, {
      method: "POST",
      body: change,
    });
  }

  /** Sets the owner's budget for an API, in dollars as typed. */
  setApiBudget(vendor: "anthropic" | "openai", usd: string): Promise<unknown> {
    return this.call("/budget", { method: "POST", body: { vendor, usd } });
  }

  /** Starts waking a fallen employee: signing Claude in again. */
  wake(employeeId: string): Promise<WakeView> {
    return this.call<WakeView>(
      `/employees/${encodeURIComponent(employeeId)}/wake`,
      { method: "POST", body: {} },
    );
  }

  /** Sends the code Claude's sign-in page showed. */
  wakeWithCode(
    employeeId: string,
    loginId: string,
    code: string,
  ): Promise<WakeView> {
    return this.call<WakeView>(
      `/employees/${encodeURIComponent(employeeId)}/wake/code`,
      { method: "POST", body: { loginId, code } },
    );
  }

  /** Asks the PC for a number to pair a phone with. On the PC only. */
  startPairing(): Promise<PairingView> {
    return this.call<PairingView>("/pairing", { method: "POST", body: {} });
  }

  /** Sends the number the PC is showing, from the phone. */
  pair(code: string): Promise<{ device: DeviceSummary }> {
    return this.call<{ device: DeviceSummary }>("/pair", {
      method: "POST",
      body: { code },
    });
  }

  /** The phones the owner paired. On the PC only. */
  devices(): Promise<{ devices: DeviceSummary[] }> {
    return this.call<{ devices: DeviceSummary[] }>("/devices");
  }

  /** Takes a phone back. On the PC only. */
  revoke(deviceId: string): Promise<unknown> {
    return this.call(`/devices/${encodeURIComponent(deviceId)}`, {
      method: "DELETE",
      body: {},
    });
  }

  /**
   * Keeps the office up to date by asking again on an interval.
   *
   * Faster while somebody is mid-reply or about to start work, slower while
   * everyone is idle, and it never stacks requests: the next one is
   * scheduled after the last settles. Words sent from this tab ask again at
   * once, and a look that was on its way meanwhile is not shown (11/07).
   */
  watch(
    onView: (view: CompanyView) => void,
    onError: (message: string, pairing: boolean) => void,
    timer: {
      set: (run: () => void, ms: number) => unknown;
      clear: (handle: unknown) => void;
    },
  ): () => void {
    let stopped = false;
    let handle: unknown = null;
    let asking = false;
    const tick = async (): Promise<void> => {
      handle = null;
      asking = true;
      const sent = this.sent;
      let busy = false;
      let stale = false;
      try {
        const view = await this.view();
        if (stopped) return;
        stale = this.sent !== sent;
        if (!stale) {
          busy = view.employees.some(
            (one) =>
              one.state === "thinking" ||
              one.state === "responding" ||
              one.startingWork !== undefined,
          );
          onView(view);
        }
      } catch (error) {
        if (stopped) return;
        onError(
          String((error as Error)?.message ?? error),
          error instanceof PairingNeeded,
        );
      } finally {
        asking = false;
      }
      if (!stopped)
        handle = timer.set(() => void tick(), stale ? 0 : busy ? 1200 : 5000);
    };
    const wake = (): void => {
      // One on its way is let finish; it is asked again when it comes.
      if (stopped || asking) return;
      if (handle !== null) timer.clear(handle);
      void tick();
    };
    this.wakers.add(wake);
    void tick();
    return () => {
      stopped = true;
      this.wakers.delete(wake);
      if (handle !== null) timer.clear(handle);
    };
  }
}

export type {
  CompanyView,
  DeviceSummary,
  EmployeeView,
  HireRequest,
  MemoryView,
  PairingView,
  TurnView,
  WakeView,
} from "./types.ts";

export type ConversationResponse =
  Awaited<ReturnType<CompanyService["ownerConversation"]>> | { on: boolean };
