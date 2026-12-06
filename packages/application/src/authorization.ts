import type { Command, CommandType } from "@openceo/contracts";

/**
 * Capabilities are explicit grants, not claims carried by a browser request.
 * The membership directory is the authority for these values.
 */
export const CAPABILITIES = [
  "work_item.read",
  "work_item.write",
  /** Spending authority: starting a run costs sandbox and model budget. */
  "work_item.execute",
  "work_item.approve",
  /**
   * Moving a company's money. Separate from `work_item.execute`, which is
   * authority to start work that will cost something; this is authority to
   * record what it cost, to reserve against an approval, and to correct a
   * posting. A member who may run work is not automatically a member who may
   * rewrite the books.
   */
  "ledger.post",
] as const;

export type Capability = (typeof CAPABILITIES)[number];

/** Roles describe a membership; explicit capability rows are the authority. */
export const ROLES = ["owner", "admin", "member", "viewer"] as const;
export type Role = (typeof ROLES)[number];

export const RESOURCE_KINDS = ["work_item", "run", "event_stream"] as const;
export type ResourceKind = (typeof RESOURCE_KINDS)[number];

/** The exact resource a protected operation is about. */
export type AuthorizationResource =
  | { readonly kind: "company"; readonly companyId: string }
  | {
      readonly kind: "project";
      readonly companyId: string;
      readonly projectId: string;
    }
  | {
      readonly kind: ResourceKind;
      readonly companyId: string;
      readonly projectId: string;
      readonly resourceId: string;
    };

/**
 * A grant is always scoped. The current database schema stores company-scoped
 * grants; project and resource scopes are part of this port so a narrower
 * grant can be added without making authorization global by default.
 */
export type CapabilityScope =
  | { readonly kind: "company"; readonly companyId: string }
  | {
      readonly kind: "project";
      readonly companyId: string;
      readonly projectId: string;
    }
  | {
      readonly kind: "resource";
      readonly companyId: string;
      readonly projectId: string;
      readonly resourceKind: ResourceKind;
      readonly resourceId: string;
    };

export interface CapabilityGrant {
  readonly capability: Capability;
  readonly scope: CapabilityScope;
}

export interface MembershipRecord {
  readonly companyId: string;
  readonly actorId: string;
  readonly role: Role;
  readonly grants: readonly CapabilityGrant[];
}

export interface MembershipLookup {
  readonly companyId: string;
  readonly actorId: string;
}

/** Persistence/application adapter for server-side membership lookup. */
export interface MembershipDirectory {
  find(lookup: MembershipLookup): Promise<MembershipRecord | null>;
}

/**
 * An authenticated identity. It deliberately contains no company or
 * capability claim. The target company comes from the validated command and
 * membership/capability authority comes from the server-side directory.
 */
export interface Principal {
  readonly actorId: string;
  readonly actorKind: "human" | "agent" | "system";
}

export type AuthorizationDecision =
  | { readonly allowed: true }
  /**
   * Internal reasons are intentionally coarser than resource existence. They
   * are useful to an audit sink but are mapped to one public error by the API.
   */
  | { readonly allowed: false; readonly reason: AuthorizationFailure };

export type AuthorizationFailure =
  | "actor_mismatch"
  | "membership_missing"
  | "tenant_mismatch"
  | "unsupported_actor_kind"
  | "missing_capability"
  | "resource_scope_mismatch";

export interface AuthorizationRequest {
  readonly principal: Principal;
  readonly capability: Capability;
  readonly resource: AuthorizationResource;
}

export interface EventSubscriptionRequest {
  readonly principal: Principal;
  readonly companyId: string;
  readonly projectId: string;
  readonly aggregateType: string;
  readonly aggregateId: string;
}

export interface AuthorizationPolicy {
  /** The common resource/capability decision boundary. */
  authorize(request: AuthorizationRequest): Promise<AuthorizationDecision>;
  /** Command boundary used by both the HTTP route and the command service. */
  authorizeCommand(
    principal: Principal,
    command: Command,
  ): Promise<AuthorizationDecision>;
  /** Future realtime boundary; it uses the same policy as commands. */
  authorizeEventSubscription(
    request: EventSubscriptionRequest,
  ): Promise<AuthorizationDecision>;
}

/**
 * The capability each command requires.
 *
 * Written as a total map over `CommandType` rather than a lookup with a
 * default. A default would silently grant a new command whatever the fallback
 * is; a total map fails to compile until someone decides.
 */
export const COMMAND_CAPABILITIES = {
  "work_item.create": "work_item.write",
  "work_item.mark_ready": "work_item.write",
  "work_item.start": "work_item.execute",
  "work_item.accept": "work_item.approve",
  "work_item.unblock": "work_item.write",
  "work_item.cancel": "work_item.execute",
} as const satisfies Record<CommandType, Capability>;

export const EVENT_SUBSCRIPTION_CAPABILITY: Capability = "work_item.read";

function denied(reason: AuthorizationFailure): AuthorizationDecision {
  return Object.freeze({ allowed: false as const, reason });
}

function resourceMatches(
  scope: CapabilityScope,
  resource: AuthorizationResource,
): boolean {
  if (scope.kind === "company") {
    return resource.companyId === scope.companyId;
  }
  if (scope.kind === "project") {
    return (
      resource.companyId === scope.companyId &&
      resource.kind !== "company" &&
      resource.projectId === scope.projectId
    );
  }
  return (
    resource.kind === scope.resourceKind &&
    resource.companyId === scope.companyId &&
    resource.projectId === scope.projectId &&
    resource.resourceId === scope.resourceId
  );
}

function decideWithMembership(
  principal: Principal,
  capability: Capability,
  resource: AuthorizationResource,
  membership: MembershipRecord | null,
): AuthorizationDecision {
  if (principal.actorKind !== "human") {
    // Agent employment and system identities need their own policy source. A
    // human membership must never become a confused-deputy grant for either.
    return denied("unsupported_actor_kind");
  }
  if (membership === null) {
    return denied("membership_missing");
  }
  if (membership.actorId !== principal.actorId) {
    return denied("actor_mismatch");
  }
  if (membership.companyId !== resource.companyId) {
    return denied("tenant_mismatch");
  }

  const capabilityGrants = membership.grants.filter(
    (grant) => grant.capability === capability,
  );
  if (capabilityGrants.length === 0) {
    return denied("missing_capability");
  }
  if (
    !capabilityGrants.some((grant) => resourceMatches(grant.scope, resource))
  ) {
    return denied("resource_scope_mismatch");
  }
  return Object.freeze({ allowed: true as const });
}

function resourceForCommand(command: Command): AuthorizationResource {
  switch (command.commandType) {
    case "work_item.create":
    case "work_item.mark_ready":
    case "work_item.start":
    case "work_item.accept":
    case "work_item.unblock":
    case "work_item.cancel":
      return {
        kind: "work_item",
        companyId: command.companyId,
        projectId: command.projectId,
        resourceId: command.payload.workItemId,
      };
  }
}

/**
 * Pure command authorization against one already-loaded membership record.
 * The policy adapter below performs the lookup; keeping this function pure
 * makes the confused-deputy and scope rules independently testable.
 */
export function authorizeCommand(
  principal: Principal,
  command: Command,
  membership: MembershipRecord | null,
): AuthorizationDecision {
  if (
    command.actor.id !== principal.actorId ||
    command.actor.kind !== principal.actorKind
  ) {
    return denied("actor_mismatch");
  }
  return decideWithMembership(
    principal,
    COMMAND_CAPABILITIES[command.commandType],
    resourceForCommand(command),
    membership,
  );
}

function eventResource(
  request: EventSubscriptionRequest,
): AuthorizationResource {
  return {
    kind: "event_stream",
    companyId: request.companyId,
    projectId: request.projectId,
    // The aggregate type is part of the identity so one stream name cannot be
    // confused with another aggregate type using the same opaque ID.
    resourceId: `${request.aggregateType}:${request.aggregateId}`,
  };
}

/** Builds the one server-side policy used by commands and subscriptions. */
export function createAuthorizationPolicy(
  directory: MembershipDirectory,
): AuthorizationPolicy {
  const find = (lookup: MembershipLookup) => directory.find(lookup);
  const policy: AuthorizationPolicy = {
    authorize: async ({ principal, capability, resource }) => {
      const membership = await find({
        actorId: principal.actorId,
        companyId: resource.companyId,
      });
      return decideWithMembership(principal, capability, resource, membership);
    },
    authorizeCommand: async (principal, command) => {
      if (
        command.actor.id !== principal.actorId ||
        command.actor.kind !== principal.actorKind
      ) {
        return denied("actor_mismatch");
      }
      const membership = await find({
        actorId: principal.actorId,
        companyId: command.companyId,
      });
      return authorizeCommand(principal, command, membership);
    },
    authorizeEventSubscription: async (request) => {
      const resource = eventResource(request);
      const membership = await find({
        actorId: request.principal.actorId,
        companyId: resource.companyId,
      });
      return decideWithMembership(
        request.principal,
        EVENT_SUBSCRIPTION_CAPABILITY,
        resource,
        membership,
      );
    },
  };
  return Object.freeze(policy);
}

/** A safe default for any composition root that forgot to bind a directory. */
export const denyAuthorizationPolicy = createAuthorizationPolicy({
  find: async () => null,
});

/**
 * Test/development fixture helper. It creates explicit company-scoped grants;
 * callers needing narrower authority must pass `grants` directly.
 */
export function createMembershipRecord(input: {
  readonly companyId: string;
  readonly actorId: string;
  readonly role?: Role;
  readonly capabilities?: readonly Capability[];
  readonly grants?: readonly CapabilityGrant[];
}): MembershipRecord {
  const companyId = input.companyId;
  const grants =
    input.grants ??
    (input.capabilities ?? []).map((capability) => ({
      capability,
      scope: { kind: "company" as const, companyId },
    }));
  return Object.freeze({
    companyId,
    actorId: input.actorId,
    role: input.role ?? "member",
    grants: Object.freeze(grants.map((grant) => Object.freeze(grant))),
  });
}

/** In-memory directory used only by offline tests and the local fake slice. */
export function createInMemoryMembershipDirectory(
  records: readonly MembershipRecord[],
): MembershipDirectory {
  const byKey = new Map(
    records.map((record) => [
      JSON.stringify([record.companyId, record.actorId]),
      record,
    ]),
  );
  return Object.freeze({
    find: async ({ companyId, actorId }: MembershipLookup) =>
      byKey.get(JSON.stringify([companyId, actorId])) ?? null,
  });
}

export function createInMemoryAuthorizationPolicy(
  records: readonly MembershipRecord[],
): AuthorizationPolicy {
  return createAuthorizationPolicy(createInMemoryMembershipDirectory(records));
}
