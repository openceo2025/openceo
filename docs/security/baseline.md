# Security baseline

## Protected assets

- source code and unpublished game/content artifacts;
- provider credentials and short-lived sandbox/GitHub tokens;
- company/project membership and approval authority;
- customer identity, billing, earnings, and payout data;
- internal prompts, tool results, logs, and Mind Atlas knowledge;
- build provenance and release signatures.

## Primary trust boundaries

1. Browser/PWA to Control API.
2. Control Plane to Temporal.
3. Workflow/Activity to Agent Runtime.
4. Agent Runtime to MCP tools and Sandbox.
5. Sandbox to project Git repository.
6. Control Plane to payment/publishing providers.
7. Cloud product to isolated Tauri local product.
8. Runtime to observability providers.

Every crossing requires authentication where applicable, authorization, runtime validation, bounded payloads, redaction, correlation, timeout, and an explicit failure policy.

## Threats and required controls

| Threat                        | Baseline control                                                                                     |
| ----------------------------- | ---------------------------------------------------------------------------------------------------- |
| Prompt/tool injection         | treat model output as untrusted; schema-check arguments; capability allowlist; isolate context       |
| Cross-project data leak       | tenant/project scoping on every repository query; run-scoped sandbox; negative tests                 |
| Secret exfiltration           | short-lived scoped credentials; egress policy; log/output redaction; no secrets in prompts/artifacts |
| Duplicate external action     | idempotency key, durable attempt record, remote result reconciliation                                |
| Approval substitution         | fingerprint exact operation/arguments/artifact/cost; expiry; actor; single use                       |
| UI authorization bypass       | server-side authorization on every protected command and event subscription                          |
| Event spoof/reorder           | authenticated producer, persisted outbox, aggregate sequence, duplicate/gap handling                 |
| Sandbox escape/resource abuse | provider isolation, resource/time limits, restricted egress, immutable base image evidence           |
| Supply-chain compromise       | exact dependency versions, lockfile, review new packages, artifact provenance                        |
| Ledger manipulation           | append-only balanced entries, separation of duties, reconciliation, audit trail                      |
| Webhook forgery/replay        | provider signature, timestamp window, event deduplication, raw-body verification                     |
| Telemetry data leak           | allowlisted fields, redaction test, access/retention policy                                          |

## Secret rules

- Credentials never enter Git, YAML/JSON task files, fixtures, screenshots, logs, prompts, or chat.
- `.env.example` contains names only; real values use session environment or an approved secret manager.
- Never echo environment values while diagnosing configuration.
- Sandbox receives only the minimum short-lived credential for one task.
- Production and local/test credentials are separate.
- Rotation and revocation must be possible without source changes.

`@openceo/config` enforces the reporting half of these rules today: startup failures name the variable and the expectation and never the value, credentials are wrapped in `Secret` so that logging, serialization, spreading, and inspection cannot reach the value, and the production profile refuses fake authentication and fake adapters. See [local setup](../development/setup.md) for the variables and rules.

## External side effects

Dry-run or plan generation is not permission to execute. Publish, payment, payout, refund, message, deletion, account/repository creation, permission change, or production migration requires an exact plan and explicit human approval as defined by `INV-010`.

## Authorization policy

- The authenticated principal contributes only a verified actor identity; a
  request body or header never supplies company membership or capability.
- The server looks up membership by the exact company and actor and evaluates
  explicit company/project/resource-scoped grants with default deny.
- Command and event-subscription boundaries use the same policy port. A stable
  `NOT_AUTHORIZED` response does not distinguish missing membership, tenant
  mismatch, capability failure, or resource scope failure to the caller.
- Agent and system identities do not inherit human membership. They remain
  denied until an employment or scheduler policy is implemented and reviewed.

## Data minimization

- Store references/digests instead of source/log bodies when sufficient.
- Do not send complete repository content to model or telemetry providers by default.
- Define retention and deletion behavior before accepting personal or payment data.
- Vector search and JSONB payloads do not bypass row-level tenant authorization.

This is a baseline, not a claim of production readiness. A formal threat model, incident process, privacy policy, and jurisdiction-specific legal review are required before public operation.
