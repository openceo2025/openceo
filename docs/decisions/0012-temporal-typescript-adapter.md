# ADR 0012: Use a pinned Temporal TypeScript adapter for durable local runs

- Status: Accepted
- Date: 2026-08-14
- Supersedes: none

## Context

`packages/workflows` already contains the provider-neutral work-item decision
model and an explicitly non-durable in-memory runner. `TMP-001` needs a durable
execution boundary without making the application or domain packages depend on
a workflow engine.

The Temporal TypeScript setup guide documents the separate client, worker, and
workflow packages, and requires Node 20 or newer. The testing guidance
distinguishes replay tests from server-backed integration tests. Both were
checked on 2026-08-14 against the official documentation.

## Decision

Use the official Temporal TypeScript SDK in the `apps/worker` composition root,
pinning all three packages to the same exact version:

| Package                | Version  | Source                                                                     | Verified   |
| ---------------------- | -------- | -------------------------------------------------------------------------- | ---------- |
| `@temporalio/client`   | `1.21.1` | [npm package](https://www.npmjs.com/package/@temporalio/client/v/1.21.1)   | 2026-08-14 |
| `@temporalio/worker`   | `1.21.1` | [npm package](https://www.npmjs.com/package/@temporalio/worker/v/1.21.1)   | 2026-08-14 |
| `@temporalio/workflow` | `1.21.1` | [npm package](https://www.npmjs.com/package/@temporalio/workflow/v/1.21.1) | 2026-08-14 |

The adapter has these boundaries:

- `packages/workflows` remains free of Temporal imports and keeps the pure
  decision function and provider-neutral `WorkflowClient` port.
- `apps/worker/src/workflows.ts` contains only deterministic Workflow code. It
  schedules Activities, handles a typed signal, exposes a typed query, uses a
  Temporal timer for the approval wait, and never reads process state,
  database, filesystem, network, wall-clock time, or randomness.
- `apps/worker/src/client.ts` maps start, signal, and describe to Temporal and
  does not expose a Temporal handle through the application port.
- Activity IDs are the stable activity idempotency keys from the pure model.
  Runtime event IDs are derived from the workflow ID and aggregate sequence.
  Activity and event adapters must make those keys idempotent before they are
  connected to PostgreSQL or an external provider.
- The local worker registers an in-memory fake Activity adapter only. It is a
  boundary test fixture, not a real Agent SDK, sandbox, database, Temporal
  Cloud, or provider connection.
- Approval expiry is calculated before the Workflow starts and passed as plain
  input. The Workflow fails closed when that policy data is absent; it never
  invents an expiry from the host clock.

## Consequences

- A local Temporal service can resume an approval wait after the worker process
  is stopped and started again.
- Server-backed integration is opt-in because the normal `gate` must remain
  offline and must not require Docker or credentials.
- The current event Activity is an in-memory idempotent stand-in. PostgreSQL
  state plus outbox atomicity and a real persisted event stream remain part of
  `E2E-002`/`RT-001`, not an unearned claim of production durability.
- Workflow histories are replayed with `Worker.runReplayHistory`; future
  incompatible Workflow changes must use Temporal versioning/patching policy
  before old histories are deployed against them.

## Alternatives considered

- Keeping the in-memory runner as the only execution path: rejected for M4
  because process restart loses the run and approval state.
- Importing Temporal into `packages/workflows`: rejected because it would make
  every caller and test depend on the engine and violate the port boundary.
- Connecting to Temporal Cloud: rejected; credentials, account configuration,
  and external services are outside this local task.
- Adding `@temporalio/testing` to the normal test path: rejected because its
  test server would add a download/runtime dependency to the offline gate. The
  server-backed check uses the already-pinned local Docker service instead.

## Verification

- `corepack pnpm --filter @openceo/worker run test` passes the offline Activity
  idempotency test and skips the integration test unless explicitly enabled.
- With the local stack running,
  `$env:OPENCEO_TEMPORAL_INTEGRATION='1'; corepack pnpm --filter @openceo/worker run test`
  passes the worker-restart approval-resume test and replays the captured
  Temporal history.
- `corepack pnpm run check:boundaries` and
  `corepack pnpm run check:external-io` pass.

Primary references checked on 2026-08-14:

- [Temporal TypeScript setup](https://docs.temporal.io/develop/typescript/set-up-your-local-typescript)
- [Temporal TypeScript testing guidance](https://docs.temporal.io/develop/typescript/best-practices/testing-suite)
