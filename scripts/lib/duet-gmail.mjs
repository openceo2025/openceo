import {
  duetCommand,
  gmailApiAccount,
} from "../../packages/integrations/company/src/duet-window.ts";
import { duetUrl } from "../../packages/integrations/company/src/duet-drafts.ts";
import { runEvidence } from "./duet-r10.mjs";
import {
  draftSubject,
  gmailDrafts,
  GmailPostWithoutResponse,
} from "./duet-gmail-api.mjs";

const fail = (state) => ({ ok: false, state });
const shape = (o, s) =>
  o &&
  typeof o === "object" &&
  !Array.isArray(o) &&
  Object.keys(o).sort().join(" ") === s.split(" ").sort().join(" ");
const uuid =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
function confirmed(p, h, account, id, now) {
  if (
    !shape(p, "account id url at subject text") ||
    p.account !== account ||
    p.id !== id ||
    p.url !== duetUrl ||
    p.subject !== h.reply ||
    typeof p.text !== "string" ||
    p.text.length > 30000 ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/u.test(p.at)
  )
    return false;
  const at = Date.parse(p.at);
  if (
    !Number.isFinite(at) ||
    new Date(at).toISOString() !==
      (p.at.includes(".") ? p.at : p.at.replace("Z", ".000Z")) ||
    at > now ||
    now - at >= 60000
  )
    return false;
  const first = p.text.split("\n")[0];
  return (
    ["回答", "拒否"].some(
      (state) => first === "OpenCEO claude-duet " + id + " " + state,
    ) && p.text.length > first.length + 1
  );
}
function bound(h, id) {
  if (
    !h?.ok ||
    h.id !== id ||
    !h.gmailApi ||
    !["waiting", "unknown"].includes(h.state) ||
    !draftSubject.test(h.request) ||
    !draftSubject.test(h.reply)
  )
    return false;
  const nonce = h.request.split(" ").at(-1);
  return (
    uuid.test(nonce) &&
    h.request === "OpenCEO Duet " + id + " " + nonce &&
    h.reply === "OpenCEO Duet Reply " + id + " " + nonce
  );
}
/** No timers or loops. A lost take or POST is irrevocably a reconcile-only job. */
export async function handoff(
  { mode, account, id },
  entry,
  { open, ocr, makeMail = gmailDrafts, clock = Date.now },
) {
  if (
    !["start", "reconcile"].includes(mode) ||
    !gmailApiAccount(account) ||
    !uuid.test(id) ||
    !shape(
      entry,
      mode === "start" ? "accessToken evidence" : "accessToken conversation",
    )
  )
    return fail("not-authorized");
  let phase = "check-private-window";
  try {
    const relay = await open();
    const call = (action, value) =>
      relay(
        duetCommand(
          [
            account,
            action === "peek" ? "apiPeek" : action,
            ...(action === "peek" ? [] : [id]),
          ],
          value ? JSON.stringify(value) : "",
        ),
      );
    const initial = await call("peek");
    if (!initial?.ok) return fail("not-authorized");
    if (initial.state === "empty") return { ok: true, state: "empty" };
    if (initial.id !== id) return fail("wrong-id");
    if (mode === "start" && initial.state !== "pending")
      return fail("reconcile-only");
    if (mode === "reconcile" && !bound(initial, id))
      return fail("no-api-reservation");
    const searchable = (x) =>
      ["known", "no-response", "legacy-confirmed"].includes(x?.post);
    if (mode === "reconcile" && !searchable(initial))
      return fail("post-receipt-unconfirmed-no-reissue");
    if (
      mode === "reconcile" &&
      entry.conversation !== null &&
      !confirmed(entry.conversation, initial, account, id, clock())
    )
      return fail("native-confirmation-invalid");
    if (
      mode === "reconcile" &&
      initial.state === "waiting" &&
      entry.conversation === null
    )
      return { ok: true, state: "waiting-native-confirmation", id };
    phase = "check-gmail-account";
    const mail = makeMail(entry.accessToken);
    if (!(await mail.profile(account))) return fail("wrong-gmail-account");

    if (mode === "start") {
      phase = "check-usage";
      // The CO-217 bound path imports the real Windows OCR by default. It checks
      // the operator's fresh proof, same ID, window, source and explicit daily limits.
      const packet = await runEvidence(
        { mode: "prepare", account, id },
        entry.evidence,
        {
          clock,
          ocr,
          open: async () => (p) =>
            relay(
              p.action === "take" || p.action === "peek"
                ? { ...p, action: p.action === "take" ? "apiTake" : "apiPeek" }
                : p,
            ),
        },
      );
      if (packet.state !== "reserved")
        return packet.ok && packet.state === "refused"
          ? { ok: true, state: "refused", id }
          : fail(packet.state);
      phase = "reconcile-only";
      // The packet stays in memory. Never reissue it, including if the check
      // below or the single external write times out before returning an ID.
      if (!(await mail.profile(account))) return fail("reconcile-only");
      const reserved = await call("peek");
      if (
        !bound(reserved, id) ||
        reserved.state !== "unknown" ||
        reserved.post !== "prepared" ||
        packet.draft.subject !== reserved.request ||
        clock() >= packet.validUntil
      )
        return fail("reconcile-only");
      let ids;
      try {
        ids = await mail.create(packet.draft, packet.validUntil);
      } catch (e) {
        if (e instanceof GmailPostWithoutResponse)
          await call("apiPostUnknown", { noResponse: true });
        return fail("reconcile-only");
      }
      // First operation after the provider returns both real IDs: persist the pair.
      // It is deliberately not proof of contents, remaining credit, or completion.
      phase = "post-receipt-unconfirmed-no-reissue";
      const pin = await call("apiPostReceipt", ids);
      if (!pin?.ok || pin.id !== id || pin.state !== "pinned")
        return fail(phase);
    }
    phase = "reconcile-only";
    const state = await call("peek");
    if (!bound(state, id)) return fail("reconcile-only");
    if (!searchable(state)) return fail("post-receipt-unconfirmed-no-reissue");
    const authorized = async () => {
      const current = await call("peek");
      return (
        bound(current, id) &&
        current.request === state.request &&
        current.reply === state.reply
      );
    };
    const match = async (ids) => {
      const x = await call("apiMatchOriginal", ids);
      return x?.ok && x.id === id && x.state === "match";
    };
    const original = await mail.one(state.request, authorized, match);
    if (!original) return fail("original-not-confirmed-no-reissue");
    // Server checks the exact stored content hash, scope, IDs and registration.
    const created = await call("apiCreated", {
      originalIds: original.ids,
      screens: { request: original.screen },
    });
    if (!created?.ok || created.id !== id || created.state !== "waiting")
      return fail("original-mismatch-no-reissue");
    if (mode === "start" || entry.conversation === null)
      return { ok: true, state: "waiting-native-confirmation", id };
    const waiting = await call("peek");
    if (
      !bound(waiting, id) ||
      waiting.state !== "waiting" ||
      waiting.request !== state.request ||
      waiting.reply !== state.reply ||
      !confirmed(entry.conversation, waiting, account, id, clock())
    )
      return fail("native-confirmation-invalid");
    const reply = await mail.one(state.reply, authorized);
    if (!reply) return { ok: true, state: "waiting-reply-draft", id };
    if (
      reply.ids.draftId === original.ids.draftId ||
      reply.ids.messageId === original.ids.messageId ||
      reply.screen.text !== entry.conversation.text
    )
      return fail("native-reply-mismatch");
    // Re-read the original after the reply to catch edits or changes of state.
    const again = await mail.one(state.request, authorized, match);
    if (
      !again ||
      again.ids.draftId !== original.ids.draftId ||
      again.ids.messageId !== original.ids.messageId ||
      again.screen.text !== original.screen.text ||
      !confirmed(entry.conversation, state, account, id, clock())
    )
      return fail("reconcile-only");
    phase = "check-same-id";
    const r = await call("apiReply", {
      originalIds: again.ids,
      replyIds: reply.ids,
      screens: {
        request: again.screen,
        reply: reply.screen,
        conversation: {
          url: duetUrl,
          subject: state.reply,
          text: entry.conversation.text,
        },
      },
    });
    if (!r?.ok || r.id !== id || !["answered", "refused"].includes(r.state))
      return fail("check-same-id");
    return { ok: true, state: r.state, id };
  } catch {
    return fail(phase);
  }
}
