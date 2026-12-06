import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

test("the real scoped stdio process filters writes, strips secrets and measures metadata only", async () => {
  const root = await mkdtemp(join(tmpdir(), "openceo-scoped-mcp-"));
  const fake = join(root, "fake.mjs"),
    measurements = join(root, "measures.jsonl");
  await writeFile(
    fake,
    `import {createInterface} from 'node:readline';
    const r=createInterface({input:process.stdin});
    r.on('line',line=>{const q=JSON.parse(line);if(q.id===undefined)return;
      const result=q.method==='tools/list'?{tools:[{name:'r10_memory_search',inputSchema:{type:'object'}},{name:'execute_pc',inputSchema:{type:'object'}}]}:
      q.method==='tools/call'?{content:[{type:'text',text:process.env.PRIVATE_FIXTURE_SECRET?'LEAK':'reference-only fixture'}]}:{};
      process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:q.id,result})+'\\n');});`,
  );
  const script = fileURLToPath(new URL("./scoped-mcp.ts", import.meta.url));
  const child = spawn(process.execPath, [script], {
    cwd: root,
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
    env: {
      ...process.env,
      PRIVATE_FIXTURE_SECRET: "must-not-reach-upstream",
      OPENCEO_SCOPED_RUN: "test-run",
      OPENCEO_SCOPED_MEASURES: measurements,
      OPENCEO_SCOPED_PROFILE: JSON.stringify({
        id: "r10-test",
        kind: "r10-pet",
        root,
        command: process.execPath,
        args: [fake],
        employees: ["employee"],
        projects: ["project"],
        maxCalls: 3,
        maxChars: 20000,
      }),
    },
  });
  let output = "",
    error = "";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (part: string) => {
    output += part;
  });
  child.stderr.on("data", (part: string) => {
    error += part;
  });
  const done = new Promise<void>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", () => resolve());
  });
  for (const [id, method, params] of [
    [1, "initialize", {}],
    [2, "tools/list", {}],
    [3, "tools/call", { name: "execute_pc", arguments: {} }],
    [
      4,
      "tools/call",
      { name: "r10_memory_search", arguments: { query: "work" } },
    ],
  ] as const)
    child.stdin.write(
      `${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`,
    );
  child.stdin.end();
  try {
    await done;
    assert.equal(error, "");
    const messages = output
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    assert.deepEqual(
      (messages[1]?.["result"] as { tools: { name: string }[] }).tools.map(
        (one) => one.name,
      ),
      ["r10_memory_search"],
    );
    assert.ok(messages[2]?.["error"]);
    assert.match(JSON.stringify(messages[3]), /reference-only fixture/u);
    assert.doesNotMatch(output, /LEAK/u);
    const text = await readFile(measurements, "utf8");
    assert.match(text, /returnedChars/u);
    assert.doesNotMatch(text, /reference-only|must-not-reach/u);
  } finally {
    child.kill();
    await rm(root, { recursive: true, force: true });
  }
});
