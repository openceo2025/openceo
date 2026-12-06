import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DeviceRegistry } from "./devices.ts";

const directory = mkdtempSync(join(tmpdir(), "publication-owner-"));
process.env["OPENCEO_DATA_DIR"] = directory;
const registry = new DeviceRegistry(directory);
const paired = await registry.pair(
  registry.startPairing().code,
  "synthetic existing owner phone",
);
assert.ok(paired.ok);
const { publicationOwner, deviceRegistry } = await import("./server.ts");

test("publication requires an existing authenticated owner, never loopback or employee assertions", async () => {
  try {
    for (const headers of [
      {},
      { authorization: "Bearer employee-token" },
      { cookie: "openceo_device=forged" },
    ]) {
      await assert.rejects(
        publicationOwner(new Request("http://localhost:3000", { headers })),
        /確認済み端末/u,
      );
    }
    assert.equal(
      await publicationOwner(
        new Request("http://localhost:3000", {
          headers: { cookie: `openceo_device=${paired.token}` },
        }),
      ),
      paired.device.id,
    );
    const late = await deviceRegistry().pair(
      deviceRegistry().startPairing().code,
      "late self-paired local process",
    );
    assert.ok(late.ok);
    await assert.rejects(
      publicationOwner(
        new Request("http://localhost:3000", {
          headers: { cookie: `openceo_device=${late.token}` },
        }),
      ),
      /確認済み端末/u,
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
