import assert from "node:assert/strict";
import test from "node:test";
import {
  agencyId,
  companyId,
  employeeId,
  employmentId,
  projectId,
} from "../values/identifier.ts";
import { companyMayOperate, newCompany, transitionCompany } from "./company.ts";
import {
  employmentMayWork,
  newEmployeeProfile,
  newEmployment,
  transitionEmployeeProfile,
  transitionEmployment,
} from "./employee.ts";
import { isStateTransitionError } from "./errors.ts";
import {
  newProject,
  projectMayAcceptWork,
  transitionProject,
} from "./project.ts";

const COMPANY = companyId("company_demo_01");
const PROJECT = projectId("project_demo_01");
const EMPLOYEE = employeeId("employee_demo_01");
const EMPLOYMENT = employmentId("employment_demo_01");
const AGENCY = agencyId("agency_demo_01");

test("a company starts active and can be suspended and reinstated", () => {
  const company = newCompany(COMPANY);
  assert.equal(company.state, "active");
  assert.equal(companyMayOperate(company), true);
  const suspended = transitionCompany(company, "suspend");
  assert.equal(companyMayOperate(suspended), false);
  assert.equal(transitionCompany(suspended, "reinstate").state, "active");
});

test("a closed company is never reopened", () => {
  const closed = transitionCompany(newCompany(COMPANY), "close");
  assert.throws(
    () => transitionCompany(closed, "reinstate"),
    (error: unknown) =>
      isStateTransitionError(error) &&
      error.code === "TERMINAL_STATE" &&
      error.machine === "company",
  );
});

test("a draft project cannot accept work until it is activated", () => {
  const project = newProject({ projectId: PROJECT, companyId: COMPANY });
  assert.equal(project.state, "draft");
  assert.equal(projectMayAcceptWork(project), false);
  const active = transitionProject(project, "activate");
  assert.equal(projectMayAcceptWork(active), true);
  assert.equal(projectMayAcceptWork(transitionProject(active, "pause")), false);
});

test("an archived project is terminal from every non-terminal state", () => {
  const draft = newProject({ projectId: PROJECT, companyId: COMPANY });
  const active = transitionProject(draft, "activate");
  const paused = transitionProject(active, "pause");
  for (const project of [draft, active, paused]) {
    assert.equal(transitionProject(project, "archive").state, "archived");
  }
});

test("an employee profile can retire from draft or available", () => {
  const draft = newEmployeeProfile(EMPLOYEE);
  assert.equal(draft.state, "draft");
  assert.equal(transitionEmployeeProfile(draft, "retire").state, "retired");
  const available = transitionEmployeeProfile(draft, "publish");
  assert.equal(transitionEmployeeProfile(available, "retire").state, "retired");
});

test("an employment only works while it is active", () => {
  const offered = newEmployment({
    employmentId: EMPLOYMENT,
    employeeId: EMPLOYEE,
    companyId: COMPANY,
    agencyId: AGENCY,
  });
  assert.equal(employmentMayWork(offered), false);
  const active = transitionEmployment(offered, "accept");
  assert.equal(employmentMayWork(active), true);
  const suspended = transitionEmployment(active, "suspend");
  assert.equal(employmentMayWork(suspended), false);
  assert.equal(
    employmentMayWork(transitionEmployment(suspended, "reinstate")),
    true,
  );
});

test("a withdrawn offer and an ended employment are both terminal", () => {
  const offered = newEmployment({
    employmentId: EMPLOYMENT,
    employeeId: EMPLOYEE,
    companyId: COMPANY,
    agencyId: AGENCY,
  });
  const withdrawn = transitionEmployment(offered, "withdraw");
  assert.equal(withdrawn.state, "ended");
  assert.throws(
    () => transitionEmployment(withdrawn, "accept"),
    (error: unknown) =>
      isStateTransitionError(error) && error.code === "TERMINAL_STATE",
  );
});

test("lifecycle records are frozen and keep their identity across transitions", () => {
  const project = newProject({ projectId: PROJECT, companyId: COMPANY });
  const active = transitionProject(project, "activate");
  assert.equal(Object.isFrozen(active), true);
  assert.equal(active.projectId, PROJECT);
  assert.equal(active.companyId, COMPANY);
  assert.equal(project.state, "draft");
});
