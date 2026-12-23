import { createHash, randomUUID } from "node:crypto";
import type { Observation } from "./conversations.ts";
import { sensitive } from "./outside.ts";

export const duetUrl = "https://claude.ai/duet";
export const usageUrl = "https://claude.ai/settings/usage";
export interface Binding {
  employeeId: string;
  room: string;
  agency: "claude-duet";
  destination: string;
  url: typeof duetUrl;
  account: string;
}
export interface Draft {
  subject: string;
  text: string;
  to: never[];
  cc: never[];
  bcc: never[];
  attachments: never[];
}
export interface Evidence extends Draft {
  draftId: string;
  messageId: string;
  state: "draft";
  origin: "local" | "native-duet";
}
export interface Receipt {
  visual?: "reserved" | "created";
  gmailApi?: true;
  // A known provider POST receipt is separate from confirming the actual original.
  gmailPost?: "prepared" | "known" | "no-response";
  gmailPostGeneration?: number;
  nonce: string;
  hash: string;
  at: string;
  draftId?: string;
  messageId?: string;
}
// Local snapshots and nonblocking handoff only. No Gmail client, mailbox enumeration,
// send or delete. The trusted adapter must independently authenticate both origins.
export interface DuetDraftPort {
  authorized(binding: Readonly<Binding>): boolean;
  mayExport(text: string): boolean;
  usage(): {
    source: typeof usageUrl;
    account: string;
    at: string;
    dedicated: Observation["dedicated"];
  } | null;
  create(request: Draft, validUntil: number): undefined;
  inspect(
    requestSubject: string,
    replySubject: string,
  ): { account: string; requests: Evidence[]; replies: Evidence[] } | null;
}
export function digest(...values: unknown[]) {
  return createHash("sha256").update(JSON.stringify(values)).digest("hex");
}
export function safeText(s: string) {
  return (
    !sensitive(s) &&
    !/[@\p{Cc}]|https?:\/\/|(?:\d[ -]?){9}|住所|氏名|電話番号/iu.test(
      s.normalize("NFKC").replaceAll("\n", "").replaceAll("\r", ""),
    )
  );
}
export function subjects(id: string, nonce: string) {
  return {
    request: "OpenCEO Duet " + id + " " + nonce,
    reply: "OpenCEO Duet Reply " + id + " " + nonce,
  };
}
export function envelope(id: string, at: string, formatted: string) {
  const nonce = randomUUID(),
    names = subjects(id, nonce);
  const text = [
    "Claude Duet 本人だけが処理。確認時刻 " +
      at +
      " UTC。専用枠は概算。実行前に再確認し、不明・不足なら中止。",
    "返信は新規の宛先・CC・BCC・添付なしの下書き1件だけ。送信・削除・転送禁止。本人の会話にも返信下書きの件名と本文を同じ内容で別々に示してください。件名は次の1行。",
    names.reply,
    formatted,
  ].join("\n");
  const draft: Draft = {
    subject: names.request,
    text,
    to: [],
    cc: [],
    bcc: [],
    attachments: [],
  };
  return { draft, receipt: { nonce, at, hash: digest(text) } as Receipt };
}
const validId = (x: string) =>
  typeof x === "string" && /^[\w-]{1,256}$/u.test(x);
function clean(d: Evidence, subject: string, origin: Evidence["origin"]) {
  return (
    d.state === "draft" &&
    d.origin === origin &&
    d.subject === subject &&
    validId(d.draftId) &&
    validId(d.messageId) &&
    typeof d.text === "string" &&
    [d.to, d.cc, d.bcc, d.attachments].every(
      (a) => Array.isArray(a) && a.length === 0,
    )
  );
}
export function reconcile(
  port: DuetDraftPort,
  account: string,
  id: string,
  r: Receipt,
) {
  const names = subjects(id, r.nonce);
  const found = port.inspect(names.request, names.reply);
  if (
    !found ||
    found.account !== account ||
    !Array.isArray(found.requests) ||
    !Array.isArray(found.replies) ||
    found.requests.length !== 1 ||
    found.replies.length > 1
  )
    return null;
  const req = found.requests[0],
    reply = found.replies[0];
  if (
    !req ||
    !clean(req, names.request, "local") ||
    digest(req.text) !== r.hash ||
    (r.draftId !== undefined &&
      (req.draftId !== r.draftId || req.messageId !== r.messageId))
  )
    return null;
  r.draftId = req.draftId;
  r.messageId = req.messageId;
  if (
    !reply ||
    !clean(reply, names.reply, "native-duet") ||
    req.draftId === reply.draftId ||
    req.messageId === reply.messageId ||
    !safeText(reply.text.split("\n").slice(1).join("\n"))
  )
    return null;
  return reply.text;
}
