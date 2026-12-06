# 0097. Publisher is a shared employee tool

- Status: Accepted
- Date: 2026-10-27

The owner asked to finish the private Sites inbox, employee drafting, review,
and R10 posting workflow. Every adult-company employee gets typed Publisher
tools on the existing authenticated colleague MCP server. The child never does.

The server derives identity/model from the active employee run. Publisher is a
process port with bounded JSON stdin/stdout, not shell text chosen by a model.
Publisher owns claims, checked drafts, sources, exact-hash approvals, and the
existing R10 Publisher handoff. Employees use their own hired model to write.
The company polls while running and prefers its existing secretary when free;
it does not change employee roles, models, permissions, or project assignments.

Publication requires the owner's exact Site approval and the existing r10
one-at-a-time reservation. No direct X/note API is added. A child's direct tool
call is refused server-side as well as being omitted from its MCP inventory.

Alternative: a second AI and RPA engine in Publisher was rejected. This uses the
company's real employees and R10's existing posting/idempotency protocol.

Migration: no company records are rewritten. OPENCEO_PUBLISHER_DIR selects the
explicit Publisher checkout. The combined launcher selects the sibling
Publisher checkout if its typed gateway exists. Normal tests inject a fake port.

## Amendment (2026-11-06, the model a post names)

Started by Codex on 2026-10-27 and finished on the owner's request of
2026-11-06. The actor sent to Publisher carries `model_source`. It is
`reported` when the employee's current run has said which model it runs on
(the bridge's session or usage events), and `model` is then that model. Until
the run says so it is `configured`, with the employee's set model. A model
reported by an earlier run is never used, though the office may still show it.
Publisher's main already accepts the field and treats its absence as
`configured`.
