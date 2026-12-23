import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import {
  usageUrl,
  duetUrl,
} from "../../packages/integrations/company/src/duet-drafts.ts";
import { duetCommand } from "../../packages/integrations/company/src/duet-window.ts";
import { accountCode } from "./duet-gmail-api.mjs";
import { handoff } from "./duet-gmail.mjs";
import { pngBytes, runEvidence } from "./duet-r10.mjs";
const uuid =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
const date = (s) =>
  typeof s === "string" &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/u.test(s) &&
  Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString() === s;
const keys = (x, list) =>
  x &&
  typeof x === "object" &&
  Object.keys(x).sort().join(" ") === list.split(" ").sort().join(" ");
const validMoney = (s) =>
  typeof s === "string" && /^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/u.test(s);
function cents(s) {
  if (!validMoney(s)) throw Error();
  const [w, p = ""] = s.split(".");
  return Number(w) * 100 + Number(p.padEnd(2, "0"));
}
function packet(input, account, id, now) {
  if (
    !keys(
      input,
      "png capturedAt checkedAt source identity principal used limit resetsAt expiresAt expanded day independent",
    ) ||
    input.identity !== true ||
    input.independent !== true ||
    input.expanded !== true ||
    ![usageUrl, "https://claude.ai/new#settings/usage"].includes(
      input.source,
    ) ||
    !date(input.capturedAt) ||
    !date(input.checkedAt) ||
    Date.parse(input.checkedAt) > now ||
    Date.parse(input.capturedAt) > Date.parse(input.checkedAt) ||
    now - Date.parse(input.capturedAt) >= 60000 ||
    !date(input.resetsAt) ||
    !date(input.expiresAt)
  )
    throw Error();
  if (
    account.startsWith("gmailv1_")
      ? accountCode(input.principal) !== account
      : input.principal !== ""
  )
    throw Error();
  const bytes = pngBytes(input.png);
  if (!bytes) throw Error();
  let day = input.day;
  if (keys(day, "remaining resetsAt") && date(day.resetsAt))
    day = { remaining: cents(day.remaining), resetsAt: day.resetsAt };
  else if (!["unknown", "not-shown", "confirmed-not-applicable"].includes(day))
    throw Error();
  return {
    png: bytes.toString("base64"),
    check: {
      id,
      account,
      source: input.source,
      duet: duetUrl,
      accountMatched: true,
      nativeCodingOnly: true,
      capturedAt: input.capturedAt,
      checkedAt: input.checkedAt,
      used: cents(input.used),
      limit: cents(input.limit),
      imageSha256: createHash("sha256").update(bytes).digest("hex"),
      resetsAt: input.resetsAt,
      expiresAt: input.expiresAt,
      expanded: true,
      day,
    },
  };
}
export async function guided(
  { account, id },
  { open, form, ocr, clock = Date.now, authorizedToken = null, makeMail },
) {
  if (
    !uuid.test(id) ||
    typeof account !== "string" ||
    !/^[a-zA-Z0-9_-]{1,64}$/u.test(account)
  )
    return "incomplete";
  try {
    const session = await open(),
      peek = () => session(duetCommand([account, "peek"], ""));
    const before = await peek();
    if (!before?.ok || before.state !== "pending" || before.id !== id)
      return "changed";
    const input = await form({
      gmail: account.startsWith("gmailv1_"),
      authorized: authorizedToken !== null,
    });
    if (input === null) return "cancelled";
    let evidence;
    try {
      evidence = packet(input, account, id, clock());
    } catch {
      return "incomplete";
    }
    const again = await peek();
    if (!again?.ok || again.state !== "pending" || again.id !== id)
      return "changed";
    const deps = { open: async () => session, clock, ocr };
    const out =
      authorizedToken === null
        ? await runEvidence({ mode: "check", account, id }, evidence, deps)
        : await handoff(
            { mode: "start", account, id },
            { accessToken: authorizedToken, evidence },
            { ...deps, ...(makeMail ? { makeMail } : {}) },
          );
    if (
      [
        "held-no-gmail",
        "held-daily",
        "refused",
        "waiting-native-confirmation",
      ].includes(out.state)
    )
      return out.state;
    if (["ocr-unreadable", "evidence-mismatch"].includes(out.state))
      return "mismatch";
    if (out.state === "ocr-unavailable") return "unavailable";
    if (
      [
        "check-id",
        "check-id-no-reissue",
        "check-connection",
        "wrong-id",
        "reconcile-only",
      ].includes(out.state)
    )
      return "changed";
    return "incomplete";
  } catch {
    return "unavailable";
  }
}
export function utf8(reader, limit) {
  return (async () => {
    let size = 0;
    const chunks = [];
    for await (const c of reader) {
      const b = Buffer.from(c);
      size += b.length;
      if (size > limit) throw Error();
      chunks.push(b);
    }
    return new globalThis.TextDecoder("utf8", { fatal: true }).decode(
      Buffer.concat(chunks),
    );
  })();
}
