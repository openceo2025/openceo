import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { prepareChildRoom } from "../scripts/lib/company-child.mjs";

function fixture() {
  const dataDir = mkdtempSync(path.join(tmpdir(), "openceo-combined-"));
  const calls = [];
  const ports = [];
  return {
    dataDir,
    calls,
    ports,
    options: {
      root: dataDir,
      dataDir,
      env: { DEEPSEEK_API_KEY: "offline-fixture" },
      run: (name) => calls.push(name),
      alive: () => false,
      portFree: async (port) => {
        ports.push(port);
        return true;
      },
    },
    clean: () => rmSync(dataDir, { recursive: true, force: true }),
  };
}

test("combined start prepares a missing child once, checking only child ports", async () => {
  const f = fixture();
  try {
    await prepareChildRoom(f.options);
    assert.deepEqual(f.calls, ["child-setup.mjs"]);
    assert.deepEqual(f.ports, [3100, 3543, 8888]);
    writeFileSync(path.join(f.dataDir, "child.json"), "{}");
    f.calls.length = 0;
    await prepareChildRoom(f.options);
    assert.deepEqual(f.calls, []);
  } finally {
    f.clean();
  }
});

test("missing credentials leave the current company and child untouched", async () => {
  const f = fixture();
  try {
    await assert.rejects(
      prepareChildRoom({ ...f.options, env: {} }),
      /DEEPSEEK_API_KEY/u,
    );
    assert.deepEqual(f.calls, []);
    assert.deepEqual(f.ports, []);
  } finally {
    f.clean();
  }
});

test("an existing verified child is stopped before preparing another one", async () => {
  const f = fixture();
  const identity = { pid: 123, fingerprint: "a".repeat(64) };
  try {
    writeFileSync(path.join(f.dataDir, "child.pid"), JSON.stringify(identity));
    await prepareChildRoom({
      ...f.options,
      alive: () => true,
      identify: () => identity,
    });
    assert.deepEqual(f.calls, ["child-stop.mjs", "child-setup.mjs"]);
  } finally {
    f.clean();
  }
});

test("PID reuse or legacy PID records never stop another program", async () => {
  const f = fixture();
  try {
    for (const saved of [123, { pid: 123, fingerprint: "b".repeat(64) }]) {
      writeFileSync(path.join(f.dataDir, "child.pid"), JSON.stringify(saved));
      await assert.rejects(
        prepareChildRoom({
          ...f.options,
          alive: () => true,
          identify: () => ({ pid: 123, fingerprint: "a".repeat(64) }),
        }),
        /確認できません/u,
      );
    }
    assert.deepEqual(f.calls, []);
    assert.deepEqual(f.ports, []);
  } finally {
    f.clean();
  }
});

test("a dead child record does not block startup or delete child data", async () => {
  const f = fixture();
  try {
    writeFileSync(path.join(f.dataDir, "child.pid"), "123");
    writeFileSync(path.join(f.dataDir, "child.json"), "{}");
    await prepareChildRoom(f.options);
    assert.deepEqual(f.calls, []);
    assert.equal(existsSync(path.join(f.dataDir, "child.json")), true);
  } finally {
    f.clean();
  }
});

test("setup failure aborts the combined launch", async () => {
  const f = fixture();
  try {
    await assert.rejects(
      prepareChildRoom({
        ...f.options,
        run: () => {
          throw new Error("setup failed");
        },
      }),
      /setup failed/u,
    );
  } finally {
    f.clean();
  }
});

test("an occupied child port aborts without setup or stopping unrelated programs", async () => {
  const f = fixture();
  try {
    await assert.rejects(
      prepareChildRoom({ ...f.options, portFree: async () => false }),
      /3100/u,
    );
    assert.deepEqual(f.calls, []);
  } finally {
    f.clean();
  }
});
