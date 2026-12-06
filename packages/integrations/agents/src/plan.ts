import { SUPPORTED_MODELS, ratesFor } from "./pricing.ts";
import type { ModelRates } from "./pricing.ts";

/**
 * What has to be true before this adapter may spend money.
 *
 * A stored credential is not permission to use it (ADR 0003). Calling a
 * provider is a strong external effect, so it is bound to an approval the same
 * way every other strong effect is: to an exact operation, exact arguments, a
 * cost ceiling, an expiry, an actor, and a single use (INV-010).
 *
 * The binding is a fingerprint over the plan, so an approval granted for
 * Haiku at fifty cents cannot be replayed to run Opus at fifty dollars. The
 * check happens in the constructor rather than on the first call, because a
 * transport that constructs and only refuses later has already told its caller
 * it is usable.
 */

export interface LiveAgentPlan {
  /** Exact model identifier. Must be one this build has verified rates for. */
  readonly model: string;
  /** Hard ceiling for the whole run, in US cents. */
  readonly costCeilingCents: number;
  /** Hard ceiling on model turns, independent of the tool call ceiling. */
  readonly maximumTurns: number;
  readonly maximumOutputTokens: number;
  /** The run this plan is for. One plan, one run. */
  readonly runId: string;
  readonly companyId: string;
  readonly effort?: "low" | "medium" | "high" | "xhigh" | "max" | undefined;
}

export interface ApprovedLiveAgentPlan {
  readonly plan: LiveAgentPlan;
  readonly rates: ModelRates;
  readonly approvalId: string;
  /** Who granted it. Never a service account standing in for a person. */
  readonly approvedBy: string;
  readonly expiresAt: string;
  /** Digest over the plan, so an approval cannot be moved to another one. */
  readonly fingerprint: string;
}

export const PLAN_REFUSAL_CODES = [
  "MODEL_NOT_SUPPORTED",
  "CEILING_NOT_POSITIVE",
  "TURNS_NOT_POSITIVE",
  "OUTPUT_TOKENS_NOT_POSITIVE",
  "APPROVAL_EXPIRED",
  "APPROVAL_FINGERPRINT_MISMATCH",
  "APPROVAL_ALREADY_USED",
  "APPROVAL_INCOMPLETE",
] as const;

export type PlanRefusalCode = (typeof PLAN_REFUSAL_CODES)[number];

export class LiveAgentRefusedError extends Error {
  readonly code: PlanRefusalCode;
  constructor(code: PlanRefusalCode) {
    super(`The live agent transport refused to be constructed: ${code}.`);
    this.name = "LiveAgentRefusedError";
    this.code = code;
  }
}

/**
 * Joins the fields.
 *
 * A unit separator rather than a space, because a field that contained the
 * separator could otherwise be split differently and two different plans would
 * fingerprint the same. Written as an escape so the source file stays ASCII.
 */
const SEPARATOR = "\u001f";

/**
 * A stable digest over everything an approval is agreeing to.
 *
 * Deliberately not a cryptographic hash: this package may not import
 * `node:crypto`, and what the fingerprint has to do is detect a plan that
 * differs from the approved one, not resist an adversary who already holds the
 * approval. Every field that costs money is in it, in a fixed order.
 */
export function fingerprintPlan(plan: LiveAgentPlan): string {
  const canonical = [
    plan.companyId,
    plan.runId,
    plan.model,
    String(plan.costCeilingCents),
    String(plan.maximumTurns),
    String(plan.maximumOutputTokens),
    plan.effort ?? "default",
  ].join(SEPARATOR);

  // FNV-1a, 32 bits, written out because a dependency for eight lines of
  // arithmetic is a dependency to keep current for the life of the project.
  let hash = 0x811c9dc5;
  for (let at = 0; at < canonical.length; at += 1) {
    hash ^= canonical.charCodeAt(at);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `plan:${hash.toString(16).padStart(8, "0")}:${canonical.length}`;
}

export interface ApprovalGrant {
  readonly approvalId: string;
  readonly approvedBy: string;
  readonly expiresAt: string;
  readonly fingerprint: string;
  /** Set once the grant has been spent. A grant is single use (INV-010). */
  readonly usedAt?: string | null | undefined;
}

/**
 * Checks a plan against a grant, or refuses with a code.
 *
 * Order matters. The plan is validated before the approval is examined,
 * because a malformed plan should be reported as malformed rather than as an
 * approval problem — and because reading the grant first would let a caller
 * probe which approvals exist by watching which error comes back.
 */
export function approveLivePlan(
  plan: LiveAgentPlan,
  grant: ApprovalGrant,
  now: string,
): ApprovedLiveAgentPlan {
  const rates = ratesFor(plan.model);
  if (rates === null) {
    // An unpriced model is a run with no enforceable ceiling.
    throw new LiveAgentRefusedError("MODEL_NOT_SUPPORTED");
  }
  if (!Number.isInteger(plan.costCeilingCents) || plan.costCeilingCents <= 0) {
    throw new LiveAgentRefusedError("CEILING_NOT_POSITIVE");
  }
  if (!Number.isInteger(plan.maximumTurns) || plan.maximumTurns <= 0) {
    throw new LiveAgentRefusedError("TURNS_NOT_POSITIVE");
  }
  if (
    !Number.isInteger(plan.maximumOutputTokens) ||
    plan.maximumOutputTokens <= 0
  ) {
    throw new LiveAgentRefusedError("OUTPUT_TOKENS_NOT_POSITIVE");
  }
  if (
    grant.approvalId.trim() === "" ||
    grant.approvedBy.trim() === "" ||
    grant.expiresAt.trim() === ""
  ) {
    throw new LiveAgentRefusedError("APPROVAL_INCOMPLETE");
  }
  if (grant.usedAt !== undefined && grant.usedAt !== null) {
    throw new LiveAgentRefusedError("APPROVAL_ALREADY_USED");
  }
  if (grant.fingerprint !== fingerprintPlan(plan)) {
    throw new LiveAgentRefusedError("APPROVAL_FINGERPRINT_MISMATCH");
  }
  if (Date.parse(grant.expiresAt) <= Date.parse(now)) {
    throw new LiveAgentRefusedError("APPROVAL_EXPIRED");
  }

  return Object.freeze({
    plan: Object.freeze({ ...plan }),
    rates,
    approvalId: grant.approvalId,
    approvedBy: grant.approvedBy,
    expiresAt: grant.expiresAt,
    fingerprint: grant.fingerprint,
  });
}

/** The models a plan may name, for a caller building the approval request. */
export const PLANNABLE_MODELS = SUPPORTED_MODELS;
