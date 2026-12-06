# Durable local vertical slice

E2E-002 is a deterministic, fake-only integration path. It binds the API to
PostgreSQL-backed repositories, the Temporal worker to the local fake agent and
sandbox, the transactional outbox to the project event stream, and the browser
client contract to cursor-safe reconnect behavior.

It does not call a real model, Agent SDK, cloud sandbox, Git provider, payment
provider, publication channel, or external telemetry service. The local
PostgreSQL and Temporal endpoints are loopback-only development infrastructure.

## Prerequisites

Start the disposable local stack:

```powershell
corepack pnpm run infra:up
corepack pnpm --filter @openceo/database run migration:check
corepack pnpm --filter @openceo/worker run build
```

The expected endpoints are PostgreSQL `127.0.0.1:55432` and Temporal
`127.0.0.1:57233`. `OPENCEO_TEMPORAL_ADDRESS` may point to another local
Temporal endpoint when necessary. No credential is read by this test.

## Run the durable test

From PowerShell:

```powershell
$env:OPENCEO_DURABLE_INTEGRATION = "1"
$env:OPENCEO_TEMPORAL_ADDRESS = "127.0.0.1:57233"
corepack pnpm --filter @openceo/api exec node --test src/durable-vertical-slice.integration.test.ts
Remove-Item Env:OPENCEO_DURABLE_INTEGRATION
Remove-Item Env:OPENCEO_TEMPORAL_ADDRESS
```

The test creates one fixed local company/project/work item, runs the fake
workflow, and removes exactly those rows and its temporary sandbox directory in
a `finally` block. It checks the accepted command, idempotent retry after API
reconstruction, worker restart during approval, outbox delivery, cursor
reconnect, approval rejection/expiry, activity-effect counts, artifact
digests/source commit, and Temporal history replay.

The normal offline gate does not enable this test. Run the repository gate
separately after the integration test:

```powershell
corepack pnpm run gate
```

The gate remains fake/offline and does not prove production readiness. Live
provider credentials, cloud resources, GitHub App installation, payment setup,
publication approval, and any public side effect remain human-controlled work.
