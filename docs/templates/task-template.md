# Task template

The machine-readable source is an object in `tasks/backlog.json` with these fields:

```json
{
  "id": "AREA-001",
  "title": "Outcome-oriented title",
  "milestone": "M1",
  "status": "pending",
  "priority": 1,
  "depends_on": ["FND-001"],
  "outcome": "One externally observable result.",
  "scope": ["Included behavior"],
  "non_goals": ["Explicitly excluded behavior"],
  "allowed_paths": ["path/**"],
  "docs_to_read": ["AGENTS.md"],
  "invariants": ["INV-001"],
  "acceptance_criteria": ["Testable criterion"],
  "verification": ["exact command"],
  "evidence": [],
  "blocked_reason": null
}
```

Rules:

- One task should normally fit one coherent implementation/review cycle.
- `outcome` describes behavior, not files to create.
- `acceptance_criteria` must be objectively pass/fail.
- `verification` commands must be executable after the task's deliverables exist.
- Use forward-slash repository-relative paths.
- A `done` task has non-empty `evidence`; a `blocked` task has `blocked_reason`.
- Live external action is never hidden inside an implementation task.
