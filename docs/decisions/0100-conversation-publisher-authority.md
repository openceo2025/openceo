# 0100. Publication decisions belong to the owner conversation

- Status: Accepted for local implementation
- Date: 2026-10-29
- Amended by: [0109](0109-schedules-posting-permission-and-the-panel.md) (the owner's standing approval, set per employee on the permission panel, approves posts inside its destinations and daily numbers without the owner's words; `channel: "openceo-owner-delegation"`)

The owner's instruction supersedes ADR 0097's Sites-only review requirement.
OpenCEO stores an immutable full-text review and its exact route, count and
scope. Employees may prepare and display it; only the existing authenticated
owner-device cookie can authorize it. Loopback location and employee tokens
are insufficient for this new route. This does not turn work permission into
publication permission.

Receipts are Ed25519-signed with a server-process-only key; the public key is
injected into the Publisher subprocess, not supplied by an employee. Reviews
and decision events persist, but unstarted authority expires on server restart
as well as after one hour. No private signing key is stored where agents can
read it. A restarted server can show the review again for a fresh decision.
Durable sending and unknown operations retain the original operation ID and
are observed only, never sent again. A general same-user OS administrator or
changes to the running trusted code are outside this boundary.

Sites is optional. No normal conversation action updates or syncs it. Existing
Sites approvals are revalidated at their authenticated ledger; file presence
alone is insufficient. R10 reservation, capability checks and posting protocol
are unchanged. Local fake evidence does not activate this in the running office
or approve any real article.

Alternatives rejected: employee-writable approval flags, a durable private key
readable by employees, and treating localhost HTTP as proof of an owner event.
Migration does not import historical approvals or alter current handoffs.

Free-text decisions require the browser's actually opened review ID, fingerprint
and display message. An unseen review is never inferred from the count of pending
reviews. Pre-send `not_started` outcomes can be reviewed again; sent/unknown
operations cannot acquire a new send ID.

The final R10 boundary must advertise and enforce `openceo-ed25519-v1`, with an
independently pinned issuer-key digest. Publisher forwards the signed receipt
through the existing API and refuses before POST when this capability is absent.
The current real R10 receiver does not implement it; only the local fake does.
No issuer trust key is installed or rotated by an employee. Live activation thus
requires separate R10 receiver work and owner-controlled issuer enrollment.

## Amendment (2026-10-29, owner: "Bで進めて")

The owner asked that an OK in the conversation be treated as an OK on Sites,
and that posting still be confirmed with them. The card's button now reads
「この本文・投稿先でOK」 and only records the signed OK, with
`channel: "openceo-conversation"` in the receipt. The employee is then told not
to post yet, to ask the owner once more with choices, and to reserve R10 and
call `publisher_publish` only after "投稿して"; an OK older than an hour needs
the card again. Publisher (its ADR 0046 amendment) verifies the receipt itself
and sends `scheme: none` to an R10 that accepts only `none`, as for a Sites OK,
so the real R10 no longer stops a verified conversation OK before sending.

Only device identities paired before this server session are admitted. Pairing
a new token through a local HTTP request cannot grant publication authority in
that session. Newly paired devices require an owner-controlled server restart.

## Activation for the owner's single existing note (2026-10-29)

The current instruction for `handoff-nicchi-manhole-round` requires signature
verification at R10 and forbids the `none` downgrade. That narrower instruction
supersedes the transport amendment for this work. The review tool returns the
actual running server's public issuer key, exact-byte SHA-256 and company ID
alongside the immutable review. This is identification, not authorization or
automatic trust enrollment. The authenticated owner decision remains required.
Employees cannot submit an issuer key to this tool, receive a private key, or
mint a receipt by reading these public values. R10 startup must use the
independently approved exact key digest and review fingerprint; an approval file
or public-key file is insufficient by itself.

## Amendment (2026-10-29 10:01, owner: "確認の手間をとにかく消したい")

This supersedes the card, the second question and the pinned activation above.
The owner's own words asking for a post in the conversation are its approval,
within what they name (article, destination, count), as for any other work the
owner asks for (ADR 0098).

- `publisher_publish` signs the owner's words with the exact review snapshot
  (`channel: "openceo-conversation-request"`, `decision_text`,
  `decision_message_id` = the owner's turn). Without `owner_request` the words
  are the current conversation's, or those of the owner turn the current work
  was granted from (`granted.turnId`, recorded by `assign_work`). With it, an
  earlier owner turn to the same employee within 24 hours, which
  `publisher_review_request` lists as `owner_requests`.
- Only turns OpenCEO started for the owner's own words count
  (`ownersOwnTurn`): never a colleague, OpenCEO, a schedule, a retrospective, an
  employee-written work request, the retired card's message, or another
  employee's conversation. Nobody else's words become the owner's.
- The card stays as a record of what was posted and on whose words; it has no
  button. The talk route no longer intercepts "この本文で公開して": those words go
  to the employee, and are themselves an approval.
- Publisher (its ADR 0047) is the one gate and sends `scheme: none` to R10 on
  this PC; R10 is started without the pin. The per-process key needs no
  enrollment because a receipt is made and checked within one call.
- One send per request and destination, no automatic resend of failed or
  unknown operations, and results in the same conversation are unchanged.

## Amendment (2026-11-06, posting again after a stop before the publish click)

Written by Aoi on 2026-10-30 after the Mind Atlas posts of that evening failed
on note and X with nothing posted, and committed on the owner's request of
2026-11-06 to finish all uncommitted work.

- An employee may call `publisher_publish` again after a failure, and only
  within what the owner's words asked for (article, destination, count).
  OpenCEO signs the same owner words again for each call, as above.
- Publisher alone decides whether anything is sent (its `MAX_ATTEMPTS = 3`):
  it sends again only when R10 reported the failure as `retryable`, meaning it
  stopped before the publish click, at most three sends in all, and otherwise
  answers `already_recorded` without sending.
- An unknown outcome, or a stop after the publish click, is never sent again.
  Nothing is resent automatically; "one send per request and destination"
  above now reads "one post per request and destination".
