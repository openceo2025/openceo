import type {
  AgencyId,
  CompanyId,
  EmployeeId,
  EmploymentId,
} from "../values/identifier.ts";
import { defineStateMachine } from "./machine.ts";

/**
 * A provider-neutral agent persona: what it claims to be able to do, not a live
 * SDK session.
 *
 * `draft` is the editing state; `available` means the persona may be employed.
 * `retired` is terminal because past runs cite the persona that produced them,
 * so its identity has to keep meaning what it meant; a revised persona is a new
 * profile.
 *
 * States and edges are fixed by
 * docs/decisions/0006-foundation-lifecycle-states.md.
 */
export const EMPLOYEE_PROFILE_STATES = [
  "draft",
  "available",
  "retired",
] as const;

export type EmployeeProfileState = (typeof EMPLOYEE_PROFILE_STATES)[number];

export const EMPLOYEE_PROFILE_TRANSITIONS = ["publish", "retire"] as const;

export type EmployeeProfileTransition =
  (typeof EMPLOYEE_PROFILE_TRANSITIONS)[number];

export const employeeProfileStateMachine = defineStateMachine<
  EmployeeProfileState,
  EmployeeProfileTransition
>({
  name: "employee_profile",
  initialState: "draft",
  states: EMPLOYEE_PROFILE_STATES,
  transitions: EMPLOYEE_PROFILE_TRANSITIONS,
  edges: {
    draft: { publish: "available", retire: "retired" },
    available: { retire: "retired" },
    retired: {},
  },
});

export interface EmployeeProfile {
  readonly employeeId: EmployeeId;
  readonly state: EmployeeProfileState;
}

export function newEmployeeProfile(employeeId: EmployeeId): EmployeeProfile {
  return Object.freeze({
    employeeId,
    state: employeeProfileStateMachine.initialState,
  });
}

export function transitionEmployeeProfile(
  profile: EmployeeProfile,
  transition: EmployeeProfileTransition,
): EmployeeProfile {
  return Object.freeze({
    ...profile,
    state: employeeProfileStateMachine.apply(profile.state, transition),
  });
}

/**
 * A company-scoped assignment of one employee profile.
 *
 * Employment is separate from the profile because the same persona may work for
 * several companies under different budget policies, and a suspension has to
 * stop one company's spending without touching another's. `suspended` is the
 * budget and policy stop; `ended` is terminal so that a past assignment keeps
 * describing what was authorized while it was in force.
 *
 * States and edges are fixed by
 * docs/decisions/0006-foundation-lifecycle-states.md.
 */
export const EMPLOYMENT_STATES = [
  "offered",
  "active",
  "suspended",
  "ended",
] as const;

export type EmploymentState = (typeof EMPLOYMENT_STATES)[number];

export const EMPLOYMENT_TRANSITIONS = [
  "accept",
  "withdraw",
  "suspend",
  "reinstate",
  "end",
] as const;

export type EmploymentTransition = (typeof EMPLOYMENT_TRANSITIONS)[number];

export const employmentStateMachine = defineStateMachine<
  EmploymentState,
  EmploymentTransition
>({
  name: "employment",
  initialState: "offered",
  states: EMPLOYMENT_STATES,
  transitions: EMPLOYMENT_TRANSITIONS,
  edges: {
    offered: { accept: "active", withdraw: "ended" },
    active: { suspend: "suspended", end: "ended" },
    suspended: { reinstate: "active", end: "ended" },
    ended: {},
  },
});

export interface Employment {
  readonly employmentId: EmploymentId;
  readonly employeeId: EmployeeId;
  readonly companyId: CompanyId;
  /**
   * The contract this one is paid through.
   *
   * Required. An employment nobody pays for has no meaning: the persona is the
   * model and the agency is the money, and one person is both together
   * (ADR 0038). It is also the only thing that tells two hires of the same
   * model apart.
   */
  readonly agencyId: AgencyId;
  readonly state: EmploymentState;
}

export function newEmployment(input: {
  readonly employmentId: EmploymentId;
  readonly employeeId: EmployeeId;
  readonly companyId: CompanyId;
  readonly agencyId: AgencyId;
}): Employment {
  return Object.freeze({
    employmentId: input.employmentId,
    employeeId: input.employeeId,
    companyId: input.companyId,
    agencyId: input.agencyId,
    state: employmentStateMachine.initialState,
  });
}

export function transitionEmployment(
  employment: Employment,
  transition: EmploymentTransition,
): Employment {
  return Object.freeze({
    ...employment,
    state: employmentStateMachine.apply(employment.state, transition),
  });
}

/**
 * Reports whether this employment may be assigned to a run. It answers a state
 * question only: budget ceilings, capability grants, and company state are
 * checked separately by the authorization and workflow layers.
 */
export function employmentMayWork(employment: Employment): boolean {
  return employment.state === "active";
}
