# ADR 0134: checked employee work graphs and reference learning

Status: Superseded on 2026-12-14 (withdrawn) by [ADR 0157](0157-remove-work-graphs-and-learning-candidates.md) (CO-145). Accepted 2026-11-10, explicitly requested by the owner.

> 2026-12-14 取り下げ: 9個の道具は一度も呼ばれず（2,535 回のやりとり）、仕事グラフ 0 件・学びの候補 0 件でした。社長の決定で道具と仕組みを外しました。`coordination.json` は消さずに残しています。

## Context

Existing assignments, compact work states and posting dreams were disconnected.
A completed model run did not establish a completed business task. Repeating an
entire workflow could recreate already finished work or an uncertain external send.

## Decision

The local company service persists `coordination.json` atomically, containing
schema-versioned graphs, their ordered event histories, episodes and learning
candidates. A graph is a plan, never approval. Existing employee/team permissions,
owner-turn authority, project worktrees and provider approval checks remain in
`assignWork`. No new employee is hired and no model/effort is changed.

`create_work_graph` accepts at most 40 nodes. Each names an existing employee and
project, task, dependencies, resources, inspection criteria and effect class.
`advance_work_graph` dispatches at most four ready nodes and returns immediately
after starting their existing worker runs. Graph versions reject stale writes.
Only pending nodes whose dependencies passed can run. Shared graph resources
serialize dispatch; the existing foundation reservation and executor leases are
still mandatory for real PC use. This file is owned by the single local company
service; it is not a distributed Temporal workflow or a cross-host lock.

Launch intent is saved before calling the bridge. Missing acknowledgements stop
as inconclusive, including after restart. `link_work_graph_run` accepts only an
existing run matching employee, project and exact graph/node/attempt marker; it
does not create a run. Refused or unknown dispatch does not automatically retry.
The coordinator must be a different employee from each worker (self-assignments
while the caller is running are refused).

An ended run becomes `checking`, never `done`. The graph owner records every
criterion and evidence reference with pass/fail/inconclusive/blocked. These are
attributed reviewer reports, not a claim that OpenCEO independently executed each
test. A failed local node alone can return to pending, with at most three attempts.
External-effect nodes have one attempt and never auto retry after a failed or
inconclusive check. Downstream and completed nodes are preserved.

Learning reads oldest-first complete episode records, at most 12/12,000 characters,
one contiguous project at a time. A candidate names all sources and the current
cursor. Separate employee review activates it, retires the prior project version
and advances only through that batch. Retirement retains sources and read position.
Unknowns/failures remain labeled. Normal work-run endings are recorded as
inconclusive episodes with turn/state pointers, not measured business successes.
Relevant active reference principles and bounded node status enter new-run context;
authority, live posting settings, KPIs, models and raw prompts are never rewritten.

All tools are denied server-side in a child room as well as hidden in its MCP.
Read tools expose records, not a new background model or polling loop. Corrupt
state fails closed instead of being replaced by an empty record.

## Validation and limits

Offline tests exercise dependency cycles, stale versions, shared resources,
bounded retries, launch uncertainty, separate checks and learning review/retirement.
They do not establish live provider quality, publishing recovery, cost savings,
or multi-process safety. Existing schedules and production records are untouched.
