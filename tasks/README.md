# Machine-readable backlog

`backlog.json` is the status source of truth. `TASKS.md` is its human-oriented milestone summary.

## Commands

```powershell
npm.cmd run task:next
npm.cmd run task:show -- PLAT-001
npm.cmd run task:verify -- PLAT-001
npm.cmd run check:repo
npm.cmd run gate
```

`task:next` computes readiness; readiness is not manually stored. A pending task is ready only when every `depends_on` task is `done`.

## Status changes

```text
pending -> in_progress -> done
   │            └------> blocked -> in_progress
   └-------------------> cancelled
```

- Only one task should normally be `in_progress`.
- `done` requires non-empty evidence and successful verification.
- `blocked` requires a concrete `blocked_reason`.
- Do not use `blocked` for ordinary implementation difficulty.
- Never recycle task IDs. Add a superseding task instead.

## Low-effort suitability

`low_effort` means the task has a settled decision, bounded paths, exact acceptance criteria, offline or bootstrap-only verification, and no live external action. It does not mean tests or review may be skipped.

`high_effort` means cross-boundary reasoning or security-sensitive implementation is expected. `human_decision` means code must not choose the business/legal/provider policy.

## Scope

`allowed_paths` is a guardrail, not permission to edit every matching file. If completion needs another path, stop and either split/update the task with review or obtain a direct user instruction. Preserve unrelated changes within allowed paths.

`task:verify` checks every tracked modification, staged change, deletion, and non-ignored untracked file against those paths. On the initial `FND-001` task this includes the whole intended bootstrap; later tasks are intentionally narrower.

## External effects

- `forbidden`: implementation and verification remain local/offline.
- `plan_only`: exact dry-run plans may be generated, but nothing is sent.
- `requires_explicit_approval`: the task may define live behavior, but an actual live operation still needs separate approval for the exact plan.

See the [task template](../docs/templates/task-template.md) and [development workflow](../docs/development/workflow.md).
