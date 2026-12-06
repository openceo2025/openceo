import type { CompanyId, ProjectId } from "../values/identifier.ts";
import { defineStateMachine } from "./machine.ts";

/**
 * The product and work boundary inside one company.
 *
 * `draft` exists because a project points at a source repository identity, and
 * that identity is decided once. Until it is, the project can be described but
 * must not accept work items. `archived` is terminal for the same reason
 * `closed` is terminal for a company: its artifacts and releases stay
 * referenceable, and new work belongs to a new project.
 *
 * States and edges are fixed by
 * docs/decisions/0006-foundation-lifecycle-states.md.
 */
export const PROJECT_STATES = [
  "draft",
  "active",
  "paused",
  "archived",
] as const;

export type ProjectState = (typeof PROJECT_STATES)[number];

export const PROJECT_TRANSITIONS = [
  "activate",
  "pause",
  "resume",
  "archive",
] as const;

export type ProjectTransition = (typeof PROJECT_TRANSITIONS)[number];

export const projectStateMachine = defineStateMachine<
  ProjectState,
  ProjectTransition
>({
  name: "project",
  initialState: "draft",
  states: PROJECT_STATES,
  transitions: PROJECT_TRANSITIONS,
  edges: {
    draft: { activate: "active", archive: "archived" },
    active: { pause: "paused", archive: "archived" },
    paused: { resume: "active", archive: "archived" },
    archived: {},
  },
});

export interface Project {
  readonly projectId: ProjectId;
  readonly companyId: CompanyId;
  readonly state: ProjectState;
}

export function newProject(input: {
  readonly projectId: ProjectId;
  readonly companyId: CompanyId;
}): Project {
  return Object.freeze({
    projectId: input.projectId,
    companyId: input.companyId,
    state: projectStateMachine.initialState,
  });
}

export function transitionProject(
  project: Project,
  transition: ProjectTransition,
): Project {
  return Object.freeze({
    ...project,
    state: projectStateMachine.apply(project.state, transition),
  });
}

/**
 * Reports whether the project may hold work items that start runs. Like the
 * company rule, this is a state question and never a substitute for
 * server-side authorization (INV-019).
 */
export function projectMayAcceptWork(project: Project): boolean {
  return project.state === "active";
}
