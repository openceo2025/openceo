import assert from "node:assert/strict";
import { X509Certificate, createPrivateKey } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  certificateCovers,
  forwardedHeaders,
  phoneCertificate,
  selfSignedCertificate,
} from "./phone.ts";

/**
 * The phone's HTTPS front (ADR 0057).
 *
 * Fixed here: the certificate this machine makes is one a TLS library reads,
 * signed by its own key, for this machine's addresses; it is made again when
 * an address changes or its end nears; and the front marks what it passes on
 * as from the Wi-Fi whatever the client sent. No socket is opened (INV-018).
 */

test("the certificate is well formed, self-signed, and names the addresses", () => {
  const now = new Date("2026-10-10T00:00:00.000Z");
  const made = selfSignedCertificate({
    ips: ["192.168.0.12", "10.0.0.5"],
    names: ["localhost"],
    now,
  });
  const cert = new X509Certificate(made.cert);
  assert.equal(cert.verify(cert.publicKey), true);
  assert.equal(cert.checkPrivateKey(createPrivateKey(made.key)), true);
  assert.match(cert.subjectAltName ?? "", /IP Address:192\.168\.0\.12/u);
  assert.match(cert.subjectAltName ?? "", /IP Address:10\.0\.0\.5/u);
  assert.match(cert.subjectAltName ?? "", /DNS:localhost/u);
  assert.equal(cert.ca, false);
  assert.ok(Date.parse(cert.validFrom) <= now.getTime());
  const days = (Date.parse(cert.validTo) - now.getTime()) / 86_400_000;
  assert.ok(days > 364 && days < 366, String(days));
});

test("a kept certificate is reused, and made again for a new address", () => {
  const dir = mkdtempSync(join(tmpdir(), "openceo-tls-"));
  const now = new Date("2026-10-10T00:00:00.000Z");
  const first = phoneCertificate(dir, ["192.168.0.12"], now);
  assert.deepEqual(phoneCertificate(dir, ["192.168.0.12"], now), first);
  const moved = phoneCertificate(dir, ["192.168.1.40"], now);
  assert.notEqual(moved.cert, first.cert);
  assert.equal(readFileSync(join(dir, "phone-cert.pem"), "utf8"), moved.cert);
});

test("a certificate near its end is not good enough", () => {
  const now = new Date("2026-10-10T00:00:00.000Z");
  const made = selfSignedCertificate({ ips: ["192.168.0.12"], now, days: 10 });
  assert.equal(certificateCovers(made, ["192.168.0.12"], now), false);
  const fresh = selfSignedCertificate({ ips: ["192.168.0.12"], now });
  assert.equal(certificateCovers(fresh, ["192.168.0.12"], now), true);
  assert.equal(certificateCovers(fresh, ["192.168.0.99"], now), false);
});

test("the front marks what it passes on, and a client cannot do it for it", () => {
  const out = forwardedHeaders(
    {
      host: "192.168.0.12:3000",
      cookie: "openceo_device=abc",
      connection: "keep-alive",
      "x-openceo-front": "0",
      "x-forwarded-proto": "http",
      "x-forwarded-host": "localhost",
      "content-type": "application/json",
    },
    "192.168.0.30",
  );
  assert.deepEqual(out, {
    host: "192.168.0.12:3000",
    cookie: "openceo_device=abc",
    "content-type": "application/json",
    "x-openceo-front": "1",
    "x-forwarded-proto": "https",
    "x-forwarded-for": "192.168.0.30",
  });
});

test("every certificate made can be read: a random serial never breaks the encoding", () => {
  // About one in 256 used to start with a zero byte, which DER refuses.
  const now = new Date("2026-10-17T00:00:00.000Z");
  for (let index = 0; index < 600; index += 1) {
    const made = selfSignedCertificate({ ips: ["192.168.0.12"], now });
    assert.equal(certificateCovers(made, ["192.168.0.12"], now), true);
  }
});
