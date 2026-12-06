# ADR 0034: Daytona sandbox adapter remains plan-only until approved execution

- Status: Accepted
- Date: 2026-08-14
- Scope: `SBX-002`

## Decision

The Daytona adapter implements the `@openceo/sandbox` port behind a small
provider-shaped transport. Normal tests use `RecordingDaytonaTransport`; it
does not open a socket, spawn a process, read a credential, or create a remote
workspace. Every operation produces an exact, credential-free plan containing
the provider operation, bounded timeout, path/command identity, and content
digest where applicable.

The future live binding must be constructed through
`createDaytonaLiveTransport`, which requires an unexpired approved execution
context containing an actor, approval, plan fingerprint, credential reference,
and expiry. The credential reference is an identifier only; the credential
value is not accepted by this package. Provider errors are mapped to the safe
`PROVIDER_FAILURE` sandbox code and never expose provider diagnostics through
the sandbox port.

The adapter always requests `networkBlockAll: true` because the OpenCEO port
currently represents the offline policy as `networkAccess: false`. Command
arguments are shell-quoted, paths are remote-relative and contained, output is
discarded after the bounded digest decision, and artifacts return metadata and
provenance rather than source bodies.

## Official evidence checked on 2026-08-14

- The official [Daytona TypeScript SDK package](https://www.npmjs.com/package/@daytona/sdk)
  listed version `0.202.0`. The deprecated `@daytonaio/sdk` package is not
  added; its official package page says the SDK moved to `@daytona/sdk`.
- The official [TypeScript SDK reference](https://www.daytona.io/docs/en/typescript-sdk/daytona/)
  documents sandbox creation from image/snapshot parameters, a bounded create
  timeout, and the default API URL used by the plan.
- The official [process execution reference](https://www.daytona.io/docs/en/process-code-execution/)
  documents command execution with a working directory and timeout. The
  adapter keeps the command and cwd explicit and applies its own output limit.
- The official [network limits reference](https://www.daytona.io/docs/en/network-limits/)
  documents `networkBlockAll`, domain/IP allow lists, and organization-tier
  precedence. The adapter chooses the fail-closed block-all request.
- The official [sandbox reference](https://www.daytona.io/docs/en/sandboxes/)
  documents isolated sandboxes, resource classes, lifecycle behavior, and
  ephemeral/auto-delete options. The plan uses ephemeral creation plus an
  auto-delete interval and still requires explicit delete during teardown.
- The official [limits reference](https://www.daytona.io/docs/en/limits/)
  documents tier-dependent resource, creation, lifecycle, and rate limits.
  The official [billing reference](https://www.daytona.io/docs/en/billing/)
  documents pay-as-you-go resource reservation and that started/transition
  states bill reserved resources. No price or tier is assumed in code; a human
  must choose the account, region, resource class, and spending ceiling before
  live use.

## Consequences

- The current repository proves conformance, isolation, timeout, output/file
  limits, artifact digest, provider failure, teardown, and approval guards
  without an external service.
- The package deliberately does not claim that Daytona is connected, that a
  live account is configured, or that the selected resource class is suitable
  or affordable.
- A future task may add the official SDK only after dependency, license,
  credential, rate-limit, retry, cost-ceiling, and human-approval decisions are
  recorded. That task must retain the transport boundary and rerun the
  external-I/O checks.
