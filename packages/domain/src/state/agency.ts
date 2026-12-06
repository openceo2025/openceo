import type { AgencyId, CompanyId } from "../values/identifier.ts";
import { defineStateMachine } from "./machine.ts";

/**
 * One contract a company holds with a provider: the 派遣元 an employment is
 * paid through.
 *
 * It is where money aggregates, and never a person. A plan runs several
 * personas at once, so the plan cannot be the worker; the worker is the model,
 * and this is who pays for it (ADR 0038).
 *
 * There is no `offered` state. Nobody offers a company a plan: the company
 * subscribes, so a contract exists in force from the moment it is held.
 * `suspended` is stopped spending; `ended` is terminal, so past costs keep
 * naming the contract they belonged to.
 *
 * States and edges are fixed by
 * docs/decisions/0040-agency-lifecycle-and-billing.md.
 */
export const AGENCY_STATES = ["active", "suspended", "ended"] as const;

export type AgencyState = (typeof AGENCY_STATES)[number];

export const AGENCY_TRANSITIONS = ["suspend", "reinstate", "end"] as const;

export type AgencyTransition = (typeof AGENCY_TRANSITIONS)[number];

export const agencyStateMachine = defineStateMachine<
  AgencyState,
  AgencyTransition
>({
  name: "agency",
  initialState: "active",
  states: AGENCY_STATES,
  transitions: AGENCY_TRANSITIONS,
  edges: {
    active: { suspend: "suspended", end: "ended" },
    suspended: { reinstate: "active", end: "ended" },
    ended: {},
  },
});

/**
 * How a contract is paid for.
 *
 * A closed set rather than free text, because the two cost different things to
 * hold: a monthly plan is paid whether anybody works or not, and a metered one
 * is paid for what was used. A budget that cannot tell them apart cannot say
 * what stopping a run would save.
 */
export const AGENCY_BILLING = ["monthly", "metered"] as const;

export type AgencyBilling = (typeof AGENCY_BILLING)[number];

export interface Agency {
  readonly agencyId: AgencyId;
  readonly companyId: CompanyId;
  /** Which provider the contract is with, such as `anthropic`. */
  readonly provider: string;
  /** Which plan of theirs, such as `claude-pro`. */
  readonly plan: string;
  /**
   * What a person calls this contract.
   *
   * Two contracts of the same plan are ordinary — a second Claude Pro on
   * another account is a second agency — so provider and plan do not identify
   * one to a reader. This does.
   */
  readonly label: string;
  readonly billing: AgencyBilling;
  readonly state: AgencyState;
}

export function newAgency(input: {
  readonly agencyId: AgencyId;
  readonly companyId: CompanyId;
  readonly provider: string;
  readonly plan: string;
  readonly label: string;
  readonly billing: AgencyBilling;
}): Agency {
  return Object.freeze({
    agencyId: input.agencyId,
    companyId: input.companyId,
    provider: input.provider,
    plan: input.plan,
    label: input.label,
    billing: input.billing,
    state: agencyStateMachine.initialState,
  });
}

export function transitionAgency(
  agency: Agency,
  transition: AgencyTransition,
): Agency {
  return Object.freeze({
    ...agency,
    state: agencyStateMachine.apply(agency.state, transition),
  });
}

/** True while the contract may be charged against. */
export const agencyMayBeCharged = (agency: Agency): boolean =>
  agency.state === "active";
