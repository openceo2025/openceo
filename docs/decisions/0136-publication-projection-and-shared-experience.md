# ADR 0136: confirmed publication events and attributed account experience

Status: Accepted. 2026-11-10. Implements the owner-requested cross-system plan.

## Decision

Publisher ADR 0051 emits stable request/destination/revision/draft-bound events
atomically with formal result updates. The company polls their separate outbox
and acknowledges only after writing the original performer's idempotent experience.
It never calls publish while replaying an event. Unknown performers and invalid
events remain pending. The old Publisher without this capability is diagnosed
once and keeps its existing workflow; an upgraded pair must be restarted together.

Delayed confirmation appends a `confirmation` record to the performer's log.
Read views apply its canonical account/URL without overwriting the stored post
or counting it twice. Event basis and independent-verification flag remain in
that record. A reviewed image-reader report is labeled as such, not machine-
independent visual proof. Initial post recording now requires succeeded plus a
canonical X/note URL; ambiguous counts never create a successful experience.

`publisher_record_observation` and `publisher_reconcile_publication` go through
the authenticated active employee tool endpoint. They cannot supply actor,
authority or a consumer identity and cannot trigger the send path. Reconcile
without a reviewed observation remains inconclusive. Normal publishing still
uses the exact approval and the existing R10 reservation.

`read_account_posting_experience` and optional `performer` on the single-reader
tool let a secretary, supervisor or team leader read the performers they lead.
The response keeps attribution, per-performer counts, principles and source IDs,
with at most 12 recent posts. It does not copy posts into the reader's personal
memory, combine metrics from different observation windows, or guess account
aliases. Different saved KPIs and missing owner provenance remain explicit.

KPI writes require a current owner-request source. Exact repeated writes are
no-ops. `posting-profiles.json` atomically retains monotonic versions, history,
and the original owner-turn pointer; legacy profiles remain readable with missing
provenance marked. Neither learning nor a reader chooses which conflicting
business objective should win. Runtime morusuko/nicchi settings are untouched.

## Validation and limits

Offline tests cover duplicate event delivery, lost acknowledgements, local storage
failure, legacy-post enrichment, performer attribution, read authorization, KPI
conflicts, owner provenance and retained versions. This is not live confirmation
of the previously unknown posts, a real screenshot review, or KPI improvement.
