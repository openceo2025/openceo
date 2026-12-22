import type {
  AnswerThread,
  ScheduleDigest,
  TurnSource,
  ScheduleResult,
} from "./answer-inbox.ts";
import type { Practice, Proposal } from "./improvement.ts";
import type { PublicationReview } from "./publication-review.ts";
import type {
  AgencyKind,
  EmployeeState,
  MemoryEntry,
  TokenTotals,
  ToolKind,
} from "@openceo/domain";

import type { UsageView } from "./usage.ts";
import type { Role } from "./organization.ts";
import type { ApprovalView, Project } from "./work.ts";
import type { PageView } from "./pages.ts";
import type { FoundationView } from "./foundations.ts";
import type { AccessLevel } from "./records.ts";
import type { PermissionDefinition, PostingLevel } from "./permissions.ts";
import type { ConversationMode, TurnComparison } from "./conversation-mode.ts";
import type { TeamColour } from "./team-colours.ts";
import type { Team } from "./teams.ts";

export interface PublicationBinding {
  readonly id: string;
  readonly fingerprint: string;
  readonly displayMessageId: string;
}

/**
 * What the office is shown about one employee.
 *
 * Every field is something the company recorded or the bridge reported. A
 * token count nobody reported is `null`, and an employee who cannot be reached
 * says why in `reason` instead of looking idle.
 */
/** One room of the company, as the office lists it (ADR 0179). */
export interface RoomView {
  readonly id: string;
  readonly name: string;
  /** Who takes the owner's requests first there; absent for nobody. */
  readonly secretary?: string;
  /** Rooms' worth added below the first (ADR 0149). */
  readonly extra: number;
  /** The pieces the owner moved there, as `CompanyView.layout`. */
  readonly layout: Readonly<
    Record<string, { readonly x: number; readonly y: number }>
  >;
}

/** The rooms after the owner changed them, the default one included. */
export interface RoomsChangedView {
  /** The room made or renamed; absent once it is removed. */
  readonly id?: string;
  readonly rooms: readonly RoomView[];
}

/** One room as a window of the lobby (ADR 0179). */
export interface LobbyRoomView {
  readonly id: string;
  readonly name: string;
  /** The room's secretary, by id; absent for nobody. */
  readonly secretary?: string;
  readonly people: number;
  readonly working: number;
  /** Asleep until their plan's window comes back (ADR 0076). */
  readonly sleeping: number;
  /** What waits for the owner there, decisions aside. */
  readonly waiting: number;
  /** Decisions asked of the owner there, still open. */
  readonly decisions: number;
  /** The newest answer given in the room, in one line. */
  readonly latest?: {
    readonly employeeId: string;
    readonly name: string;
    readonly at: string;
    readonly line: string;
  };
}

/**
 * Every room seen at once (ADR 0179). Read from the company's view: the
 * lobby has no people and no records, only a name, where its furniture
 * stands, and who is at its counter.
 */
export interface LobbyView {
  readonly name: string;
  /** Who stands at the counter, by id; absent while nobody does. */
  readonly secretary?: string;
  readonly furniture: Readonly<
    Record<string, { readonly x: number; readonly y: number }>
  >;
  readonly rooms: readonly LobbyRoomView[];
}

export interface EmployeeView {
  readonly outsideAnswer?: TurnView;
  readonly mailbox?: string;
  /** The room they work in, when the company has more than one (ADR 0179). */
  readonly room?: string;
  readonly questions?: readonly AnswerThread[];
  readonly scheduleDigests?: readonly ScheduleDigest[];
  readonly publicationReviews?: readonly (Omit<PublicationReview, "receipt"> & {
    readonly approved: boolean;
    /** The owner's words the post was approved on (ADR 0100). */
    readonly ownerWords?: string;
    /**
     * Publisher no longer has the request open (blocked or published), so
     * nobody waits for the owner on this card (CO-128).
     */
    readonly closed?: boolean;
  })[];
  readonly id: string;
  readonly name: string;
  readonly look: string;
  readonly agency: AgencyKind;
  readonly agencyLabel: string;
  readonly tool: ToolKind;
  readonly toolLabel: string;
  /** Empty means the agency's default model. */
  readonly model: string;
  readonly effort: string;
  readonly hiredAt: string;
  readonly state: EmployeeState;
  /** A request of theirs waiting for the owner's approval (ADR 0064). */
  readonly approval: ApprovalView | null;
  /** Their role in the owner's organization, or null (ADR 0062). */
  readonly role: Role | null;
  /**
   * Signed out of the agency: a Claude Code employee on the Anthropic plan
   * whose Claude login is gone or was revoked. The office draws them fallen
   * and offers to wake them, which is signing Claude in again.
   */
  readonly fallen: boolean;
  /**
   * Their agency's money ran out (ADR 0178): their newest turn failed for it
   * with the agency and model they have now. Only the owner's own words wake
   * them; earlier failures are not news. Absent otherwise.
   */
  readonly outOfCredit?: boolean;
  /**
   * A plan employee whose plan window is used up, asleep on the nap bed
   * until it comes back (ADR 0076). `until` is when, in UTC ISO, or "" when
   * nobody knows. Absent while they have some left.
   */
  readonly resting?: { readonly until: string };
  /** How much they may do without asking in work (ADR 0078). */
  readonly access?: "careful" | "standard" | "trusted";
  /** Whether the owner has read `lastTurn`, on any device (ADR 0083). */
  readonly lastTurnSeen?: boolean;
  /** On leave: kept, but nobody can talk to them (ADR 0080). */
  readonly onLeave?: boolean;
  /** The model they last ran on, as the provider said; "" before any run. */
  readonly modelInUse?: string;
  /**
   * The newest step the employee's current run took, as an `agent.stepped`
   * runtime event envelope (CO-004, ADR 0051, ADR 0055). Null when nothing is running
   * or the run has not reached for anything yet. A consumer decodes it with
   * the contract before using it, and treats anything it cannot decode as a
   * step it does not know.
   */
  readonly doing: Readonly<Record<string, unknown>> | null;
  /**
   * The current run's steps, oldest first, as the same envelopes as `doing`,
   * the last of which is `doing`. At most a dozen. Polling sees the run only
   * now and then; this is what lets the office show each step in turn rather
   * than only the one that happened to be newest when it asked (CO-008).
   */
  readonly recentSteps: readonly Readonly<Record<string, unknown>>[];
  /** Whether a conversation can start right now. */
  readonly reachable: boolean;
  /** Why not, in the owner's words. Empty when reachable. */
  readonly reason: string;
  readonly tokens: TokenTotals;
  readonly memoryCount: number;
  /** The newest finished conversation, so a reply waits to be read. */
  readonly lastTurn: TurnView | null;
  /**
   * The newest conversation that answers the owner (no `from`), when the
   * newest of all is a colleague's (ADR 0104). A colleague talking to them
   * afterwards does not hide a report the owner has not read.
   */
  readonly ownerTurn?: TurnView;
  /** Whether the owner has read `ownerTurn`, on any device. */
  readonly ownerTurnSeen?: boolean;
  /**
   * What is still open for them after a conversation ended (ADR 0104):
   * whose result they wait for, what waits for a free moment, what is
   * booked, and what they need from the owner. Empty when nothing is.
   */
  readonly pending?: readonly PendingView[];
  /**
   * Work they are about to start: work they gave themselves when their
   * talk ended, or words being taken, before the turn is kept (11/07). The
   * desk says so, not that they are free.
   */
  readonly startingWork?: { readonly what: string };
  /**
   * How OpenCEO wakes them, once the owner has set it (ADR 0153). Absent
   * or `on: false`: a waiting employee, never woken.
   */
  readonly autonomy?: AutonomyView;
}

/** An autonomous employee's setting and how today went (ADR 0153). */
export interface AutonomyView {
  readonly on: boolean;
  readonly everyMinutes: number;
  readonly dailyTokens: number;
  /** The owner's clock, "HH:MM"; null for none. */
  readonly quiet: { readonly from: string; readonly to: string } | null;
  readonly doneWhen: string;
  /** Tokens measured for them today, on the owner's day. */
  readonly spentToday: number;
  /** What their last woken turn said it moved. */
  readonly lastLine?: { readonly at: string; readonly line: string };
}

/** The owner's change to somebody's waking: only what is given changes. */
export interface AutonomyChange {
  readonly on?: boolean;
  readonly everyMinutes?: number;
  readonly dailyTokens?: number;
  readonly quiet?: { readonly from: string; readonly to: string } | null;
  readonly doneWhen?: string;
}

/** A morning or evening report: three lines (ADR 0153). */
export interface DigestView {
  readonly id: string;
  readonly at: string;
  readonly title: string;
  /** What moved, what stopped, what needs the owner. */
  readonly lines: readonly [string, string, string];
  readonly counts: readonly [number, number, number];
}

/** One thing still open for an employee (ADR 0104). */
export type PendingView =
  /** A colleague is working on what they handed over. */
  | {
      readonly kind: "colleague";
      readonly who: string;
      readonly what: string;
    }
  /** Their question waits until a busy colleague is free. */
  | { readonly kind: "asked"; readonly who: string; readonly what: string }
  /** A colleague's result has come in; they hear it when they are free. */
  | { readonly kind: "result"; readonly who: string }
  /** Words wait for them while they are busy. */
  | { readonly kind: "queued"; readonly count: number }
  /** Booked to do something at a time. */
  | { readonly kind: "schedule"; readonly at: string; readonly what: string }
  /** Waiting for a one-at-a-time foundation. */
  | {
      readonly kind: "foundation";
      readonly project: string;
      readonly who: string;
    }
  /** What they said they wait for, and whether the owner must act. */
  | {
      readonly kind: "waiting";
      readonly what: string;
      readonly ownerAction: boolean;
      readonly nextCheck: string;
      readonly at: string;
      /**
       * Possibly out of date (CO-108): a newer talk or work of theirs ended
       * without saying it again (`later`), or its next check is more than
       * an hour past (`overdue`). It does not call the owner.
       */
      readonly stale?: "later" | "overdue";
      /**
       * Kept from the owner's desk (ADR 0171): waiting for the secretary,
       * kept, or given back. It does not call the owner.
       */
      readonly held?: "pending" | "hold" | "return";
    };

export interface BridgeStatus {
  readonly state: "reachable" | "unreachable";
  readonly detail: string;
  /**
   * `recorded` while conversations are answered from recordings, not by a
   * running bridge. The office must say so, so a recording never passes for
   * an employee who answered (CO-003, INV-002).
   */
  readonly mode: "live" | "recorded";
}

/** A decision an employee asked the owner for, still open (ADR 0153). */
export interface DecisionView {
  readonly id: string;
  /** The room it was asked in, when there is more than one (ADR 0179). */
  readonly room?: string;
  readonly employeeId: string;
  readonly name: string;
  readonly question: string;
  readonly options: readonly string[];
  readonly defaultOption: number;
  readonly deadline: string;
  /** When it reached the owner, UTC ISO: its calls count from here. */
  readonly since?: string;
  /**
   * It waits for the answer past its deadline (ADR 0175): it leads to
   * publishing, money or what cannot be undone, or nobody recorded whether.
   */
  readonly waits?: boolean;
  /** Which project it is about, and what it is about (ADR 0171). */
  readonly project?: string;
  readonly background?: string;
  /** The answer the employee would choose, by index. */
  readonly recommend?: number;
  /** How many pictures its page shows. */
  readonly images?: number;
  /** Why the secretary passed it, in one line. */
  readonly passedWhy?: string;
}

/** A decision that went on with its default, unanswered (ADR 0175). */
export interface DefaultedView {
  readonly id: string;
  /** The room it was asked in, when there is more than one (ADR 0179). */
  readonly room?: string;
  readonly name: string;
  readonly project: string;
  readonly question: string;
  /** The answer it went on with. */
  readonly answer: string;
  /** When, UTC ISO. */
  readonly at: string;
}

/** An account that waits for the owner's own check (ADR 0154). */
export interface AccountHoldView {
  /** `x/example`: the platform and the account, as Publisher's routes name them. */
  readonly account: string;
  readonly reason: string;
  /** UTC ISO. */
  readonly since: string;
  /** The employee whose run saw it; empty when OpenCEO set it. */
  readonly employeeId: string;
  /** Their name, or OpenCEO. */
  readonly name: string;
}

/** A schedule as the owner and its employee see it (ADR 0085, ADR 0109). */
export interface ScheduleView {
  readonly id: string;
  readonly employeeId: string;
  /** The next time, UTC ISO. */
  readonly at: string;
  /** When, on the owner's clock: 「11/05 21:00」「毎日 21:00（次は 11/05 21:00）」. */
  readonly when: string;
  readonly text: string;
  /** `owner`, or the employee who set it. */
  readonly by: string;
  /** How often, in words, for a repeat: 「毎日 21:00」. */
  readonly repeat?: string;
  /** The project it starts work in. */
  readonly project?: string;
  readonly projectId?: string;
  /** Stopped, by the owner or by the employee. */
  readonly paused?: "owner" | "employee";
  readonly lastAt?: string;
  /**
   * For a repeat, what it does when its time passed while it could not run
   * (ADR 0164): `default`, `now`, `skip` or `cheap`, with the window.
   */
  readonly ifLate?: {
    readonly do: "default" | "now" | "skip" | "cheap";
    readonly from?: string;
    readonly to?: string;
    /** In words: 「遅れたら 01:30〜09:30 まで待って1回」. */
    readonly text: string;
  };
}

/** One employee's permissions on the owner's panel (ADR 0109, ADR 0130). */
export interface PermissionsRow {
  readonly id: string;
  readonly name: string;
  /** Their name tag's title, or "". */
  readonly title: string;
  readonly agency: AgencyKind;
  /** Empty means the agency's default model. */
  readonly model: string;
  readonly effort: string;
  /** The models their agency offers, the default first. */
  readonly models: readonly {
    readonly model: string;
    readonly label: string;
  }[];
  /** The efforts their model takes; the default (empty) is chosen in the panel. */
  readonly efforts: readonly string[];
  readonly access: AccessLevel;
  /** How their conversation goes on (ADR 0129); no column on the panel. */
  readonly conversation: ConversationMode;
  /** Whether their room offers the Artifact tools (ADR 0165). */
  readonly artifact: "on" | "off";
  /** Their posting level (ADR 0130); the default is 「禁止」. */
  readonly postingLevel: PostingLevel;
  /** When and from where the owner set it, if they did. */
  readonly postingSetAt?: string;
  readonly postingSetFrom?: string;
}

/** The owner's permission panel (ADR 0109, ADR 0130). */
export interface PermissionsView {
  readonly definitions: readonly PermissionDefinition[];
  readonly employees: readonly PermissionsRow[];
  readonly schedules: readonly ScheduleView[];
  readonly projects: readonly { readonly id: string; readonly name: string }[];
  /** The clock the schedules are on. */
  readonly timeZone: string;
  /** Work and the conversation modes side by side (ADR 0129). */
  readonly comparison: TurnComparison;
}

export interface CompanyView {
  readonly nativeConversations?: boolean;
  readonly name: string;
  readonly employees: readonly EmployeeView[];
  /**
   * The company's rooms, in the owner's order (ADR 0179). Only when there is
   * more than one: a company of one room is shown as it always was, and so is
   * the child's room.
   */
  readonly rooms?: readonly RoomView[];
  /** Every room at once (ADR 0179); absent wherever `rooms` is. */
  readonly lobby?: LobbyView;
  /** The normal team records plus stable display colours; absent in the child's room. */
  readonly teams?: readonly (Pick<Team, "id" | "name" | "members"> &
    TeamColour & {
      /** The room the team is in, when there is more than one (ADR 0179). */
      readonly room?: string;
    })[];
  readonly bridge: BridgeStatus;
  readonly generatedAt: string;
  /**
   * Who is looking: the PC running OpenCEO, or a phone the owner paired
   * (ADR 0057). Absent where there is no server to ask, as in the preview.
   */
  readonly viewer?: "pc" | "phone";
  /**
   * Plan windows and API money left, for the strip at the room's edge
   * (ADR 0061). Absent where there is nothing to ask, as in the preview.
   */
  readonly usage?: UsageView;
  /** The owner's projects (ADR 0064). */
  readonly projects?: readonly Project[];
  /** Previews and report pages, shown as buttons under replies (ADR 0095). */
  readonly pages?: readonly PageView[];
  /** Who uses each one-at-a-time foundation now, and who waits (ADR 0096). */
  readonly foundations?: readonly FoundationView[];
  /** The employee who takes the owner's requests first (ADR 0066). */
  readonly secretary?: string;
  /** Proposals waiting for the owner's decision (ADR 0067). */
  readonly openProposals?: number;
  /**
   * Whether what the company stands on is well (ADR 0078): Mind Atlas open,
   * and the same notebook as before. Employees wait while it is not.
   */
  readonly health?: CompanyHealth;
  /**
   * Which calls go out besides the browser's (ADR 0102): Windows
   * notifications from the OpenCEO process, and pushes to the phone.
   */
  readonly attention?: { readonly pc: boolean; readonly phone: boolean };
  /** Whether the secretary looks back on their own every ten talks. */
  readonly retrospectiveAuto?: boolean;
  /**
   * OpenCEO presses 許可する for the owner on every request (ADR 0147);
   * absent while it is off.
   */
  readonly autoApprove?: boolean;
  /**
   * Furniture the owner moved, by the piece's key, to the tile it stands on
   * now (ADR 0078). The office checks each move against the room itself.
   */
  /**
   * Where new projects are made (ADR 0086): what the owner set, or where
   * most projects are; `projectsRootSet` says which.
   */
  readonly projectsRoot?: string;
  readonly projectsRootSet?: boolean;
  /** What employees will be told later, soonest first (ADR 0085). */
  readonly schedules?: readonly ScheduleView[];
  /** Who works on which project, many to many (ADR 0080). */
  readonly assignments?: readonly {
    readonly projectId: string;
    readonly employeeId: string;
  }[];
  /**
   * This is the child's room: one employee, Roblox only, its own data folder
   * and Mind Atlas, and no settings the child may change (ADR 0091).
   */
  readonly child?: boolean;
  readonly layout?: Readonly<
    Record<string, { readonly x: number; readonly y: number }>
  >;
  /**
   * Rooms' worth added below the first (ADR 0149); absent for none. The
   * room is twenty rows longer for each, with fifty more desks.
   */
  readonly roomExtra?: number;
  /**
   * Whether OpenCEO restarts itself when everybody's hands stop (ADR 0150);
   * absent where it cannot restart itself, and in the child's room.
   */
  readonly restart?: { readonly reserved: boolean };
  /** Decisions employees asked the owner for, still open (ADR 0153). */
  readonly decisions?: readonly DecisionView[];
  /** The newest that went on with their default, newest first (ADR 0175). */
  readonly defaulted?: readonly DefaultedView[];
  /** The owner's clock; calls about decisions are quiet at night on it. */
  readonly timeZone?: string;
  /** Accounts nobody touches until the owner passes their check (ADR 0154). */
  readonly accountHolds?: readonly AccountHoldView[];
  /** The morning or evening report the owner has not read (ADR 0153). */
  readonly digest?: DigestView;
  /**
   * What was kept from the owner's desk (ADR 0171): reports the secretary or
   * a rule kept, newest first, so the owner can read them when they want.
   */
  readonly kept?: readonly KeptView[];
  /** How many reports and decisions wait for the secretary to sort. */
  readonly sorting?: number;
}

/** One thing kept from the owner's desk, or given back (ADR 0171). */
export interface KeptView {
  readonly id: string;
  readonly kind: "reply" | "decision" | "wait";
  readonly employeeId: string;
  readonly name: string;
  /** UTC ISO. */
  readonly at: string;
  readonly verdict: "hold" | "return";
  /** Who sorted it: a name, or "" for a rule. */
  readonly by: string;
  readonly why: string;
  readonly title: string;
  /** The turn to open, for a reply. */
  readonly turnId?: string;
}

/** What the company stands on, as the office shows it (ADR 0078). */
export interface CompanyHealth {
  /**
   * `ok`, `closed` (Mind Atlas is not open in a browser), `changed` (another
   * notebook than before; employees wait), or `unknown` (nobody can tell).
   */
  readonly atlas: "ok" | "closed" | "stale" | "unknown";
  readonly detail: string;
}

/** The company's practices and proposals, as the owner reads them. */
export interface ImprovementsView {
  readonly practices: readonly Practice[];
  /** Retired practices, newest last, a few. */
  readonly retired: readonly Practice[];
  readonly proposals: readonly Proposal[];
  readonly secretary: string | null;
  readonly sinceRetrospective: number;
  readonly every: number;
  /** Whether the secretary looks back on their own (ADR 0078). */
  readonly auto: boolean;
  readonly lastRetrospectiveAt: string | null;
}

/**
 * Waking a fallen employee: signing Claude Code in again through Mind Atlas.
 * `url` is the sign-in page; the owner opens it, signs in, and sends back the
 * code that page shows.
 */
export interface WakeView {
  readonly loginId: string;
  readonly status: "waiting" | "done" | "failed";
  readonly url: string;
  readonly detail: string;
}

/** A phone the owner paired, as the PC lists it. */
export interface DeviceSummary {
  readonly id: string;
  readonly label: string;
  readonly pairedAt: string;
}

/** A pairing number shown on the PC, and where the phone opens OpenCEO. */
export interface PairingView {
  readonly code: string;
  readonly expiresAt: string;
  readonly addresses: readonly string[];
  /**
   * The first address with the number after `#pair=`, for the phone to open
   * straight from the QR code; empty when there is no address. The number is
   * in the fragment, which a browser never sends anywhere.
   */
  readonly link: string;
  /** That link as a QR code, an SVG document; empty when there is no link. */
  readonly qr: string;
  /**
   * One link and QR code for each way a phone reaches this PC (CO-077): the
   * home network (`lan`) and the owner's tunnel from outside (`tunnel`,
   * NetBird). The owner switches between them; `link` and `qr` are the first.
   */
  readonly links?: readonly {
    readonly place: "lan" | "tunnel";
    readonly address: string;
    readonly link: string;
    readonly qr: string;
  }[];
}

export type TurnStatus = "starting" | "running" | "completed" | "failed";

/** One exchange: what the owner said, and what came back. */
export interface TurnView {
  readonly outsideRequestId?: string;
  readonly source?: TurnSource;
  readonly scheduleResult?: ScheduleResult;
  readonly id: string;
  readonly employeeId: string;
  readonly status: TurnStatus;
  readonly said: string;
  /** What the employee has answered so far. */
  readonly reply: string;
  /** Why it failed, in the owner's words. */
  readonly error: string;
  readonly startedAt: string;
  readonly finishedAt: string | null;
  /** The Mind Atlas run behind it, when one was started. */
  readonly runId: string | null;
  /** The colleague who asked, when it was not the owner (ADR 0063). */
  readonly from?: string;
  /** The owner said it to everybody. */
  readonly toAll?: boolean;
  /** Work in a project's folder, with the owner's approvals (ADR 0064). */
  readonly projectId?: string;
  /** A retrospective: it does not count toward the next one (ADR 0067). */
  readonly retrospective?: boolean;
  /**
   * OpenCEO itself started it — a retrospective, or telling who assigned
   * work that it ended (ADR 0068). Its reply goes to the owner.
   */
  readonly system?: boolean;
  /** The notice this turn delivers, when it is one (ADR 0068). */
  readonly noticeId?: string;
  /**
   * The turn worked the PC itself: took a one-at-a-time foundation, or drove
   * the desktop or a browser (ADR 0102). Calls for it are urgent.
   */
  readonly computerUse?: boolean;
  /**
   * Who hears how this ended, besides whoever it answers (ADR 0104): the
   * colleague who handed it over, through a question they asked or work the
   * employee gave themselves after it. OpenCEO tells them, and they report
   * to the owner.
   */
  readonly reportTo?: string;
  /**
   * The words were kept for later: the employee was busy, and hears them as
   * soon as they are free (ADR 0078). The turn is their current one.
   */
  readonly queued?: boolean;
  /**
   * OpenCEO started it to carry on a turn the plan's limit stopped
   * (ADR 0110): that turn's id. It acts for that turn's owner's words, as
   * that turn would have, and for no one else's.
   */
  readonly resumeOf?: string;
  /** How many times that turn has been carried on, this one included. */
  readonly resumes?: number;
  /**
   * A Publisher task (ADR 0097): like work, it runs in a session of its own,
   * which never becomes the employee's conversation (ADR 0112).
   */
  readonly publisher?: boolean;
  /**
   * The owner stopped it before it ended (ADR 0114). It is failed, with
   * this saying why, so it is neither tried again nor carried on.
   */
  readonly stopped?: boolean;
  /** What the owner decided on each request for approval, oldest first. */
  readonly approvals?: readonly ApprovalRecord[];
  /**
   * The owner's own words that asked for this work: its approval, within
   * their scope (ADR 0098). Only work the owner asked for has them.
   */
  readonly granted?: {
    readonly said: string;
    readonly at: string;
    /** The owner's own turn the words came from (ADR 0100). */
    readonly turnId?: string;
  };
  /**
   * OpenCEO asked the secretary to sort what waits for the owner
   * (ADR 0171). Its reply is never itself something to sort or to call for.
   */
  readonly sorting?: boolean;
}

/** One decision on a request for approval, kept with the turn for audit. */
export interface ApprovalRecord {
  readonly requestId: string;
  readonly toolName: string;
  /** The command, or the files, in one line. */
  readonly summary: string;
  readonly fingerprint: string;
  readonly decision: "allowed" | "denied" | "expired";
  readonly at: string;
  /** Allowed without asking (ADR 0068, ADR 0069). */
  readonly auto?: boolean;
  /**
   * Why: it only read; it ran tests or scripts in the project; or the
   * owner's request covered it (ADR 0098).
   */
  readonly because?: "read" | "check" | "request" | "owner_auto";
}

/** What became of the owner talking to everybody. */
export interface BroadcastView {
  readonly sent: readonly { readonly id: string; readonly name: string }[];
  readonly skipped: readonly {
    readonly name: string;
    readonly reason: string;
  }[];
}

/** A colleague as the colleague tools describe them. */
export interface ColleagueView {
  readonly name: string;
  /** Their name tag, from the role record. */
  readonly title: string;
  /** The cells of the organization table that name them, "B5" or "B5:B7" (CO-084). */
  readonly inOrgTable: readonly string[];
  /** The teams they are in, and whether they lead it (ADR 0111). */
  readonly teams: readonly {
    readonly name: string;
    readonly leader: boolean;
  }[];
  /**
   * Whether the caller may hand them work with assign_work: the secretary,
   * their boss, or a leader of a team they are in. Never in another room.
   */
  readonly mayAssign: boolean;
  /**
   * Their room, by name, when the company has more than one (ADR 0179). Of
   * another room, only the secretary is listed: the one to ask there.
   */
  readonly room?: string;
  readonly available: boolean;
  readonly why: string;
}

/** What a colleague said back. */
export interface ColleagueAnswer {
  readonly turnId?: string;
  readonly answered: boolean;
  readonly reply: string;
  readonly reason: string;
}

export interface HireRequest {
  readonly mailbox?: string;
  readonly name: string;
  readonly look: string;
  readonly agency: AgencyKind;
  readonly tool: ToolKind;
  readonly model?: string;
  readonly effort?: string;
  /** How much they may do without asking in work (ADR 0079). */
  readonly access?: "careful" | "standard" | "trusted";
  /** The room they join, by id (ADR 0179). Absent: the default room. */
  readonly room?: string;
}

/** The models an employee from one agency may run on (ADR 0079). */
export interface ModelChoices {
  readonly agency: AgencyKind;
  /** The first is the default (`model` ""), then what the tool reported. */
  readonly options: readonly {
    readonly model: string;
    readonly label: string;
    /** The efforts this model takes, as the tool listed them (ADR 0080). */
    readonly efforts?: readonly string[];
    /**
     * The Claude Code version this model needs, when the installed one was
     * found too old for it (ADR 0081).
     */
    readonly needsUpdate?: string;
  }[];
  /** Why only the default is offered, when the list could not be read. */
  readonly detail: string;
  /** Which listed model the default is, when the tool said (Codex). */
  readonly defaultModel?: string;
}

/**
 * Every agency's models at once, for the 図鑑 (ADR 0158): one entry per agency,
 * each exactly what that agency's model picker offers.
 */
export interface ModelCatalogue {
  readonly agencies: readonly ModelChoices[];
}

export interface TalkRequest {
  readonly text: string;
}

export interface MemoryView {
  readonly employeeId: string;
  readonly entries: readonly MemoryEntry[];
  readonly total: number;
}

/** A refusal the office can show as it is. */
export interface ServiceError {
  readonly error: string;
}

/** What the office's notification screen shows (ADR 0102). */
export interface AttentionView {
  readonly pc: boolean;
  /** Whether this PC can show Windows notifications at all. */
  readonly pcAvailable: boolean;
  /**
   * The phone's subscription, while on: the server and topic to enter in
   * the ntfy app, the address to open, and its QR code.
   */
  readonly phone: {
    readonly server: string;
    readonly topic: string;
    readonly link: string;
    readonly qr: string;
  } | null;
}
