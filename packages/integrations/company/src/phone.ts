import {
  X509Certificate,
  createPrivateKey,
  generateKeyPairSync,
  randomBytes,
  sign,
} from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import {
  request as httpRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { createServer, type Server } from "node:https";
import { join } from "node:path";

import { FRONT_HEADER, placeOf } from "./access.ts";

/**
 * The phone's way in (CO-002, ADR 0057).
 *
 * Phones refuse to use a page on plain HTTP for what the office needs, so the
 * phone reaches the company over HTTPS. The owner chose not to install a
 * certificate on the phone: this machine makes its own, and the phone is told
 * once, by the owner, to go ahead anyway.
 *
 * The web server itself listens on this machine only. This front is the one
 * thing on the Wi-Fi: it takes HTTPS from a private address, marks the request
 * as having come from the Wi-Fi, and hands it to the web server on loopback.
 * Because only the front is reachable from the Wi-Fi, nobody there can claim
 * to be this machine by writing `Host: localhost`.
 */

export interface PhoneCertificate {
  /** PEM. */
  readonly key: string;
  /** PEM. */
  readonly cert: string;
}

/** How long a certificate this machine makes is good for. */
const CERTIFICATE_DAYS = 365;
/** A certificate this close to its end is made again. */
const RENEW_DAYS = 14;

/**
 * A self-signed certificate for this machine's addresses.
 *
 * Built by hand rather than with a dependency: Node can make the key and sign,
 * and the rest is a few lines of DER. `X509Certificate` reads the result back
 * in the tests, so a mistake here fails there.
 */
export function selfSignedCertificate(options: {
  readonly ips: readonly string[];
  readonly names?: readonly string[];
  readonly now?: Date;
  readonly days?: number;
}): PhoneCertificate {
  const now = options.now ?? new Date();
  const days = options.days ?? CERTIFICATE_DAYS;
  const { publicKey, privateKey } = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });
  const spki = publicKey.export({ type: "spki", format: "der" });
  const ecdsaWithSha256 = seq(oid("1.2.840.10045.4.3.2"));
  const name = seq(set(seq(oid("2.5.4.3"), utf8("OpenCEO on this PC"))));
  const serial = randomBytes(16);
  // Positive, and never starting with a zero byte: DER refuses a leading
  // zero that is not needed for the sign ("illegal padding"), which a random
  // serial made about once in 256 certificates.
  serial[0] = ((serial[0] ?? 0) & 0x7f) | 0x40;
  const notBefore = new Date(now.getTime() - 60 * 60_000);
  const notAfter = new Date(now.getTime() + days * 24 * 60 * 60_000);
  const altNames = seq(
    ...options.ips.map((ip) => tlv(0x87, ipBytes(ip))),
    ...(options.names ?? []).map((one) => tlv(0x82, Buffer.from(one, "ascii"))),
  );
  const extensions = seq(
    seq(oid("2.5.29.17"), octets(altNames)),
    seq(oid("2.5.29.19"), tlv(0x01, Buffer.from([0xff])), octets(seq())),
    seq(
      oid("2.5.29.15"),
      tlv(0x01, Buffer.from([0xff])),
      octets(tlv(0x03, Buffer.from([0x07, 0x80]))),
    ),
    seq(oid("2.5.29.37"), octets(seq(oid("1.3.6.1.5.5.7.3.1")))),
  );
  const tbs = seq(
    tlv(0xa0, integer(Buffer.from([2]))),
    integer(serial),
    ecdsaWithSha256,
    name,
    seq(time(notBefore), time(notAfter)),
    name,
    spki,
    tlv(0xa3, extensions),
  );
  const signature = sign("sha256", tbs, privateKey);
  const certificate = seq(
    tbs,
    ecdsaWithSha256,
    tlv(0x03, Buffer.concat([Buffer.from([0]), signature])),
  );
  return {
    key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    cert: pem("CERTIFICATE", certificate),
  };
}

/**
 * The certificate kept in `dir`, made again when it is missing, unreadable,
 * near its end, or does not name every address the phone may use.
 */
export function phoneCertificate(
  dir: string,
  ips: readonly string[],
  now = new Date(),
): PhoneCertificate {
  const keyFile = join(dir, "phone-key.pem");
  const certFile = join(dir, "phone-cert.pem");
  try {
    const kept = {
      key: readFileSync(keyFile, "utf8"),
      cert: readFileSync(certFile, "utf8"),
    };
    if (certificateCovers(kept, ips, now)) return kept;
  } catch {
    // Missing or unreadable: made below.
  }
  const made = selfSignedCertificate({
    ips: [...ips, "127.0.0.1"],
    names: ["localhost"],
    now,
  });
  mkdirSync(dir, { recursive: true });
  writeFileSync(keyFile, made.key, { encoding: "utf8", mode: 0o600 });
  writeFileSync(certFile, made.cert, { encoding: "utf8" });
  return made;
}

/** Whether a kept certificate is still good for these addresses. */
export function certificateCovers(
  kept: PhoneCertificate,
  ips: readonly string[],
  now = new Date(),
): boolean {
  const cert = new X509Certificate(kept.cert);
  if (!cert.checkPrivateKey(createPrivateKey(kept.key))) return false;
  const ends = Date.parse(cert.validTo);
  if (!(ends - now.getTime() > RENEW_DAYS * 24 * 60 * 60_000)) return false;
  const named = cert.subjectAltName ?? "";
  return ips.every((ip) => named.includes(`IP Address:${ip}`));
}

/**
 * What the front passes on: the request's own headers, without the ones that
 * belong to one connection, and with the marks of having come from the Wi-Fi.
 * A mark a client sent itself is replaced, never trusted.
 */
export function forwardedHeaders(
  headers: IncomingHttpHeaders,
  remote: string,
): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined || HOP_BY_HOP.has(name)) continue;
    if (name.startsWith("x-forwarded-") || name === FRONT_HEADER) continue;
    out[name] = value;
  }
  out[FRONT_HEADER] = "1";
  out["x-forwarded-proto"] = "https";
  if (remote) out["x-forwarded-for"] = remote;
  return out;
}

const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

/**
 * Starts the HTTPS front on the Wi-Fi.
 *
 * Only a request addressed to one of this machine's private addresses is
 * passed on; anything else is refused before it reaches the web server.
 */
export function startPhoneFront(options: {
  readonly port: number;
  readonly certificate: PhoneCertificate;
  /** The web server on this machine. */
  readonly target: { readonly host: string; readonly port: number };
  readonly onError?: (error: Error) => void;
}): Server {
  const server = createServer(
    { key: options.certificate.key, cert: options.certificate.cert },
    (incoming: IncomingMessage, outgoing: ServerResponse) => {
      const host = incoming.headers.host ?? "";
      if (placeOf(hostnameOf(host)) !== "lan") {
        outgoing.writeHead(403, {
          "content-type": "text/plain; charset=utf-8",
        });
        outgoing.end("OpenCEO は、PC に出たアドレスで開いてください。");
        return;
      }
      const upstream = httpRequest(
        {
          host: options.target.host,
          port: options.target.port,
          method: incoming.method,
          path: incoming.url,
          headers: forwardedHeaders(
            incoming.headers,
            incoming.socket.remoteAddress ?? "",
          ),
        },
        (answer) => {
          const headers = { ...answer.headers };
          for (const name of HOP_BY_HOP) delete headers[name];
          outgoing.writeHead(answer.statusCode ?? 502, headers);
          answer.pipe(outgoing);
        },
      );
      upstream.on("error", (error) => {
        options.onError?.(error);
        if (!outgoing.headersSent) {
          outgoing.writeHead(502, {
            "content-type": "text/plain; charset=utf-8",
          });
        }
        outgoing.end("OpenCEO の web サーバーに届きません。");
      });
      incoming.pipe(upstream);
    },
  );
  server.on("tlsClientError", () => {
    // A phone that has not been told to go ahead yet closes the handshake.
  });
  server.listen(options.port, "0.0.0.0");
  return server;
}

function hostnameOf(host: string): string {
  try {
    return new URL(`https://${host}`).hostname;
  } catch {
    return "";
  }
}

// ------------------------------------------------------------------ DER

function tlv(tag: number, content: Buffer): Buffer {
  const length = content.length;
  let head: Buffer;
  if (length < 0x80) {
    head = Buffer.from([tag, length]);
  } else {
    const bytes: number[] = [];
    for (let rest = length; rest > 0; rest >>= 8) bytes.unshift(rest & 0xff);
    head = Buffer.from([tag, 0x80 | bytes.length, ...bytes]);
  }
  return Buffer.concat([head, content]);
}

function seq(...parts: Buffer[]): Buffer {
  return tlv(0x30, Buffer.concat(parts));
}

function set(...parts: Buffer[]): Buffer {
  return tlv(0x31, Buffer.concat(parts));
}

function octets(content: Buffer): Buffer {
  return tlv(0x04, content);
}

function utf8(text: string): Buffer {
  return tlv(0x0c, Buffer.from(text, "utf8"));
}

/** A DER INTEGER: the shortest form, with a zero byte only for the sign. */
function integer(value: Buffer): Buffer {
  let start = 0;
  while (
    start < value.length - 1 &&
    value[start] === 0 &&
    ((value[start + 1] ?? 0) & 0x80) === 0
  ) {
    start += 1;
  }
  const bare = value.subarray(start);
  const first = bare[0] ?? 0;
  return tlv(
    0x02,
    first & 0x80 ? Buffer.concat([Buffer.from([0]), bare]) : bare,
  );
}

function oid(dotted: string): Buffer {
  const parts = dotted.split(".").map(Number);
  const bytes: number[] = [(parts[0] ?? 0) * 40 + (parts[1] ?? 0)];
  for (const part of parts.slice(2)) {
    const chunk: number[] = [part & 0x7f];
    for (let rest = part >> 7; rest > 0; rest >>= 7) {
      chunk.unshift(0x80 | (rest & 0x7f));
    }
    bytes.push(...chunk);
  }
  return tlv(0x06, Buffer.from(bytes));
}

/** UTCTime until 2049, GeneralizedTime after, as RFC 5280 asks. */
function time(when: Date): Buffer {
  const iso = when.toISOString();
  const digits = `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}Z`;
  return when.getUTCFullYear() < 2050
    ? tlv(0x17, Buffer.from(digits.slice(2), "ascii"))
    : tlv(0x18, Buffer.from(digits, "ascii"));
}

function ipBytes(ip: string): Buffer {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((one) => !(one >= 0 && one <= 255))) {
    throw new Error("A certificate names IPv4 addresses only.");
  }
  return Buffer.from(parts);
}

function pem(label: string, der: Buffer): string {
  const body = der.toString("base64").replace(/(.{64})/gu, "$1\n");
  return `-----BEGIN ${label}-----\n${body.trimEnd()}\n-----END ${label}-----\n`;
}
