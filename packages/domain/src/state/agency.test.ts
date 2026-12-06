import assert from "node:assert/strict";
import test from "node:test";
import {
  agencyId,
  companyId,
  employeeId,
  employmentId,
} from "../values/identifier.ts";
import {
  AGENCY_BILLING,
  agencyMayBeCharged,
  agencyStateMachine,
  newAgency,
  transitionAgency,
} from "./agency.ts";
import { newEmployment } from "./employee.ts";
import { isStateTransitionError } from "./errors.ts";

/**
 * The 派遣元: the contract an employment is paid through (ADR 0038, ADR 0040).
 */

const COMPANY = companyId("company_demo_01");
const PRO = agencyId("agency_pro_01");
const API = agencyId("agency_api_01");
const MODEL = employeeId("employee_opus_01");

const plan = (id: typeof PRO, label: string) =>
  newAgency({
    agencyId: id,
    companyId: COMPANY,
    provider: "anthropic",
    plan: "claude-pro",
    label,
    billing: "monthly",
  });

test("a contract is in force from the moment it is held", () => {
  // No `offered`: nobody offers a company a plan, the company subscribes.
  const agency = plan(PRO, "会社用");
  assert.equal(agency.state, "active");
  assert.equal(agencyMayBeCharged(agency), true);
  assert.equal(agencyStateMachine.initialState, "active");
});

test("suspending a contract stops it being charged, and it can come back", () => {
  const suspended = transitionAgency(plan(PRO, "会社用"), "suspend");
  assert.equal(suspended.state, "suspended");
  assert.equal(agencyMayBeCharged(suspended), false);

  const reinstated = transitionAgency(suspended, "reinstate");
  assert.equal(reinstated.state, "active");
  assert.equal(agencyMayBeCharged(reinstated), true);
});

test("an ended contract is terminal, so past costs keep naming it", () => {
  const ended = transitionAgency(plan(PRO, "会社用"), "end");
  assert.equal(ended.state, "ended");
  assert.throws(
    () => transitionAgency(ended, "reinstate"),
    (error: unknown) => isStateTransitionError(error),
  );
});

test("a contract is paid one of exactly two ways", () => {
  // A budget that cannot tell a monthly plan from a metered one cannot say
  // what stopping a run would save.
  assert.deepEqual([...AGENCY_BILLING], ["monthly", "metered"]);
  const metered = newAgency({
    agencyId: API,
    companyId: COMPANY,
    provider: "anthropic",
    plan: "api",
    label: "本番用APIキー",
    billing: "metered",
  });
  assert.equal(metered.billing, "metered");
});

test("two contracts of the same plan are two contracts", () => {
  // A second Claude Pro on another account is a second agency. Provider and
  // plan do not identify one; the label is what a person reads.
  const first = plan(PRO, "会社用");
  const second = newAgency({
    agencyId: API,
    companyId: COMPANY,
    provider: "anthropic",
    plan: "claude-pro",
    label: "個人アカウント",
    billing: "monthly",
  });

  assert.notEqual(first.agencyId, second.agencyId);
  assert.equal(first.provider, second.provider);
  assert.equal(first.plan, second.plan);
  assert.notEqual(first.label, second.label);
});

test("one persona hired through two agencies is two employments", () => {
  // The point of the whole arrangement. The face is the same and the money is
  // not, so the office shows two people (ADR 0038).
  const throughPlan = newEmployment({
    employmentId: employmentId("employment_pro_01"),
    employeeId: MODEL,
    companyId: COMPANY,
    agencyId: PRO,
  });
  const throughApi = newEmployment({
    employmentId: employmentId("employment_api_01"),
    employeeId: MODEL,
    companyId: COMPANY,
    agencyId: API,
  });

  assert.equal(throughPlan.employeeId, throughApi.employeeId);
  assert.notEqual(throughPlan.employmentId, throughApi.employmentId);
  assert.notEqual(throughPlan.agencyId, throughApi.agencyId);
});
