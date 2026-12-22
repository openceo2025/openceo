import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

// The paired phones are kept under the data directory; a test keeps its own.
process.env["OPENCEO_DATA_DIR"] = mkdtempSync(
  join(tmpdir(), "openceo-server-"),
);
// What `office:phone` hands the web server: the HTTPS front's port.
process.env["OPENCEO_PHONE_PORT"] = "3000";

const {
  accessOf,
  deviceRegistry,
  pairPhone,
  phoneAddresses,
  placeOf,
  respond,
  ServiceRefusal,
  startPairing,
} = await import("./server.ts");

/**
 * Who may reach the company (ADR 0049, ADR 0057).
 *
 * A conversation spends the owner's plan, so the company answers the PC it
 * runs on and the phones the owner paired from that PC, and changes things
 * only from its own page.
 */

const at = (url: string, init: RequestInit = {}): Request =>
  new Request(url, init);

const PHONE = "192.168.1.20:3000";

const refused = async (
  request: Request,
  admits?: "owner" | "pc" | "pairing",
) => {
  const access = await accessOf(request, admits);
  return access instanceof ServiceRefusal ? access.status : null;
};

/** A phone paired the way the owner pairs one, and its cookie. */
async function pairedCookie(): Promise<string> {
  const { code } = startPairing();
  const response = await pairPhone(
    at(`http://${PHONE}/api/company/pair`, {
      method: "POST",
      headers: {
        host: PHONE,
        origin: `http://${PHONE}`,
        "content-type": "application/json",
        "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)",
      },
      body: JSON.stringify({ code }),
    }),
  );
  const cookie = response.headers.get("set-cookie") ?? "";
  return cookie.split(";")[0] ?? "";
}

test("a request addressed to this machine is the owner's", async () => {
  for (const url of [
    "http://localhost:3000/api/company",
    "http://127.0.0.1:3000/api/company",
    "http://[::1]:3000/api/company",
  ]) {
    const access = await accessOf(at(url));
    assert.deepEqual(access, { viewer: "pc", device: null }, url);
  }
});

test("CO-190: local JSON requests carry no proof of who is at the PC", async () => {
  // In-memory access decision only. No route, service or network.
  const local = at("http://localhost/", {
    method: "POST",
    headers: { "content-type": "application/json" },
  });
  assert.deepEqual(await accessOf(local, "owner"), {
    viewer: "pc",
    device: null,
  });
  local.headers.set("origin", "https://example.invalid");
  assert.equal(await refused(local), 403);
});

test("only private addresses count as the Wi-Fi, and no name does", () => {
  for (const host of [
    "192.168.1.20",
    "10.0.0.5",
    "172.16.0.1",
    "172.31.255.254",
    "[fd12:3456::1]",
    "[fe80::1]",
    // The owner's NetBird addresses, and the ends of the shared space.
    "100.72.10.5",
    "100.64.0.1",
    "100.127.255.254",
  ]) {
    assert.equal(placeOf(host), "lan", host);
  }
  for (const host of [
    "8.8.8.8",
    "172.32.0.1",
    "192.169.0.1",
    "999.168.1.1",
    "openceo.example.com",
    // A name somebody points at this machine's address is still a name.
    "192.168.1.20.nip.io",
    "mypc.local",
    // NetBird's own names are names too.
    "home-pc.netbird.cloud",
    "100.63.255.255",
    "100.128.0.1",
    "[2001:db8::1]",
    "",
  ]) {
    assert.equal(placeOf(host), null, host);
  }
});

test("a phone on the Wi-Fi that is not paired is asked to pair, before anything runs", async () => {
  const request = at("http://localhost:3000/api/company", {
    headers: { host: PHONE },
  });
  assert.equal(await refused(request), 401);
  let ran = false;
  const response = await respond(request, async () => {
    ran = true;
    return {};
  });
  assert.equal(response.status, 401);
  assert.equal(((await response.json()) as { signIn?: boolean }).signIn, true);
  assert.equal(ran, false);
});

test("a cookie that is not a pairing's is refused like no cookie", async () => {
  const request = at("http://localhost:3000/api/company", {
    headers: { host: PHONE, cookie: "openceo_device=made-up" },
  });
  assert.equal(await refused(request), 401);
});

test("a host that is neither this machine nor a private address is refused", async () => {
  for (const host of ["example.com", "203.0.113.5:3000", "mypc.local:3000"]) {
    const request = at("http://localhost:3000/api/company", {
      headers: { host },
    });
    assert.equal(await refused(request), 403, host);
    assert.equal(await refused(request, "pairing"), 403, host);
  }
});

test("a paired phone reads and talks; pairing and taking back stay on the PC", async () => {
  const cookie = await pairedCookie();
  assert.match(cookie, /^openceo_device=[A-Za-z0-9_-]{40,}$/u);
  const read = await accessOf(
    at("http://localhost:3000/api/company", {
      headers: { host: PHONE, cookie },
    }),
  );
  assert.equal(read instanceof ServiceRefusal ? null : read.viewer, "phone");

  const talk = at("http://localhost:3000/api/company/employees/x/talk", {
    method: "POST",
    headers: {
      host: PHONE,
      cookie,
      origin: `http://${PHONE}`,
      "content-type": "application/json",
    },
    body: "{}",
  });
  assert.equal(await refused(talk), null);

  const pairing = at("http://localhost:3000/api/company/pairing", {
    method: "POST",
    headers: {
      host: PHONE,
      cookie,
      origin: `http://${PHONE}`,
      "content-type": "application/json",
    },
    body: "{}",
  });
  assert.equal(await refused(pairing, "pc"), 403);
});

test("a phone taken back on the PC is asked to pair again", async () => {
  const cookie = await pairedCookie();
  const request = () =>
    at("http://localhost:3000/api/company", {
      headers: { host: PHONE, cookie },
    });
  assert.equal(await refused(request()), null);
  const devices = await deviceRegistry().list();
  const last = devices.at(-1);
  assert.ok(last);
  assert.equal(last.label, "iPhone");
  assert.equal(await deviceRegistry().revoke(last.id), true);
  assert.equal(await refused(request()), 401);
});

test("a phone's page must send its own origin, as JSON", async () => {
  const cookie = await pairedCookie();
  const from = (origin: string | null, type = "application/json") =>
    at("http://localhost:3000/api/company/employees", {
      method: "POST",
      headers: {
        host: PHONE,
        cookie,
        ...(origin === null ? {} : { origin }),
        "content-type": type,
      },
      body: "{}",
    });
  assert.equal(await refused(from("https://example.com")), 403);
  assert.equal(await refused(from("http://localhost:3000")), 403);
  assert.equal(await refused(from(null)), 403);
  assert.equal(await refused(from(`http://${PHONE}`, "text/plain")), 415);
  assert.equal(await refused(from(`http://${PHONE}`)), null);
});

test("another site cannot make an employee talk from the PC", async () => {
  const fromElsewhere = at("http://localhost:3000/api/company/employees", {
    method: "POST",
    headers: {
      origin: "https://example.com",
      "content-type": "application/json",
    },
    body: "{}",
  });
  assert.equal(await refused(fromElsewhere), 403);

  // A plain-text POST is what a page can send without asking first.
  const plain = at("http://localhost:3000/api/company/employees", {
    method: "POST",
    headers: { "content-type": "text/plain" },
    body: "{}",
  });
  assert.equal(await refused(plain), 415);
});

test("the office's own JSON request is let through", async () => {
  const request = at("http://localhost:3000/api/company/employees", {
    method: "POST",
    headers: {
      origin: "http://localhost:3000",
      "content-type": "application/json",
    },
    body: "{}",
  });
  const response = await respond(request, async () => ({ ok: true }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
});

test("the address the browser used counts, not the one the server rewrote", async () => {
  // Next.js hands route handlers a URL on localhost even for a request that
  // came over the network; the Host header still says where it was sent.
  const overNetwork = at("http://localhost:3000/api/company", {
    headers: { host: PHONE },
  });
  assert.equal(await refused(overNetwork), 401);

  // The office opened as 127.0.0.1 while the server calls itself localhost.
  const sameMachine = at("http://localhost:3000/api/company/employees", {
    method: "POST",
    headers: {
      host: "127.0.0.1:3000",
      origin: "http://127.0.0.1:3000",
      "content-type": "application/json",
    },
    body: "{}",
  });
  assert.equal(await refused(sameMachine), null);
});

test("the pairing number works once, expires, and stops after wrong guesses", async () => {
  const { DeviceRegistry, PAIRING_ATTEMPTS } = await import("./devices.ts");
  let now = new Date("2026-10-10T00:00:00.000Z");
  const registry = new DeviceRegistry(
    mkdtempSync(join(tmpdir(), "openceo-devices-")),
    () => now,
  );
  assert.deepEqual(await registry.pair("123456", ""), {
    ok: false,
    reason: "none",
  });

  const first = registry.startPairing();
  assert.match(first.code, /^\d{6}$/u);
  const paired = await registry.pair(first.code, "Android");
  assert.equal(paired.ok, true);
  // Single use.
  assert.deepEqual(await registry.pair(first.code, ""), {
    ok: false,
    reason: "none",
  });

  const late = registry.startPairing();
  now = new Date(now.getTime() + 6 * 60_000);
  assert.deepEqual(await registry.pair(late.code, ""), {
    ok: false,
    reason: "expired",
  });

  const guessed = registry.startPairing();
  const wrong = guessed.code === "000000" ? "000001" : "000000";
  for (let tries = 0; tries < PAIRING_ATTEMPTS; tries += 1) {
    assert.deepEqual(await registry.pair(wrong, ""), {
      ok: false,
      reason: "wrong",
    });
  }
  // The right number no longer works once the guesses ran out.
  assert.deepEqual(await registry.pair(guessed.code, ""), {
    ok: false,
    reason: "none",
  });

  // Only a digest of the token is kept.
  assert.ok(paired.ok);
  const stored = await import("node:fs/promises").then((fs) =>
    fs.readFile(join((registry as unknown as { file: string }).file), "utf8"),
  );
  assert.equal(stored.includes(paired.token), false);
  assert.equal((await registry.deviceOf(paired.token))?.label, "Android");
});

test("the phone is told the Wi-Fi's address, not a virtual switch's", () => {
  const v4 = (address: string, internal = false) => ({
    family: "IPv4",
    address,
    internal,
  });
  // As seen on the owner's PC on 2026-10-10.
  assert.deepEqual(
    phoneAddresses({
      "vEthernet (Default Switch)": [v4("192.168.240.1")],
      "Wi-Fi": [
        v4("192.168.0.12"),
        { family: "IPv6", address: "fe80::1", internal: false },
      ],
      "Loopback Pseudo-Interface 1": [v4("127.0.0.1", true)],
      "vEthernet (WSL (Hyper-V firewall))": [v4("172.21.96.1")],
    }),
    ["192.168.0.12"],
  );
  assert.deepEqual(
    phoneAddresses({
      docker0: [v4("172.17.0.1")],
      eth0: [v4("10.0.0.8")],
      wlan0: [v4("192.168.1.5")],
    }),
    ["10.0.0.8", "192.168.1.5"],
  );
  // Only virtual adapters: offered rather than nothing.
  assert.deepEqual(
    phoneAddresses({ "vEthernet (Default Switch)": [v4("192.168.240.1")] }),
    ["192.168.240.1"],
  );
  assert.deepEqual(phoneAddresses({ "Wi-Fi": [v4("8.8.8.8")] }), []);
});

test("with NetBird, the phone is told the tunnel's address first, then the Wi-Fi's (ADR 0099)", () => {
  const v4 = (address: string, internal = false) => ({
    family: "IPv4",
    address,
    internal,
  });
  // As seen on the owner's PC on 2026-10-27.
  assert.deepEqual(
    phoneAddresses({
      wt0: [v4("100.72.10.5")],
      "Wi-Fi": [v4("192.168.0.12")],
      "Loopback Pseudo-Interface 1": [v4("127.0.0.1", true)],
      "vEthernet (Default Switch)": [v4("172.28.16.1")],
    }),
    ["100.72.10.5", "192.168.0.12"],
  );
  // A Wi-Fi given a shared address by its provider is still the Wi-Fi.
  assert.deepEqual(
    phoneAddresses({
      "Wi-Fi": [v4("100.80.1.2")],
      Ethernet: [v4("192.168.1.5")],
    }),
    ["100.80.1.2", "192.168.1.5"],
  );
});

test("through the phone's front, a request that names this machine is refused", async () => {
  const pretending = at("http://localhost:3080/api/company", {
    headers: { host: "localhost:3000", "x-openceo-front": "1" },
  });
  assert.equal(await refused(pretending), 403);
  const fromWifi = at("http://localhost:3080/api/company", {
    headers: { host: PHONE, "x-openceo-front": "1" },
  });
  assert.equal(await refused(fromWifi), 401);
});

test("a phone's page on HTTPS sends its HTTPS origin, which is its own", async () => {
  const cookie = await pairedCookie();
  const request = at("http://localhost:3080/api/company/employees", {
    method: "POST",
    headers: {
      host: PHONE,
      cookie,
      "x-openceo-front": "1",
      origin: `https://${PHONE}`,
      "content-type": "application/json",
    },
    body: "{}",
  });
  assert.equal(await refused(request), null);
});

test("the phone's cookie is only sent over HTTPS, to this site, out of the page's reach", async () => {
  const { code } = startPairing();
  const response = await pairPhone(
    at(`http://${PHONE}/api/company/pair`, {
      method: "POST",
      headers: {
        host: PHONE,
        origin: `https://${PHONE}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ code }),
    }),
  );
  const cookie = response.headers.get("set-cookie") ?? "";
  for (const part of ["HttpOnly", "Secure", "SameSite=Strict", "Path=/"]) {
    assert.ok(cookie.includes(part), part);
  }
});

test("without the phone's front running, no number is shown", () => {
  const port = process.env["OPENCEO_PHONE_PORT"];
  delete process.env["OPENCEO_PHONE_PORT"];
  try {
    assert.throws(
      () => startPairing(),
      (error: unknown) =>
        error instanceof ServiceRefusal && error.status === 409,
    );
  } finally {
    process.env["OPENCEO_PHONE_PORT"] = port;
  }
  const shown = startPairing();
  assert.ok(shown.addresses.every((one) => one.startsWith("https://")));
  if (shown.addresses.length > 0) {
    assert.equal(shown.link, `${shown.addresses[0] ?? ""}#pair=${shown.code}`);
    assert.match(shown.qr, /^<svg [^>]*>.*<\/svg>$/su);
  } else {
    assert.deepEqual([shown.link, shown.qr], ["", ""]);
  }
});

test("the child's room opens on the Wi-Fi without pairing, and only it", async () => {
  // A child's tablet has no PC to pair from, so the room itself is the
  // boundary: whoever is on this Wi-Fi may use it, and only on its ports
  // (ADR 0091). Everything else about the request is checked as before.
  const previous = process.env["OPENCEO_CHILD_MODE"];
  process.env["OPENCEO_CHILD_MODE"] = "1";
  try {
    const read = await accessOf(
      at("http://localhost:3100/api/company", { headers: { host: PHONE } }),
    );
    assert.equal(read instanceof ServiceRefusal ? null : read.viewer, "phone");
    // Not over the owner's NetBird tunnel: the room stays in the house
    // (ADR 0099).
    const away = await accessOf(
      at("http://localhost:3100/api/company", {
        headers: { host: "100.72.10.5:3543" },
      }),
    );
    assert.equal(away instanceof ServiceRefusal ? away.status : null, 403);

    const talk = (origin: string | null) =>
      at("http://localhost:3100/api/company/employees/x/talk", {
        method: "POST",
        headers: {
          host: PHONE,
          ...(origin === null ? {} : { origin }),
          "content-type": "application/json",
        },
        body: "{}",
      });
    assert.equal(await refused(talk(`http://${PHONE}`)), null);
    assert.equal(await refused(talk("https://example.com")), 403);
    assert.equal(await refused(talk(null)), 403);

    // Pairing a phone is still the owner's PC alone.
    const pairing = at("http://localhost:3100/api/company/pairing", {
      method: "POST",
      headers: {
        host: PHONE,
        origin: `http://${PHONE}`,
        "content-type": "application/json",
      },
      body: "{}",
    });
    assert.equal(await refused(pairing, "pc"), 403);
  } finally {
    if (previous === undefined) delete process.env["OPENCEO_CHILD_MODE"];
    else process.env["OPENCEO_CHILD_MODE"] = previous;
  }
});

// -------------------------------------------------- images (CO-067)

const { imageBodyOf, MAX_IMAGE_BYTES } = await import("./server.ts");

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);

const upload = (headers: Record<string, string>, body: Uint8Array = PNG) =>
  at("http://localhost:3000/api/company/employees/x/images", {
    method: "POST",
    headers,
    body,
  });

test("an image is attached only from the PC or a paired phone, before anything is read", async () => {
  let ran = false;
  const unpaired = await respond(
    upload({
      host: PHONE,
      origin: `http://${PHONE}`,
      "content-type": "image/png",
    }),
    async () => {
      ran = true;
      return {};
    },
    "owner",
    "image",
  );
  assert.equal(unpaired.status, 401);
  assert.equal(ran, false);

  const cookie = await pairedCookie();
  const phone = await accessOf(
    upload({
      host: PHONE,
      cookie,
      origin: `http://${PHONE}`,
      "content-type": "image/png",
    }),
    "owner",
    "image",
  );
  assert.equal(phone instanceof ServiceRefusal ? null : phone.viewer, "phone");
  const pc = await accessOf(
    upload({ host: "localhost:3000", "content-type": "image/jpeg" }),
    "owner",
    "image",
  );
  assert.equal(pc instanceof ServiceRefusal ? null : pc.viewer, "pc");

  // Another site's page is refused, image or not.
  const elsewhere = await accessOf(
    upload({
      host: PHONE,
      cookie,
      origin: "https://example.com",
      "content-type": "image/png",
    }),
    "owner",
    "image",
  );
  assert.equal(
    elsewhere instanceof ServiceRefusal ? elsewhere.status : null,
    403,
  );
});

test("the image route takes only an image type, and the other routes still only JSON", async () => {
  for (const type of [
    "text/plain",
    "multipart/form-data; boundary=x",
    "application/x-www-form-urlencoded",
    "application/json",
    "image/svg+xml",
    "",
  ]) {
    const access = await accessOf(
      upload({ host: "localhost:3000", "content-type": type }),
      "owner",
      "image",
    );
    assert.equal(
      access instanceof ServiceRefusal ? access.status : null,
      415,
      type,
    );
  }
  const json = await accessOf(
    upload({ host: "localhost:3000", "content-type": "image/png" }),
  );
  assert.equal(json instanceof ServiceRefusal ? json.status : null, 415);
});

test("an image larger than allowed is refused without being held whole", async () => {
  await assert.rejects(
    imageBodyOf(
      upload({
        host: "localhost:3000",
        "content-type": "image/png",
        "content-length": String(MAX_IMAGE_BYTES + 1),
      }),
    ),
    (error: unknown) =>
      error instanceof ServiceRefusal &&
      error.status === 413 &&
      /8MB/u.test(error.message),
  );
  // A body that says nothing of its size is counted as it comes.
  let sent = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent > MAX_IMAGE_BYTES) {
        controller.close();
        return;
      }
      const chunk = new Uint8Array(1024 * 1024);
      sent += chunk.length;
      controller.enqueue(chunk);
    },
  });
  await assert.rejects(
    imageBodyOf(
      new Request("http://localhost:3000/x", {
        method: "POST",
        body: stream,
        duplex: "half",
      } as RequestInit),
    ),
    (error: unknown) => error instanceof ServiceRefusal && error.status === 413,
  );
  assert.ok(sent <= MAX_IMAGE_BYTES + 1024 * 1024, "stopped reading early");
  assert.deepEqual(await imageBodyOf(upload({ host: "localhost:3000" })), PNG);
});

// ------------------------------------- inside and outside the home (CO-077)

test("pairing offers a QR code for the home network and one for NetBird, when the PC has both", async () => {
  const { pairingLinks } = await import("./server.ts");
  const links = pairingLinks(
    ["https://100.70.1.2:3443/", "https://192.168.1.10:3443/"],
    "123456",
  );
  assert.deepEqual(
    links.map((one) => [one.place, one.link]),
    [
      ["tunnel", "https://100.70.1.2:3443/#pair=123456"],
      ["lan", "https://192.168.1.10:3443/#pair=123456"],
    ],
  );
  assert.ok(links.every((one) => one.qr.startsWith("<svg")));
  // At home only: one.
  assert.deepEqual(
    pairingLinks(["https://192.168.1.10:3443/"], "123456").map(
      (one) => one.place,
    ),
    ["lan"],
  );
  assert.deepEqual(pairingLinks([], "123456"), []);
});

test("a large answer goes gzipped to a browser that takes it; small ones and others go as they are (11/07)", async () => {
  const { jsonAnswer, GZIP_FROM_BYTES } = await import("./server.ts");
  const { gunzipSync } = await import("node:zlib");
  const big = { said: "待機中".repeat(GZIP_FROM_BYTES) };
  const ask = (encoding?: string) =>
    new Request("http://localhost:3000/api/company", {
      headers: encoding ? { "accept-encoding": encoding } : {},
    });
  const packed = await jsonAnswer(ask("gzip, deflate, br"), big);
  assert.equal(packed.headers.get("content-encoding"), "gzip");
  assert.equal(packed.headers.get("cache-control"), "no-store");
  assert.equal(packed.headers.get("vary"), "accept-encoding");
  const bytes = Buffer.from(await packed.arrayBuffer());
  assert.ok(bytes.length < JSON.stringify(big).length / 10);
  assert.deepEqual(JSON.parse(gunzipSync(bytes).toString("utf8")), big);
  for (const encoding of [undefined, "br", "gzip;q=0", "identity"]) {
    const plain = await jsonAnswer(ask(encoding), big);
    assert.equal(plain.headers.get("content-encoding"), null, encoding);
    assert.deepEqual(await plain.json(), big);
  }
  const small = await jsonAnswer(ask("gzip"), { ok: true });
  assert.equal(small.headers.get("content-encoding"), null);
  assert.equal(small.headers.get("content-type"), "application/json");
  assert.deepEqual(await small.json(), { ok: true });
});
test("manual desk allows the office PC without pairing and refuses foreign origins, proxy and employee headers", async () => {
  const { requireConversationOwner } = await import("./server.ts");
  const origin = "http://localhost:3000";
  const headers = {
    host: "localhost:3000",
    origin,
    "sec-fetch-site": "same-origin",
    "x-openceo-owner": "conversations",
    "content-type": "application/json",
  };
  for (const extra of [
    { origin: "" },
    { origin: "http://localhost:3001" },
    { host: "localhost:3001" },
    { "x-openceo-owner": "" },
    { "content-type": "text/plain" },
    { "x-openceo-front": "1" },
    { "x-forwarded-for": "192.0.2.1" },
    { "sec-fetch-site": "cross-site" },
    { authorization: "employee" },
  ]) {
    await assert.rejects(
      requireConversationOwner(
        at(origin, { method: "POST", headers: { ...headers, ...extra } }),
      ),
      /会社PC/u,
    );
  }
  await requireConversationOwner(at(origin, { method: "POST", headers }));
});
