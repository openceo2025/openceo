# ADR 0142: a command asked for in a conversation waits for the owner in OpenCEO, and a request waits a day

Status: Accepted. 2026-11-21.

## Authority

The owner, to Kai (secretary), 2026-11-21: 「マインドアトラスは表示しないようにした。
だからその中で承認が出ても押すことはできない。openceoを作り替えてくれ。
ここで承認できるようにしないといけない」

## What happened

On 2026-11-21 Hikari, Riku and Shiori could not run `nvidia-smi`, check for
left-over workers or start a Shorts generation. Each attempt came back as
`Denied by the user in Mind Atlas.`, and everybody, the owner included,
took it that the request had been shown in Mind Atlas and not pressed.

It had not been shown anywhere. Every one of those attempts was made in a
**conversation** (a reply to a colleague or to the owner; no project on the
turn). Since ADR 0058 / ADR 0074 a conversation reads anything without asking
and OpenCEO itself answered every other request `deny` at once. The words
`Denied by the user in Mind Atlas.` are only the Mind Atlas bridge's fixed
text for any `deny` (`scripts/agent-runtime/claude-adapter.mjs`), whoever
sent it. Work runs (ADR 0064) already held their requests for the owner in
OpenCEO's own window, but refused them after 30 minutes.

## Decision

1. **A Claude conversation's request waits for the owner.** A request that
   is not a read (ADR 0058, ADR 0068) is held exactly like work's
   (`holdApproval`): shown on the employee in OpenCEO, with 許可する／断る,
   and answered only through the owner's `POST /api/company/approvals`
   (`decide`), checked against the fingerprint of what was shown (INV-007).
   OpenCEO no longer answers it `deny` on its own. A request nobody answered
   goes with its run when the run ends.
2. **A request waits a day** (`APPROVAL_MINUTES` = 24 × 60, was 30). It is
   still time-limited and single-use (INV-007); only after a day is it
   refused, so the run is not held forever.
3. **The room's mark says who, what and where in one line**:
   `承認待ち {n}：{name}「{command}」（{folder}）`. Pressing it opens the
   request with its allow and deny, on the PC and on the phone alike.
4. **Nothing is widened for employees.** No employee tool answers a request;
   a request in a conversation is never covered by the owner's request
   (ADR 0098 applies to work only); a Codex conversation stays read-only and
   never asks (`approvalPolicy: never`). The brief tells employees that such
   a command waits for the owner, and to change course or `assign_work` when
   it is refused.

## Consequences

- The owner can answer every request from OpenCEO with Mind Atlas hidden.
- A colleague waiting on a conversation that is held waits with it. That is
  the owner's call to make, not something refused for them.
- Takes effect when OpenCEO is restarted.
- Tests: `service.test.ts` — a command in a conversation waits for the owner
  and only the owner answers it; a Codex conversation is never held; a
  request is not refused after half an hour, and is after a day.
  `company.test.ts` — the one-line mark.
