/**
 * The company's shared shapes.
 *
 * The server side is `@openceo/integration-company/server` and the browser
 * side is `@openceo/integration-company/client`. They are separate entries so
 * the browser bundle never contains the file store or the bridge client.
 */
export type { ScheduleProgress, ScheduleRunsView } from "./schedule-runs.ts";
export type { ApiVendor, RoomUsage, UsageItem, UsageView } from "./usage.ts";
export type { Role } from "./organization.ts";
export type { OrgCell, OrgMerge, OrgTable } from "./org-table.ts";
export { ORG_LIMITS, cellKey, textGrid } from "./org-table.ts";
export {
  TEAM_LIMITS,
  type Team,
  type TeamDraft,
  type Teams,
  type TeamsView,
} from "./teams.ts";
export {
  columnName,
  insert,
  parseKey,
  remove,
  setText,
  withCell,
  type Axis,
} from "./org-edit.ts";
export {
  DEFAULT_POSTING_LEVEL,
  PERMISSIONS,
  POSTING_LEVELS,
  POSTING_LEVEL_LABELS,
  postingDecision,
  type PermissionDefinition,
  type PostingLevel,
  type PostingLevelRecord,
} from "./permissions.ts";
export {
  CONVERSATION_MODES,
  CONVERSATION_MODE_LABELS,
  type ConversationMode,
  type MeasureFigures,
  type TurnComparison,
} from "./conversation-mode.ts";
export {
  POSTING_KPIS,
  POSTING_KPI_LABELS,
  POSTING_MEMORY_LIMITS,
  isPostingKpi,
  type DreamingRow,
  type DreamingView,
  type PostingDreamSummary,
  type PostingKpi,
  type PostingMemoryView,
  type PostingProfile,
  type PostingRecord,
  type PostingTemplateSummary,
} from "./posting-memory.ts";
export { readRepeat, repeatText, type Repeat } from "./schedule-repeat.ts";
export {
  TOOL_TRIAL_VERDICT_LABELS,
  type ToolTrialView,
  type ToolTrialsView,
} from "./tool-trials.ts";
export type {
  ImprovementAccountRow,
  ImprovementContentRow,
  ImprovementView,
} from "./improvement-view.ts";
export type { LogEntry } from "./conversation.ts";
export type { LedgerView } from "./ledger.ts";
export type { Practice, Proposal } from "./improvement.ts";
export type { ApprovalChange, ApprovalView, Project } from "./work.ts";
export { OWNER, chartOf } from "./organization.ts";
export {
  MAX_EMPLOYEE_REQUEST,
  MAX_EMPLOYEES,
  MAX_ROOM_EXTRA,
  ROOM_ROWS,
  employeesFor,
  lastRoomRow,
  roomExtraOf,
} from "./limits.ts";
export {
  DEFAULT_ROOM,
  LOBBY,
  LOBBY_FLOOR,
  MAX_ROOMS,
  ROOM_NAME_LIMIT,
  roomOfMark,
  type LobbyPiece,
} from "./rooms.ts";
export { ownerCalls, type OwnerCall } from "./lobby.ts";
export { attentionCalls, callPage, nextCall, worksThePc } from "./attention.ts";
export type { AttentionCall, CallKind, Called } from "./attention.ts";
export { DEFAULT_AUTONOMY, intervalText } from "./autonomy.ts";
export type {
  AttentionView,
  BridgeStatus,
  CompanyHealth,
  ModelCatalogue,
  ModelChoices,
  CompanyView,
  DeviceSummary,
  EmployeeView,
  HireRequest,
  ImprovementsView,
  MemoryView,
  PairingView,
  PermissionsRow,
  PermissionsView,
  PublicationBinding,
  AutonomyChange,
  AutonomyView,
  DecisionView,
  DefaultedView,
  AccountHoldView,
  DigestView,
  RoomView,
  RoomsChangedView,
  LobbyRoomView,
  LobbyView,
  ScheduleView,
  ServiceError,
  TalkRequest,
  TurnStatus,
  TurnView,
  ApprovalRecord,
  BroadcastView,
  ColleagueAnswer,
  ColleagueView,
  WakeView,
} from "./types.ts";
export type {
  RequestHelper,
  RequestState,
  RequestView,
  RequestWaiting,
  RequestsView,
} from "./request-list.ts";
