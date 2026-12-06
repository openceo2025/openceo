# ADR 0138: adopted features are enabled in ordinary startup

Status: Accepted. 2026-11-10. Supersedes ADR 0135's disabled-by-default rollout choice.

## Authority

The owner explicitly requests that every implementation in this chat be merged
into the normal branch and active during ordinary startup. This supersedes the
earlier staged rollout choice; it does not authorize publication, replay of an
uncertain send, a model/effort change, or access to an unrelated desktop window.

## Decision

Normal company work runs receive CodeGraph, R10 pet memory, Astra knowledge reads
and the managed desktop adapter without an employee-specific configuration file.
Each generated profile names exactly the actual employee, project and canonical
work folder. A matching owner profile may replace that adapter's configuration.
Ordinary conversations, recorded previews and the child room retain their
existing exclusions. Tool presence is availability, not evidence of usage.

Pinned packages are prepared and checked before the launcher stops an old company.
The supported batch launcher selects Node >=24.19 and a local Corepack wrapper,
without changing the global Node installation. Python and existing memory paths
are preserved. Missing required assets are reported rather than silently disabled.

CodeGraph builds its exact-root local index on first use, without a provider or
model. A lease prevents competing setup; an uncertain build leaves the lease for
inspection. Existing indexes are not claimed fresh solely from source identity.

Desktop setup uses only a fixed, company-owned scratch document in Notepad. It
binds an exact window ID from the native filtered inventory before a snapshot;
ambiguous or unrelated windows are refused. Opening that managed fixture is an
internal setup step, not an arbitrary launch tool exposed to the model. Actual
actions still need fresh single-use snapshot refs and the shared action lease.
Browser, clipboard and physical-input fallbacks remain absent.

R10's bounded decision context is now ON during ordinary pet startup. The exact
request/revision and complete root rules remain; budget overflow falls back to the
previous context with a diagnostic. R10_COMPACT_MEMORY=0 is an explicit comparison
override. Dreaming still requires valid source-bound model output and does not
replay PC actions. Live quality/cost improvements remain unmeasured.

Work graphs, separate checks, source-bound learning, non-sending reconciliation,
publication outbox and attributed shared experience use the already implemented
normal service paths. No fake graph, publication or learning candidate is inserted
into production just to demonstrate activation.

## Verification

Use the offline gate, run-profile/desktop-target tests and R10 loop tests. Then
merge the exact tested commits into main (OpenCEO/Publisher) and the current
slm-agent stream (R10), keep prior dirty artifacts, check fixed native MCPs and
start the real company from its normal launcher. Report startup, feature
availability, actual desktop validation and any unmeasured behavior separately.

Normal company startup also opens the existing R10 pet entrypoint. Its existing
single-instance mutex recalls an already running pet instead of starting another
model. The pet remains an independent interactive app when the company is closed.

The normal launcher checks the existing R10 Studio Publisher capabilities. A
healthy receiver is kept; when the loopback port is closed it starts Studio and
checks readiness without sending a post. A mismatched or unresponsive occupied
port is reported, never killed or replaced blindly.
