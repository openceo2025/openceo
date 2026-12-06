# ADR 0140: the open work states of somebody who left are closed, and kept

Status: Accepted. 2026-11-15. Extends ADR 0124 and ADR 0129.

## Authority

The owner, through Kai (secretary), 2026-11-15: read_work_state(all) still shows
Tsumugi's hourly-posting states as running/waiting under "（いない社員）"
(nicchi-20261109-2130-shichigosan, run-14840ea1…), which makes the desks hard
to read. Close them (keep the record, mark them closed) or leave them out of
what is shown; write which in an ADR, with tests.

## Decision

**Closed, not hidden.** When an employee is no longer in the company, each of
their open work states gets a next version: `status: "done"`, a new mark
`closed: "assignee_gone"`, and a note before `current` that OpenCEO closed it
and that it is not necessarily finished. Everything else it said stays. Every
version is still in `work-states.jsonl`.

- On dismissal: `dismiss` closes the dismissed employee's open states.
- At start: the company closes, once, the open states of anybody no longer
  among its employees. That is how the states of employees dismissed before
  this change are closed.
- If no employee can be read at all, nothing is closed: an empty list means the
  employees could not be read, not that everybody left.

Why closed and not filtered out of views: every reader (read_work_state, briefs,
the desks, the owner's screens) already treats `done` as finished, so one write
fixes all of them, and the record says who closed it and why. A filter would
have to be repeated in every reader and would leave the stored state saying
"running" for work nobody is doing.

## Consequences

- The states keep their ids and history; anybody who takes the work over can
  read the last version and open a new state.
- A former employee's folder recreated by a later write (Tsumugi's has only
  `resting.json` written after the dismissal) does not bring the employee back:
  presence is `store.employees()`, which needs a profile. That stray write is a
  separate defect, left as a pending task.
