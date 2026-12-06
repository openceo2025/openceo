# Telemetry boundary

OBS-001 adds a provider-neutral telemetry boundary for the local durable
vertical slice. It is an instrumentation port, not a production observability
deployment.

## Default behavior

- `Telemetry` has no exporter unless one is passed explicitly.
- Sampling is explicit: `always_on` is the default only after an exporter is
  configured; `always_off` disables records even when an exporter exists.
- The local `RecordingTelemetryExporter` is bounded and intended for tests and
  operator diagnostics.
- Sentry and Langfuse are SDK-free adapter ports. No provider SDK, credential,
  network call, or remote exporter is installed by this task.

## Data boundary

Telemetry attributes use a reviewed allowlist. Unknown keys are dropped and
known secret- or personal-data-shaped values are replaced before export. The
slice exports correlation, event identity, outcome, source commit, artifact
digest, artifact kind, and bounded artifact size metadata. It does not export
source bodies, prompts, tokens, personal data, raw tool output, or arbitrary
objects.

The API derives a deterministic trace ID from the command correlation ID. The
Temporal workflow carries that ID as plain data, and Activity-side recording
uses it for command, Activity, tool event, runtime event, and artifact records.
Runtime event payloads are inspected only for allowlisted metadata; the full
payload is never forwarded to telemetry.

## Failure policy

Telemetry is non-authoritative. Exporter exceptions are counted and swallowed;
the local Activity wrapper also guards optional instrumentation. A telemetry
failure cannot authorize a command, change a run, append a business event, or
create an artifact.

The implementation is intentionally SDK-neutral. A future external adapter
must preserve the same allowlist, redaction, bounded payload, credential, and
human-approval controls before any live export is enabled.
