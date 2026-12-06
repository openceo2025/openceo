# ADR 0147: the owner's switch for OpenCEO to press 許可する on every request

Status: Accepted. 2026-11-28.

## Authority

The owner, to Kai (secretary), 2026-11-28: 「このopenceoでさ。AIエージェントが
許可をもとめてくるんだが、そのときに社長に代行してその許可ボタンを押す機能を
つくってほしい。ON/OFFで切り替えられるようにしてくれ。ONにしたら出てくる許可を
全て押すようにしてほしい」

## Decision

1. **One switch, the owner's.** `CompanySettings.autoApproveSince` (the time
   it was turned on; absent while off) is kept in `settings.json`, so it
   survives a restart. It starts off. Only `POST /api/company/approvals/auto`
   (`setAutoApprove`, answered by `respond` with `admits: "owner"`) changes
   it; no employee tool does, and the child's room has none.
2. **On, every request is allowed.** In `holdApproval`, a request that would
   wait for the owner (ADR 0064, ADR 0142) is allowed at once instead.
   Turning it on also allows every request already waiting (`settleApproval`
   with `allowed`). Reads, checks and the owner's request (ADR 0058, 0069, 0098) keep their own reason; only what would have waited is `owner_auto`.
3. **It is recorded and shown.** Each such decision is kept on its turn as an
   `ApprovalRecord` with `auto: true` and `because: "owner_auto"` (who: the
   turn's employee; what: the summary and fingerprint; when: `at`). Turning
   it on or off is written in the company log. While on, the room shows a red
   mark 「許可を自動で押しています（ON）」 that opens the menu, and the menu row
   「許可を全部自動で押す：ON／OFF」 (next to 権限と予定) toggles it.
4. **Off, as before.** Requests wait for the owner's 許可する／断る.

## What it does not change

- It presses only the requests shown in OpenCEO's window. A Codex
  conversation still runs read-only and never asks (ADR 0064); an employee's
  access level (careful / standard / trusted) is unchanged.
- Publisher's publishing (`publisher_publish`), outside posting being off for
  an employee, and the rule that the owner's words are a publication's
  approval are separate checks and are not affected. A command an employee
  runs is allowed, but what it is allowed to publish or send is still bounded
  by those rules and by the brief.

## Consequences

- While on, any command or file change an employee asks for runs without the
  owner seeing it first (deletes, network, other folders included). That is
  the owner's choice; the log, the turn records and the red mark make it
  visible.
- Known limit: like every owner route, a request to the switch from a
  process on the PC itself is taken as the owner (no browser check beyond
  Origin). With the switch off, an employee's command that would make such a
  request is itself held for the owner; a `trusted` Codex worker, which never
  asks, could reach it. Not new to this route (`decide` is the same).
- Takes effect when OpenCEO is restarted.
- Tests: `service.test.ts` — the switch allows what waits and what comes,
  records `owner_auto`, an employee tool cannot turn it on, off waits again;
  `company.test.ts` — the red mark and the menu row.
