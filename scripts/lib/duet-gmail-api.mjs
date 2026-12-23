import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { TextDecoder } from "node:util";

const base = "https://gmail.googleapis.com/gmail/v1/users/me/";
const uuid =
  "[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}";
export const draftSubject = new RegExp(
  "^OpenCEO Duet(?: Reply)? " + uuid + " " + uuid + "$",
  "u",
);
const apiId = (x) => typeof x === "string" && /^[a-zA-Z0-9_-]{1,256}$/u.test(x);
function requireIt(ok) {
  if (!ok) throw Error("not-confirmed");
}
export function accountCode(address) {
  requireIt(
    typeof address === "string" &&
      address.length <= 254 &&
      /^[A-Za-z0-9.!#$%&'*+/=?^_\x60{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/u.test(
        address,
      ),
  );
  const [local, domain] = address.split("@");
  // Preserve local part, plus tags and dots. Do not infer account equivalence.
  return (
    "gmailv1_" +
    createHash("sha256")
      .update("OpenCEO Gmail draft v1\0" + local + "@" + domain.toLowerCase())
      .digest("base64url")
  );
}
const isPlain = (o) => o !== null && typeof o === "object" && !Array.isArray(o);
const nonempty = (s) => typeof s === "string" && s.trim() !== "";
function headerMap(part) {
  requireIt(
    Array.isArray(part.headers) &&
      part.headers.length <= 128 &&
      !part.filename &&
      !part.body?.attachmentId,
  );
  const map = new Map();
  for (const h of part.headers) {
    requireIt(
      typeof h?.name === "string" &&
        typeof h.value === "string" &&
        h.value.length <= 4096,
    );
    const n = h.name.toLowerCase();
    if (
      /^(?:(?:resent-)?(?:to|cc|bcc|reply-to)|delivered-to|envelope-to|apparently-to)$/u.test(
        n,
      )
    )
      requireIt(!nonempty(h.value));
    if (n === "content-disposition")
      requireIt(/^inline$/iu.test(h.value.trim()));
    if (
      n === "content-id" ||
      n === "content-location" ||
      n === "references" ||
      n === "in-reply-to"
    )
      requireIt(false);
    if (n === "content-type")
      requireIt(!/(?:file)?name\s*\*?=|message\/rfc822/iu.test(h.value));
    const v = map.get(n) ?? [];
    v.push(h.value);
    map.set(n, v);
  }
  return map;
}
function identity(d, subject) {
  requireIt(
    apiId(d?.id) &&
      apiId(d?.message?.id) &&
      Array.isArray(d.message.labelIds) &&
      d.message.labelIds.length === 1 &&
      d.message.labelIds[0] === "DRAFT",
  );
  const h = headerMap(d.message.payload),
    v = h.get("subject");
  requireIt(v?.length === 1 && v[0] === subject && draftSubject.test(subject));
  return { draftId: d.id, messageId: d.message.id };
}
function decodeData(body) {
  requireIt(
    isPlain(body) &&
      typeof body.data === "string" &&
      body.data.length <= 120000 &&
      /^[A-Za-z0-9_-]*={0,2}$/u.test(body.data),
  );
  const bytes = Buffer.from(body.data, "base64url");
  requireIt(
    bytes.toString("base64url") === body.data.replace(/=+$/u, "") &&
      bytes.length === body.size &&
      bytes.length <= 90000,
  );
  const s = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
    bytes,
  );
  requireIt(!/\r(?!\n)|\0/u.test(s));
  return s.replaceAll("\r\n", "\n");
}
function plainHtml(value) {
  // Only a narrow Gmail compose layout; never render HTML or fetch its resources.
  // Reject unsupported markup instead of recovering a possibly different reply.
  let s = value;
  if (s.startsWith('<div dir="ltr">') && s.endsWith("</div>"))
    s = s.slice(15, -6);
  if (s.startsWith("<div>") && s.endsWith("</div>")) s = s.slice(5, -6);
  s = s.replaceAll("</div><div>", "\n").replace(/<br\s*\/?>/giu, "\n");
  requireIt(!/[<>]/u.test(s) && !/&(?!amp;|lt;|gt;|quot;|#39;|nbsp;)/u.test(s));
  const ent = {
    "&amp;": "&",
    "&lt;": "<",
    "&gt;": ">",
    "&quot;": '"',
    "&#39;": "'",
    "&nbsp;": "\u00a0",
  };
  return s.replace(/&(?:amp|lt|gt|quot|#39|nbsp);/gu, (m) => ent[m]);
}
function structure(part, root = true) {
  const headers = headerMap(part);
  const types = headers.get("content-type") ?? [];
  requireIt(
    types.length <= 1 &&
      types.every(
        (v) => v.split(";")[0].trim().toLowerCase() === part.mimeType,
      ) &&
      types.every((v) => (v.match(/\bcharset\s*=/giu) ?? []).length <= 1) &&
      types.every(
        (v) =>
          !/\bcharset\s*=/iu.test(v) ||
          /\bcharset\s*=\s*"?(?:utf-8|us-ascii)"?(?:\s*;|\s*$)/iu.test(v),
      ),
  );
  if (part.mimeType === "multipart/alternative") {
    requireIt(
      root &&
        Array.isArray(part.parts) &&
        part.parts.length === 2 &&
        !part.body?.data &&
        part.parts[0].mimeType === "text/plain" &&
        part.parts[1].mimeType === "text/html",
    );
    for (const child of part.parts) structure(child, false);
    return;
  }
  requireIt(
    (part.mimeType === "text/plain" || part.mimeType === "text/html") &&
      (!part.parts || part.parts.length === 0),
  );
}
function textOf(part) {
  if (part.mimeType === "multipart/alternative") {
    const plain = textOf(part.parts[0]);
    requireIt(plain === textOf(part.parts[1]));
    return plain;
  }
  const text = decodeData(part.body);
  return part.mimeType === "text/html" ? plainHtml(text) : text;
}
export function toSurface(d, subject) {
  const ids = identity(d, subject);
  structure(d.message.payload);
  return {
    ids,
    screen: {
      subject,
      text: textOf(d.message.payload),
      to: [],
      cc: [],
      bcc: [],
      attachments: [],
      state: "draft",
      count: 1,
    },
  };
}
function wireDraft(d) {
  requireIt(
    draftSubject.test(d?.subject) &&
      !d.subject.startsWith("OpenCEO Duet Reply ") &&
      typeof d.text === "string" &&
      d.text.length > 0 &&
      d.text.length <= 30000 &&
      [d.to, d.cc, d.bcc, d.attachments].every(
        (a) => Array.isArray(a) && a.length === 0,
      ),
  );
  const raw =
    "Subject: " +
    d.subject +
    "\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n" +
    Buffer.from(d.text, "utf8")
      .toString("base64")
      .match(/.{1,76}/gu)
      .join("\r\n");
  return { message: { raw: Buffer.from(raw, "ascii").toString("base64url") } };
}
async function json(r) {
  requireIt(
    r?.ok &&
      /application\/json/iu.test(r.headers.get("content-type") ?? "") &&
      r.body,
  );
  const reader = r.body.getReader(),
    chunks = [];
  let n = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      n += value.length;
      if (n > 400000) {
        await reader.cancel();
        throw Error("too-large");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)),
  );
}
// Only fetch rejecting without a response qualifies. A partial/malformed HTTP
// response or a failure to persist a known pair never becomes this exception.
export class GmailPostWithoutResponse extends Error {}
export function gmailDrafts(
  token,
  fetcher = globalThis.fetch,
  clock = Date.now,
) {
  requireIt(
    typeof token === "string" &&
      /^[\x21-\x7e]{8,4096}$/u.test(token) &&
      !/\s/u.test(token),
  );
  let verified = false;
  async function request(path, params, method, body, until = Infinity) {
    const ms = Math.min(5000, until - clock());
    requireIt(ms > 0);
    const u = new URL(base + path);
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    const headers = {
      Authorization: "Bearer " + token,
      Accept: "application/json",
    };
    if (body) headers["Content-Type"] = "application/json";
    // No caller-supplied URL, custom origin, cookie, token refresh, redirect, retry or logging.
    const options = {
      method,
      headers,
      redirect: "error",
      credentials: "omit",
      cache: "no-store",
      signal: globalThis.AbortSignal.timeout(Math.ceil(ms)),
      ...(body ? { body: JSON.stringify(body) } : {}),
    };
    let r;
    try {
      r = await fetcher(u.href, options);
    } catch {
      if (method === "POST") throw new GmailPostWithoutResponse("no-response");
      throw Error("unavailable");
    }
    requireIt(!r.redirected);
    return json(r);
  }
  return {
    async profile(expected) {
      verified = false;
      requireIt(/^gmailv1_[A-Za-z0-9_-]{43}$/u.test(expected));
      const p = await request("profile", { fields: "emailAddress" }, "GET");
      verified = accountCode(p.emailAddress) === expected;
      return verified;
    },
    async create(d, until) {
      requireIt(verified && Number.isSafeInteger(until));
      const saved = await request(
        "drafts",
        { fields: "id,message(id)" },
        "POST",
        wireDraft(d),
        until,
      );
      requireIt(apiId(saved.id) && apiId(saved.message?.id));
      return { draftId: saved.id, messageId: saved.message.id };
    },
    async one(
      subject,
      allowed = async () => true,
      matchCandidate = async () => true,
    ) {
      requireIt(verified && draftSubject.test(subject) && (await allowed()));
      const found = await request(
        "drafts",
        {
          q: 'in:drafts -in:sent subject:"' + subject + '"',
          maxResults: "2",
          fields: "drafts(id,message(id)),nextPageToken,resultSizeEstimate",
        },
        "GET",
      );
      requireIt(
        isPlain(found) &&
          !found.nextPageToken &&
          (!Object.hasOwn(found, "drafts") || Array.isArray(found.drafts)),
      );
      const all = found.drafts ?? [];
      if (!all.length) {
        requireIt(!found.resultSizeEstimate);
        return null;
      }
      requireIt(
        all.length === 1 &&
          (!found.resultSizeEstimate || found.resultSizeEstimate === 1) &&
          apiId(all[0]?.id) &&
          apiId(all[0]?.message?.id),
      );
      const hit = all[0],
        path = "drafts/" + hit.id;
      // Reject a replacement at list level, before reading its metadata or body.
      requireIt(
        await matchCandidate({ draftId: hit.id, messageId: hit.message.id }),
      );
      const meta = await request(
        path,
        {
          format: "metadata",
          fields: "id,message(id,labelIds,payload(headers(name,value)))",
        },
        "GET",
      );
      const first = identity(meta, subject);
      requireIt(first.draftId === hit.id && first.messageId === hit.message.id);
      // Fetch a body only after verifying a unique subject/nonce and DRAFT-only
      // metadata; repeat all checks on the same draft + message revision.
      requireIt(await allowed());
      // Inspect only the MIME structure first, never fetching data for a known
      // attachment. Google assigns a new message ID to an edited draft.
      const partFields =
        "mimeType,filename,headers(name,value),body(attachmentId)";
      const skeleton = await request(
        path,
        {
          format: "full",
          fields:
            "id,message(id,labelIds,payload(" +
            partFields +
            ",parts(" +
            partFields +
            ",parts(mimeType))))",
        },
        "GET",
      );
      const same = identity(skeleton, subject);
      requireIt(
        same.draftId === first.draftId && same.messageId === first.messageId,
      );
      structure(skeleton.message.payload);
      requireIt(await allowed());
      const full = toSurface(
        await request(
          path,
          { format: "full", fields: "id,message(id,labelIds,payload)" },
          "GET",
        ),
        subject,
      );
      requireIt(
        full.ids.draftId === first.draftId &&
          full.ids.messageId === first.messageId,
      );
      return full;
    },
  };
}
