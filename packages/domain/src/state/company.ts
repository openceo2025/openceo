import type { CompanyId } from "../values/identifier.ts";
import { defineStateMachine } from "./machine.ts";

/**
 * The tenant and economic boundary.
 *
 * `suspended` exists so that spending and execution can stop without destroying
 * the tenant's data: an unpaid invoice, an abuse report, or a legal hold has to
 * be reversible. `closed` is terminal because reopening a closed company would
 * revive its balances, memberships, and approvals under an identity the owner
 * believed was gone; a returning owner gets a new company.
 *
 * States and edges are fixed by
 * docs/decisions/0006-foundation-lifecycle-states.md.
 */
export const COMPANY_STATES = ["active", "suspended", "closed"] as const;

export type CompanyState = (typeof COMPANY_STATES)[number];

export const COMPANY_TRANSITIONS = ["suspend", "reinstate", "close"] as const;

export type CompanyTransition = (typeof COMPANY_TRANSITIONS)[number];

export const companyStateMachine = defineStateMachine<
  CompanyState,
  CompanyTransition
>({
  name: "company",
  initialState: "active",
  states: COMPANY_STATES,
  transitions: COMPANY_TRANSITIONS,
  edges: {
    active: { suspend: "suspended", close: "closed" },
    suspended: { reinstate: "active", close: "closed" },
    closed: {},
  },
});

export interface Company {
  readonly companyId: CompanyId;
  readonly state: CompanyState;
}

export function newCompany(companyId: CompanyId): Company {
  return Object.freeze({
    companyId,
    state: companyStateMachine.initialState,
  });
}

export function transitionCompany(
  company: Company,
  transition: CompanyTransition,
): Company {
  return Object.freeze({
    ...company,
    state: companyStateMachine.apply(company.state, transition),
  });
}

/**
 * Reports whether the company may spend money or start work.
 *
 * This is a state question, not an authorization decision. Every protected
 * command is still authorized server side against the actor's capabilities
 * (INV-019); an active company does not by itself permit anything.
 */
export function companyMayOperate(company: Company): boolean {
  return company.state === "active";
}
