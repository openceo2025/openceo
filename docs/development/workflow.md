# Development workflow

## One-task loop

1. Inspect `git status --short --branch` and preserve unrelated changes.
2. Run `npm.cmd run task:next`, or select the exact task requested by the user.
3. Read the task's `docs_to_read`, invariants, contracts, and affected tests.
4. Change task status to `in_progress`. Keep only one task active unless the user explicitly coordinates parallel work.
5. Write or update a failing test for the desired behavior/safety condition.
6. Implement the smallest complete change inside `allowed_paths`.
7. Run the task's exact verification commands and root `gate`.
8. Re-read the diff for scope, secrets, generated files, false implementation claims, and accidental formatting changes.
9. Mark `done` only after every acceptance criterion is evidenced. Otherwise leave `in_progress` or use `blocked` with a concrete reason.
10. Report files changed, commands and results, unrun checks, external side effects, and next ready task.

## When to create an ADR

Create or supersede an ADR before changing:

- system plane or package ownership;
- dependency direction;
- schema compatibility or event ordering;
- workflow determinism/retry policy;
- authorization or approval semantics;
- money/ledger behavior;
- secret/credential boundary;
- project repository ownership;
- deployment or provider choice;
- a technology choice that is hard to reverse.

A small implementation detail with no durable tradeoff does not need an ADR.

## Verification levels

| Change              | Minimum verification                                                          |
| ------------------- | ----------------------------------------------------------------------------- |
| Docs/task metadata  | `npm.cmd run gate`                                                            |
| Pure domain logic   | unit/property tests, typecheck, root gate                                     |
| Contract/schema     | valid/invalid fixtures, compatibility tests, typecheck, root gate             |
| Database            | migration up/down policy, repository integration test, root gate              |
| Workflow            | replay test, Activity retry/idempotency test, root gate                       |
| UI/projection       | reducer test, component test, visual/browser check, root gate                 |
| External adapter    | offline conformance tests, official-doc evidence, explicit live-test approval |
| Money/approval/auth | negative-path and replay/tamper tests plus independent review                 |

## Blocked work

Use `blocked` only for a concrete missing condition such as an undecided business rule, unavailable official API capability, missing user-granted authority, or external outage. Record what was tried, what evidence is missing, and the smallest user decision or external change that unlocks work.

Do not substitute a plausible value, weaken a test, or silently expand scope to avoid the blocker.

## Completion report template

```text
Outcome:
Changed:
Verified:
Not run / warnings:
External side effects: none | exact approved operation
Git state:
Next ready task:
```

## 公開の履歴と、それまでの履歴（ADR 0151）

公開リポジトリの `main` は、2026-12-06 に新しい履歴の最初のコミットから始まりました。それまでの履歴は、非公開の保管用リポジトリ（`openceo-archive`）と、手元の `archive/private-history` ブランチにあります。開発には使いません。

それまでの履歴の上で作っていたブランチを取り込むときは、公開の履歴へ載せ替えます。公開の最初のコミットの中身は、`archive/private-history` の先頭の中身と同じです。

```powershell
git rebase --onto main archive/private-history <branch>
```

載せ替えたあと、`corepack pnpm run gate` を通してから取り込みます。載せ替える前のブランチを push してはいけません。それまでの履歴ごと公開されます。
