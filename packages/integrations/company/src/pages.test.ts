import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { request as httpsRequest } from "node:https";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  previewPath,
  previewPort,
  reportFile,
  serveReport,
  titleOf,
  withButtons,
  type Page,
} from "./pages.ts";
import { selfSignedCertificate } from "./phone.ts";
import { listening, PreviewFronts } from "./preview-front.ts";

test("a preview's port and path are checked (ADR 0095)", () => {
  assert.equal(previewPort(5174, [3000]), 5174);
  assert.equal(previewPort("5174", [3000]), 5174);
  assert.equal(previewPort(3000, [3000]), null, "the office's own");
  assert.equal(previewPort(80, []), null);
  assert.equal(previewPort(5174.5, []), null);
  assert.equal(previewPort("x", []), null);
  assert.equal(previewPath(undefined), "/");
  assert.equal(previewPath("/mockups/a.html"), "/mockups/a.html");
  assert.equal(previewPath("mockups"), null);
  assert.equal(previewPath("//evil.example/"), null);
  assert.equal(titleOf("  投稿の\n見本 ", "x"), "投稿の 見本");
  assert.equal(titleOf("", "プレビュー"), "プレビュー");
});

test("a report is an .html file in the room or a project, nothing hidden", async () => {
  const dir = await mkdtemp(join(tmpdir(), "openceo-pages-"));
  try {
    const room = join(dir, ".openceo", "room");
    await mkdir(join(room, ".secret"), { recursive: true });
    await writeFile(join(room, "report.html"), "<p>hi</p>");
    await writeFile(join(room, ".secret", "x.html"), "<p>no</p>");
    await writeFile(join(room, "notes.md"), "no");
    await writeFile(join(dir, "outside.html"), "<p>no</p>");
    assert.equal(
      await reportFile(join(room, "report.html"), [room]),
      join(room, "report.html"),
      "the room itself may be under a hidden folder",
    );
    assert.equal(
      await reportFile(join(room, ".secret", "x.html"), [room]),
      null,
    );
    assert.equal(await reportFile(join(room, "notes.md"), [room]), null);
    assert.equal(await reportFile(join(dir, "outside.html"), [room]), null);
    assert.equal(await reportFile("report.html", [room]), null);
    assert.equal(await reportFile(join(room, "missing.html"), [room]), null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a report page is served with its pictures, its own scripts blocked, and answer buttons", async () => {
  const dir = await mkdtemp(join(tmpdir(), "openceo-pages-"));
  try {
    const folder = join(dir, "report");
    await mkdir(join(folder, "img"), { recursive: true });
    await writeFile(
      join(folder, "index.html"),
      '<html><body><h1>まとめ</h1><img src="img/a.png"><button data-openceo-answer="はい">はい</button><script>fetch("/api/company/approvals")</script></body></html>',
    );
    await writeFile(
      join(folder, "img", "a.png"),
      Buffer.from([137, 80, 78, 71]),
    );
    await writeFile(join(folder, ".env"), "SECRET=1");
    await writeFile(join(dir, "secret.txt"), "no");
    const page: Page = {
      id: "p1",
      kind: "report",
      employeeId: "e1",
      turnId: "t1",
      title: "コマ一覧",
      createdAt: "2026-10-27T00:00:00.000Z",
      file: join(folder, "index.html"),
    };
    const html = await serveReport(page, "", "/api/company/employees/e1/talk");
    assert.equal(html.status, 200);
    const csp = html.headers?.["content-security-policy"] ?? "";
    const nonce = /script-src 'nonce-([^']+)'/u.exec(csp)?.[1] ?? "";
    assert.ok(nonce.length > 10, csp);
    assert.doesNotMatch(
      csp,
      /unsafe-inline'[^;]*script|script-src[^;]*unsafe/u,
    );
    assert.ok(String(html.body).includes(`<script nonce="${nonce}">`));
    assert.match(String(html.body), /data-openceo-answer/u);
    assert.match(String(html.body), /\/api\/company\/employees\/e1\/talk/u);
    assert.match(String(html.body), /OpenCEO に戻る/u);
    // Its own pictures are found whether or not the address ends in "/".
    assert.match(String(html.body), /<base href="\/report\/p1\/">/u);
    assert.match(csp, /base-uri 'self'/u);
    const image = await serveReport(page, "img/a.png", "");
    assert.equal(image.status, 200);
    assert.equal(image.type, "image/png");
    for (const bad of [
      "../secret.txt",
      "..%2Fsecret.txt",
      ".env",
      "img/../../secret.txt",
    ]) {
      assert.equal((await serveReport(page, bad, "")).status, 404, bad);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the buttons go before the end of the body, or at the end", () => {
  assert.match(
    withButtons("<body>x</body>", "n", "/p", "t"),
    /<script nonce="n">[\s\S]*<\/script>\n<\/body>/u,
  );
  assert.match(withButtons("x", "n", "/p", "t"), /^x\n<script/u);
});

/** An HTTPS GET to 127.0.0.1 that says it is addressed to `host`. */
function get(
  port: number,
  host: string,
  cookie: string,
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const asked = httpsRequest(
      {
        host: "127.0.0.1",
        port,
        path: "/hello?x=1",
        headers: { host, cookie },
        rejectUnauthorized: false,
      },
      (answer) => {
        let body = "";
        answer.setEncoding("utf8");
        answer.on("data", (chunk: string) => (body += chunk));
        answer.on("end", () =>
          resolve({ status: answer.statusCode ?? 0, body }),
        );
      },
    );
    asked.on("error", reject);
    asked.end();
  });
}

test("a screen on this PC is shown on the Wi-Fi, to a paired phone only (ADR 0095)", async () => {
  const screen: Server = createServer((incoming, outgoing) => {
    outgoing.end(`screen ${incoming.url ?? ""} ${incoming.headers.host ?? ""}`);
  });
  await new Promise<void>((resolve) => screen.listen(0, "127.0.0.1", resolve));
  const target = (screen.address() as { port: number }).port;
  const certificate = selfSignedCertificate({
    ips: ["127.0.0.1", "192.168.0.12"],
  });
  const fronts = new PreviewFronts({
    certificate: () => certificate,
    admit: async (cookie) => cookie.includes("openceo_device=good"),
    ports: [0],
    host: "127.0.0.1",
  });
  try {
    assert.equal(await listening(target), true);
    const lan = await fronts.lanPort(target);
    assert.equal(await fronts.lanPort(target), lan, "one front per screen");
    const shown = await get(
      lan,
      `192.168.0.12:${String(lan)}`,
      "openceo_device=good",
    );
    assert.equal(shown.status, 200);
    assert.equal(shown.body, `screen /hello?x=1 127.0.0.1:${String(target)}`);
    assert.equal(
      (await get(lan, `192.168.0.12:${String(lan)}`, "openceo_device=bad"))
        .status,
      403,
      "a phone that is not paired",
    );
    assert.equal(
      (await get(lan, `example.com:${String(lan)}`, "openceo_device=good"))
        .status,
      403,
      "an address that is not this machine's on the Wi-Fi",
    );
  } finally {
    fronts.close();
    screen.close();
  }
  assert.equal(await listening(target), false);
});
