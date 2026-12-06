/**
 * The first official provider adapter (ADR 0042).
 *
 * One provider, one loop, one set of guards. The SDK is confined to `live.ts`;
 * nothing else in this package — and nothing outside it — has seen a provider
 * type (INV-007).
 */
export {
  ClaudeAgentRuntime,
  ClaudeModelNotPricedError,
  toolDefinitions,
} from "./adapter.ts";
export type { AgentUsageReport, ClaudeAgentOptions } from "./adapter.ts";
export {
  LiveClaudeTransport,
  LiveTransportRefusedError,
  classify,
} from "./live.ts";
export type { AnthropicLike, LiveClaudeTransportOptions } from "./live.ts";
export {
  LiveAgentRefusedError,
  PLANNABLE_MODELS,
  PLAN_REFUSAL_CODES,
  approveLivePlan,
  fingerprintPlan,
} from "./plan.ts";
export type {
  ApprovalGrant,
  ApprovedLiveAgentPlan,
  LiveAgentPlan,
  PlanRefusalCode,
} from "./plan.ts";
export { PROVIDER_FAILURE_CODES } from "./port.ts";
export type {
  ClaudeTransport,
  ProviderBlock,
  ProviderFailureCode,
  ProviderMessage,
  ProviderRequest,
  ProviderResult,
  ProviderStopReason,
  ProviderTool,
  ProviderTurn,
  ProviderUsage,
} from "./port.ts";
export {
  MODEL_RATES,
  RATES_CHECKED,
  RATES_SOURCE,
  SUPPORTED_MODELS,
  costInCents,
  ratesFor,
} from "./pricing.ts";
export type { ModelRates } from "./pricing.ts";
export { RecordingClaudeTransport } from "./recording.ts";
export type {
  RecordedTurn,
  RecordingClaudeTransportOptions,
} from "./recording.ts";
