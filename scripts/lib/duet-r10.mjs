import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  duetCommand,
  displayUsage,
} from "../../packages/integrations/company/src/duet-window.ts";
import {
  duetUrl,
  usageUrl,
  subjects,
} from "../../packages/integrations/company/src/duet-drafts.ts";

const maxBytes = 768 * 1024;
export const maxInput = 4 * Math.ceil(maxBytes / 3) + 4096;
const uuid =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
const official = [usageUrl, "https://claude.ai/new#settings/usage"];
const money = (n) => Number.isSafeInteger(n) && n >= 0;
const validAlias = (s) => typeof s === "string" && /^[\w-]{1,64}$/u.test(s);
const has = (o, keys) =>
  o &&
  typeof o === "object" &&
  !Array.isArray(o) &&
  Object.keys(o).sort().join(" ") === keys.split(" ").sort().join(" ");
const utc = (s) =>
  typeof s === "string" &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/u.test(s) &&
  Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString() === (s.includes(".") ? s : s.replace("Z", ".000Z"));
const fresh = (at, now) =>
  utc(at) && Date.parse(at) <= now && now - Date.parse(at) < 60000;
const fail = (state = "hold") => ({ ok: false, state });

export function pngBytes(value) {
  if (
    typeof value !== "string" ||
    value.length > maxInput ||
    !/^[a-zA-Z0-9+/]+=*$/u.test(value)
  )
    return null;
  const b = Buffer.from(value, "base64");
  return b.length >= 24 &&
    b.length <= maxBytes &&
    b.toString("base64") === value &&
    b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    ? b
    : null;
}
export function offlineOcr(bytes, mode = "read", env = process.env) {
  const script = fileURLToPath(new URL("./duet-r10-ocr.py", import.meta.url));
  const checkout =
    env.OPENCEO_R10_DIR?.trim() ||
    join(dirname(dirname(dirname(dirname(script)))), "r10");
  const python = env.OPENCEO_PYTHON;
  const local = (x) =>
    typeof x === "string" && isAbsolute(x) && !/^[/\\]{2}/u.test(x);
  if (
    process.platform !== "win32" ||
    !local(python) ||
    !/\\python\.exe$/iu.test(python) ||
    !local(checkout) ||
    ![
      "read",
      "sample",
      "fixture-good",
      "fixture-mixed",
      "fixture-reset",
      "fixture-inline",
    ].includes(mode)
  )
    return { error: "ocr-unavailable" };
  const childEnv = Object.fromEntries(
    [
      "SystemRoot",
      "WINDIR",
      "USERPROFILE",
      "APPDATA",
      "LOCALAPPDATA",
      "TEMP",
      "TMP",
      "PROGRAMFILES",
    ]
      .filter((k) => typeof env[k] === "string")
      .map((k) => [k, env[k]]),
  );
  const r = spawnSync(python, ["-I", "-B", "-S", script, checkout, mode], {
    env: childEnv,
    input: bytes,
    shell: false,
    windowsHide: true,
    timeout: 18000,
    stdio: ["pipe", "pipe", "ignore"],
    maxBuffer: 65536,
    encoding: "utf8",
  });
  if (r.error || r.status !== 0) return { error: "ocr-unavailable" };
  try {
    return JSON.parse(r.stdout);
  } catch {
    return { error: "ocr-unreadable" };
  }
}
function checkProof(p, { account, id }, bytes, now) {
  if (
    !validAlias(account) ||
    !has(
      p,
      "account id source duet accountMatched nativeCodingOnly capturedAt checkedAt imageSha256 used limit resetsAt expiresAt expanded day",
    ) ||
    p.account !== account ||
    p.accountMatched !== true ||
    p.nativeCodingOnly !== (id === null ? null : true) ||
    p.id !== id ||
    (id !== null && (!uuid.test(id) || p.duet !== duetUrl)) ||
    (id === null && p.duet !== null) ||
    !official.includes(p.source) ||
    !fresh(p.capturedAt, now) ||
    !fresh(p.checkedAt, now) ||
    Date.parse(p.capturedAt) > Date.parse(p.checkedAt) ||
    p.imageSha256 !== createHash("sha256").update(bytes).digest("hex") ||
    !money(p.used) ||
    !money(p.limit) ||
    p.used > p.limit ||
    !utc(p.resetsAt) ||
    !utc(p.expiresAt) ||
    typeof p.expanded !== "boolean"
  )
    return null;
  const day = p.day === "confirmed-not-applicable" ? "none" : p.day;
  if (
    (typeof p.day === "string" &&
      !["unknown", "not-shown", "confirmed-not-applicable"].includes(p.day)) ||
    (typeof p.day !== "string" &&
      (!has(day, "remaining resetsAt") ||
        !money(day.remaining) ||
        !utc(day.resetsAt))) ||
    (!p.expanded && day !== "unknown")
  )
    return null;
  return {
    source: p.source,
    at: p.capturedAt,
    used: p.used,
    limit: p.limit,
    resetsAt: p.resetsAt,
    expiresAt: p.expiresAt,
    expanded: p.expanded,
    day,
  };
}
function safePacket(r, id, p, now) {
  const d = r.draft;
  const nonce =
    typeof d?.subject === "string" ? d.subject.split(" ").at(-1) : "";
  const names = subjects(id, nonce);
  return (
    r.id === id &&
    r.state === "reserved" &&
    Number.isSafeInteger(r.validUntil) &&
    now < r.validUntil &&
    r.validUntil <=
      Math.min(
        Date.parse(p.at) + 60000,
        Date.parse(p.resetsAt),
        Date.parse(p.expiresAt),
        typeof p.day === "object" ? Date.parse(p.day.resetsAt) : Infinity,
      ) &&
    has(d, "subject text to cc bcc attachments") &&
    uuid.test(nonce) &&
    d.subject === names.request &&
    typeof d.text === "string" &&
    d.text.split("\n").includes(names.reply) &&
    [d.to, d.cc, d.bcc, d.attachments].every(
      (x) => Array.isArray(x) && !x.length,
    )
  );
}
/** One invocation and one registered private relay generation. No Gmail/Claude client or retry. */
export async function runEvidence(
  { mode, account, id = null },
  input,
  { ocr = offlineOcr, open, clock = Date.now },
) {
  const readOnly = mode === "read";
  if (
    !["read", "display", "prepare", "check"].includes(mode) ||
    (["prepare", "check"].includes(mode) ? !uuid.test(id) : id !== null) ||
    (!readOnly && !validAlias(account)) ||
    !has(input, readOnly ? "png" : "png check")
  )
    return fail();
  const bytes = pngBytes(input.png);
  if (!bytes) return fail();
  if (!readOnly && !checkProof(input.check, { account, id }, bytes, clock()))
    return fail();
  let call;
  let mayHaveReserved = false;
  try {
    if (!readOnly) {
      // Binding is pinned before recognition. It is never passed to Python.
      const relay = await open();
      call = (action, data) =>
        relay(
          duetCommand(
            [
              account,
              action,
              ...(["peek", "usage"].includes(action) ? [] : [id]),
            ],
            data ? JSON.stringify(data) : "",
          ),
        );
      if (mode === "prepare" || mode === "check") {
        const r = await call("peek");
        if (!r?.ok || r.state !== "pending" || r.id !== id) {
          if (r?.ok && r.state === "empty") return { ok: true, state: "empty" };
          return fail("check-id");
        }
      }
    }
    const candidate = await ocr(bytes);
    if (
      !has(candidate, "used limit") ||
      !money(candidate.used) ||
      !money(candidate.limit) ||
      candidate.used > candidate.limit
    )
      return fail(
        candidate?.error === "ocr-unavailable"
          ? "ocr-unavailable"
          : "ocr-unreadable",
      );
    if (readOnly) return { ok: true, state: "candidate-only", ...candidate };
    const p = checkProof(input.check, { account, id }, bytes, clock());
    if (!p || candidate.used !== p.used || candidate.limit !== p.limit)
      return fail("evidence-mismatch");
    if (mode === "display") {
      if (!displayUsage(p, clock())) return fail();
      const r = await call("usage", p);
      return r?.ok && r.state === "display-only"
        ? { ok: true, state: "display-only" }
        : fail(r?.state === "busy" ? "busy" : "hold");
    }
    // Desktop without an authenticated Gmail path: even a fresh positive observation
    // must NOT arm a take. Only a verified per-ID exhaustion enters the refusal path.
    if (mode === "check") {
      const knownDay = p.day !== "unknown" && p.day !== "not-shown";
      const exhausted =
        p.used >= p.limit ||
        Date.parse(p.expiresAt) <= clock() ||
        (typeof p.day === "object" && p.day.remaining === 0);
      const same = await call("peek");
      if (
        !same?.ok ||
        same.id !== id ||
        same.state !== "pending" ||
        !fresh(p.at, clock())
      )
        return fail("check-id");
      if (!knownDay || !exhausted) {
        if (!displayUsage(p, clock())) return fail("hold");
        const saved = await call("usage", p);
        if (!saved?.ok || saved.state !== "display-only")
          return fail(saved?.state === "busy" ? "busy" : "hold");
        return {
          ok: true,
          state: knownDay ? "held-no-gmail" : "held-daily",
          id,
        };
      }
    }
    if (p.day === "unknown" || p.day === "not-shown")
      return fail("day-unconfirmed");
    // A stale reset is not current evidence. An expired promotion and a known zero
    // may go to the existing per-ID refusal path, never on to a release.
    if (
      Date.parse(p.resetsAt) <= clock() ||
      (typeof p.day === "object" && Date.parse(p.day.resetsAt) <= clock())
    )
      return fail("reset-unconfirmed");
    const r = await call("observe", {
      source: usageUrl,
      duet: duetUrl,
      at: p.at,
      used: p.used,
      limit: p.limit,
      resetsAt: p.resetsAt,
      expiresAt: p.expiresAt,
      day: p.day,
    });
    if (r?.ok && r.state === "refused" && r.id === id)
      return { ok: true, state: "refused", id };
    if (
      !r?.ok ||
      r.state !== "observed" ||
      r.id !== id ||
      !fresh(p.at, clock()) ||
      p.used >= p.limit ||
      Date.parse(p.expiresAt) <= clock() ||
      Date.parse(p.resetsAt) <= clock() ||
      (typeof p.day === "object" &&
        (!p.day.remaining || Date.parse(p.day.resetsAt) <= clock()))
    )
      return fail();
    if (mode === "check") return fail("hold");
    mayHaveReserved = true;
    const packet = await call("take");
    if (packet?.ok && packet.state === "refused" && packet.id === id)
      return { ok: true, state: "refused", id };
    if (!packet?.ok || !safePacket(packet, id, p, clock()))
      return fail("check-id-no-reissue");
    return {
      ok: true,
      state: "reserved",
      id,
      validUntil: packet.validUntil,
      draft: packet.draft,
    };
  } catch {
    return fail(mayHaveReserved ? "check-id-no-reissue" : "check-connection");
  }
}
