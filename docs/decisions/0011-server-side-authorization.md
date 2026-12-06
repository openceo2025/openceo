# ADR 0011: Use one server-side resource policy for commands and subscriptions

- Status: Accepted
- Date: 2026-08-14
- Supersedes: none

## Context

The first API boundary carried company and capability values in the development
identity principal. That is useful for exercising the HTTP shape, but it is not
an authorization source: a request body or header can be forged, and a company
membership must not become a confused-deputy grant for another actor or tenant.
The same decision also has to protect the future event stream, or a client could
be denied for a command and still subscribe to another project's events.

## Decision

OpenCEO uses one application-owned `AuthorizationPolicy` port for every
protected command and event subscription.

- An authenticated `Principal` contains only the verified actor identity and
  actor kind. Company and capability claims from the client are ignored.
- The policy looks up a membership by the exact `(companyId, actorId)` target
  and accepts only explicit capability grants from that membership.
- Every grant has a scope of `company`, `project`, or `resource`. A narrower
  scope cannot authorize a different project or resource. Roles are descriptive
  membership metadata; they do not silently grant capabilities.
- Commands are mapped to the exact company, project, and work-item resource.
  Event subscriptions use `work_item.read` and include the exact project and
  aggregate stream identity.
- Missing membership, actor mismatch, tenant mismatch, unsupported actor kind,
  missing capability, and scope mismatch are internal denial reasons. The
  public API maps all of them to the same `NOT_AUTHORIZED` response without
  revealing whether a resource exists.
- Human membership is the only actor policy implemented in this slice. Agent
  employment and system scheduler authority require a separate reviewed policy;
  they default to deny.
- The development fake identity adapter is constructible only outside the
  production profile. Production configuration also rejects fake authentication.

The database adapter exposes tenant-and-actor-scoped membership and capability
queries. The current persisted capability rows are company-scoped; the
application port already represents project/resource scopes so adding a
narrower persisted grant is an explicit schema change rather than an implicit
global allow.

## Consequences

- API routes and application services can both check the same policy without
  trusting UI visibility or request claims.
- Realtime delivery can add cursor, replay, and backpressure behavior without
  inventing a second authorization vocabulary.
- Local tests need explicit server-side membership fixtures, which makes a
  missing grant fail closed and keeps the offline path deterministic.
- A real identity adapter, production database composition, and agent/system
  authority remain separate work and are not claimed by this ADR.

## Alternatives considered

- Trusting company and capability headers: rejected because they are caller
  claims, not proof of membership or authority.
- Mapping roles directly to an allow-all capability set: rejected because role
  names are not resource grants and would make later scope restrictions unsafe.
- Maintaining separate command and event authorization: rejected because the
  two boundaries would drift and permit subscription-based data leakage.

## Verification

- `corepack pnpm --filter @openceo/application run test` covers default deny,
  actor/tenant/capability failures, project scope, and shared event policy.
- `corepack pnpm --filter @openceo/api run test` covers header-claim refusal,
  cross-tenant API denial, and production fake-identity refusal.
- `corepack pnpm --filter @openceo/database run typecheck` covers the
  membership repository surface.
- `corepack pnpm run gate` passes offline; no provider, credential, or external
  side effect is used.
