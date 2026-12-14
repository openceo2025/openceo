# ADR 0137: bounded consolidation and visible work/learning progress

Status: Accepted. 2026-11-10, owner-requested adoption implementation. Partly withdrawn on 2026-12-14 by [ADR 0157](0157-remove-work-graphs-and-learning-candidates.md): the graph and learning sections of the dashboard are gone; the schedule execution records moved to `/schedule-runs`.

## Decision

Posting consolidation now exposes `read_posting_learning_batch`: oldest-first,
complete records, at most 12 and 8,000 characters. The writer returns the exact
read_after/read_through/source_ids. A stale or malformed batch is refused. Only
that batch's cursor advances and its source IDs remain with the dream. Legacy
writers remain compatible only when all unread records fit a single batch. A
large backlog can never be silently treated as read by the legacy shortcut.
The existing one-pass-per-local-day limit remains, and concurrent writes from
one employee serialize before checking it. No unbounded model replay is added.

`retire_posting_principles` retires a reference version with a reason. It keeps
the raw records, previous versions and consumed cursor. Active reference principles
and the latest processed pass are separate: retiring knowledge does not falsely
unread episodes or reuse an active version number. General project learning's
separate reviewer/candidate mechanism remains as ADR 0134.

Schedule result counts accept null for unknown, separately from confirmed zero.
Unknown reports never enter the unchanged-zero coalescing rule, and the office
renders them as 未確認. The new read-only `/work-graphs` dashboard shows graph
dependencies/assignees, attempts/checks/evidence, learning candidates and active
principles, unread episodes, and schedule execution records alongside their
reported business results. Equal repeated reports are counted deterministically;
they are not inferred successes. Existing schedules/frequencies and owner-created
plans are unchanged. Repairs can be assigned as checked graph nodes while an
uncertain send remains held; the dashboard itself never dispatches work or AI.

The same-origin GET endpoint uses existing owner/device authorization and child
room denial. Actual ended turns project as checking without marking the graph
done or mutating its saved version. Browser output escapes task/evidence strings.
Only a manual refresh reads more; there is no additional LLM polling loop.

## Verification

Read the installed Next.js 16.3 page/route-handler guides before implementation.
Offline tests cover oldest batch preservation, stale source arguments, concurrent
daily cap, retirement with retained cursor, and null versus zero. Build/gate
checks cover the page/API. Browser preview uses isolated recorded-mode fixture
data, not the live company or production publication accounts.

Final integration audit also binds graph dispatch to the exact turn ID returned by assignWork (never the employee's latest turn), retains learning-review reason/time, keeps malformed publication events pending without blocking independent valid projections, and shows confirmation basis in posting read views. Optional CodeGraph refuses a missing exact-worktree index; desktop MCP accepts only its pinned native binary/checksum and fixed headless arguments.

The supported Publisher boundary writes an append-only turn intent before invoking the executor. Ordinary turn completion cannot erase that marker. The marker disables graph-local retries even if the proposed node was labeled local; it is not model prose. A stopped/ended worker cannot begin a send at that boundary. This is a conservative supported-port guard, not classification of arbitrary shell/network effects.
