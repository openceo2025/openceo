# Architecture overview

## Status

これはOpenCEOの承認済みtarget architectureです。Foundation段階では各技術の導入は未完了です。正確なversion pinとprovider capabilityは、それぞれの実装タスクで公式一次情報を再確認して決めます。

## System planes

```text
┌──────────────── Interaction / Projection ────────────────┐
│ Next.js + React: commands, approvals, finance, Atlas     │
│ Phaser: projection of persisted runtime events only      │
└───────────────────────┬──────────────────────────────────┘
                        │ HTTP commands / event stream
┌──────────────── Control Plane ────────────────────────────┐
│ Fastify boundary                                         │
│ application services                                     │
│ domain: company, project, work, approval, ledger          │
└─────────────┬─────────────────────┬───────────────────────┘
              │                     │ transaction + outbox
              ▼                     ▼
┌──────── Orchestration ───────┐  PostgreSQL
│ Temporal workflows          │  ├─ relational business state
│ deterministic decisions     │  ├─ ltree hierarchy
└─────────────┬────────────────┘  ├─ pgvector retrieval index
              │ activities       └─ JSONB versioned payloads
┌──────── Execution Plane ──────────────────────────────────┐
│ agent adapter -> official Agent SDK                       │
│ MCP adapters -> Mind Atlas / Godot                        │
│ sandbox adapter -> Daytona, later ECS Fargate             │
│ GitHub App -> branch / commit / PR                        │
└─────────────┬─────────────────────────────────────────────┘
              │ verified artifacts and events
┌──────── Publishing / Economic Plane ──────────────────────┐
│ Astro catalog / Cloudflare Pages / R2                     │
│ staged external channels                                  │
│ Stripe + independent double-entry ledger                  │
└───────────────────────────────────────────────────────────┘
```

## Dependency direction

```text
delivery adapters ─┐
workflow adapters ─┼─> application services ─> domain
storage adapters  ─┘             │
                                 └─> domain ports

web UI ─> versioned API/event contracts
Phaser ─> projection reducer ─> runtime events
```

Domain code must not import Next.js, Fastify, Phaser, Temporal, Drizzle, provider SDKs, Stripe, Cloudflare, GitHub, or Godot code. Adapters depend inward on ports; domain never depends outward on adapters.

## Sources of truth

| Concern                    | Source of truth                            | Explicitly not the source of truth             |
| -------------------------- | ------------------------------------------ | ---------------------------------------------- |
| Business entity state      | PostgreSQL transaction state               | browser state, Phaser sprite, Temporal history |
| Workflow progress          | Temporal history plus projected run status | an LLM message                                 |
| User-visible live activity | persisted versioned events                 | animation timers or guessed activity           |
| Authorization              | server-side membership/capability policy   | hidden UI controls                             |
| Internal balance           | append-only double-entry ledger            | Stripe dashboard or mutable balance field      |
| Payment settlement         | verified Stripe events plus reconciliation | client callback                                |
| Project source             | project-specific Git repository            | generated sandbox workspace                    |
| Artifact identity          | digest plus source/run provenance          | filename or latest tag alone                   |
| Knowledge hierarchy        | relational IDs plus `ltree`                | vector similarity result                       |
| Semantic retrieval         | `pgvector` index                           | authorization or ownership decision            |

## Command-to-projection flow

```text
1. Client sends a command with commandId and idempotencyKey.
2. API authenticates, authorizes, validates, and records intent.
3. Application transaction updates state and appends an outbox event.
4. Workflow starts or receives a signal using stable identifiers.
5. Workflow schedules idempotent Activities; network/DB/tool work stays there.
6. Activities emit versioned events and artifact digests.
7. Outbox publisher delivers events at least once.
8. Client resumes from aggregate sequence, deduplicates eventId, and reduces state.
9. Phaser maps projected state to animation; it never changes business state.
```

WebSocket/Broadcast delivery is at-least-once. Reconnection must recover from persisted sequence; a live socket is an optimization, not durable storage.

## Planned repository boundaries

| Path                     | Owns                                       | Must not own                            |
| ------------------------ | ------------------------------------------ | --------------------------------------- |
| `apps/web`               | UI and projection                          | authorization decisions, provider calls |
| `apps/api`               | transport/auth/input boundary              | long-running agent work                 |
| `apps/worker`            | Temporal wiring                            | UI or provider-independent policy       |
| `apps/catalog`           | public catalog                             | Control Plane secrets                   |
| `apps/desktop`           | isolated local product                     | withdrawable cloud economy              |
| `packages/domain`        | pure policy and state transitions          | framework/SDK imports                   |
| `packages/contracts`     | versioned wire schemas and generated types | business orchestration                  |
| `packages/database`      | schema/migrations/repositories             | HTTP/UI behavior                        |
| `packages/integrations`  | explicit provider adapters                 | cross-provider hidden behavior          |
| `packages/observability` | trace/metric/redaction plumbing            | raw secrets/source capture              |
| `game-runtime/godot`     | template/headless validation/export        | Control Plane state                     |

Folders are created only by the task that supplies their test/build boundary. Empty placeholder applications are avoided.

## Target technology tracks

The approved direction supplied for this project is:

- Next.js 16, React 19, Phaser 4 for Web/PWA.
- TypeScript, Fastify, TypeBox, Drizzle for Control Plane.
- Temporal Cloud for durable workflows.
- official Agent SDKs behind internal adapters; MCP for Mind Atlas and Godot.
- Daytona Cloud first, ECS Fargate as a later sandbox option.
- PostgreSQL with `ltree`, `pgvector`, and versioned JSONB where appropriate.
- Godot 4.7 and GDScript for generated games.
- GitHub App and one repository per generated project.
- Astro, Cloudflare Pages, and R2 for the public catalog.
- Stripe Checkout/Billing/Connect plus an independent double-entry ledger.
- Python/Inspect AI for model evaluation.
- OpenTelemetry, Langfuse, and Sentry behind privacy/redaction policy.
- PWA before Capacitor; Tauri 2 as a separate local product.

These are target tracks, not proof of an installed package, available account, current price, or verified provider capability. `PLAT-001` and each adapter task record exact versions and verification dates.

## Related documents

- [Architecture invariants](invariants.md)
- [Domain model](../domain/model.md)
- [Runtime event contract](../contracts/runtime-events.md)
- [Decision records](../decisions/README.md)
- [Security baseline](../security/baseline.md)
