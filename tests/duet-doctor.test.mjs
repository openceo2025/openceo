import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import test from "node:test";
import { compatible, diagnose } from "../scripts/lib/duet-doctor.mjs";

const schema = () => {
  const str = { type: "string" };
  const shape = (method, properties) => ({
    properties: { method: { enum: [method] }, params: { properties } },
  });
  return {
    oneOf: [
      shape("thread/start", {
        ephemeral: { type: ["boolean", "null"] },
        sandbox: {
          anyOf: [{ $ref: "#/definitions/SandboxMode" }, { type: "null" }],
        },
      }),
      shape("mcpServerStatus/list", { threadId: str, cursor: str }),
      shape("mcpServer/tool/call", {
        threadId: str,
        server: str,
        tool: str,
        arguments: true,
      }),
    ],
    definitions: { SandboxMode: { enum: ["read-only"] } },
  };
};
test("doctor rejects missing schema, unknown isolation and missing thread binding", () => {
  assert.ok(compatible(schema()));
  for (const key of ["ephemeral", "sandbox", "threadId", "arguments"]) {
    const s = schema();
    for (const x of s.oneOf) delete x.properties.params.properties[key];
    assert.ok(!compatible(s));
  }
  assert.ok(!compatible({}));
});
const available = {
  name: "cua_repl",
  tools: {
    js: {
      name: "js",
      inputSchema: {
        type: "object",
        required: ["code", "title"],
        properties: {
          code: { type: "string" },
          title: { type: "string" },
          timeout_ms: { type: "integer" },
        },
      },
    },
  },
};
const replies = [
  { userAgent: "private" },
  {
    thread: { id: "private", ephemeral: true, path: null },
    sandbox: { type: "readOnly" },
  },
  { data: [{ name: "other" }], nextCursor: "private" },
  { data: [available], nextCursor: null },
  { isError: false, content: [{ type: "text", text: "private" }] },
];
async function fake(index = -1, override = null) {
  const sent = [],
    child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      exitCode: null,
      killed: false,
      kill() {
        this.killed = true;
      },
    });
  child.stdin.on("data", (line) => {
    const req = JSON.parse(line.toString());
    sent.push(req);
    if (!req.id) return;
    globalThis.queueMicrotask(() => {
      const m =
        req.id === index
          ? override
          : { id: req.id, result: replies[req.id - 1] };
      if (m === null) return;
      const text = JSON.stringify(m) + "\n";
      child.stdout.write(text.slice(0, 3));
      child.stdout.write(text.slice(3));
    });
  });
  const result = await diagnose(
    child,
    index === 1 && override === null ? 10 : 2000,
  );
  assert.ok(child.killed);
  assert.ok(!result.includes("private"));
  return { result, sent };
}
test("isolated fake CLI sees no turn, one fixed state call and no raw output", async () => {
  const { sent, result } = await fake();
  assert.equal(result, "probe-ok");
  assert.deepEqual(
    sent.map((x) => x.method),
    [
      "initialize",
      "initialized",
      "thread/start",
      "mcpServerStatus/list",
      "mcpServerStatus/list",
      "mcpServer/tool/call",
    ],
  );
  assert.deepEqual(sent[2].params, { ephemeral: true, sandbox: "read-only" });
  const p = sent.at(-1).params;
  assert.equal(p.server, "cua_repl");
  assert.equal(p.tool, "js");
  assert.equal(p.arguments.code, "await cua.getState({emit:false});");
  assert.equal(sent[4].params.threadId, p.threadId);
});
test("doctor never approves requests or probes when discovery is incomplete", async () => {
  for (const [id, reply, reason] of [
    [1, null, "timeout"],
    [
      2,
      {
        id: 2,
        result: {
          thread: { id: "private" },
          sandbox: { type: "workspaceWrite" },
        },
      },
      "isolation-unconfirmed",
    ],
    [
      3,
      { id: 99, method: "item/tool/requestUserInput", params: {} },
      "interaction-required",
    ],
    [
      3,
      { id: 3, error: { code: -32601, message: "private" } },
      "unsupported-method",
    ],
    [4, { id: 4, result: { data: [] } }, "not-advertised"],
    [
      4,
      { id: 4, result: { data: [{ name: "cua_repl", tools: {} }] } },
      "tool-schema-mismatch",
    ],
    [
      4,
      { id: 4, result: { data: [], nextCursor: "private" } },
      "invalid-response",
    ],
    [5, { id: 5, result: { isError: true, content: [] } }, "tool-unknown"],
    [5, { id: 5, result: { content: [] } }, "tool-result-unconfirmed"],
    [5, { id: 33, method: "approval", params: {} }, "interaction-required"],
  ]) {
    const { sent, result } = await fake(id, reply);
    assert.equal(result, reason);
    assert.equal(sent.at(-1).id, id);
  }
});

test("one failed probe yields only a fixed local hint and never retries", async () => {
  for (const [hint, text] of [
    ["tool-approval-required", "requires user approval"],
    ["tool-permission-denied", "Permission denied"],
    ["tool-policy", "blocked by policy"],
    ["tool-context", "Tool requires an active turn context"],
    ["tool-context", "No current thread"],
    ["tool-transport", "MCP transport closed"],
    ["tool-browser-unavailable", "Browser extension is not connected"],
    ["tool-initialization", "REPL not initialized"],
    ["tool-code-format", "SyntaxError: unexpected token"],
    ["tool-timeout", "operation timed out"],
    ["tool-unknown", "other problem"],
    ["tool-unknown", "thread browser approval timeout policy"],
    ["tool-unknown", "transport closed and no active turn"],
    ["tool-policy", "timed out: prohibited action blocked by policy"],
  ]) {
    const content = [
      { type: "image", text: "access denied" },
      { type: "text", text: text + " private /synthetic/never-output" },
    ];
    const { result, sent } = await fake(5, {
      id: 5,
      result: {
        isError: true,
        content,
        structuredContent: { message: "policy violation" },
      },
    });
    assert.equal(result, hint);
    assert.equal(sent.length, 6);
    assert.equal(sent.at(-1).method, "mcpServer/tool/call");
  }
});
test("structured protocol errors and elicitation take precedence over text", async () => {
  const result = {
    isError: true,
    content: [{ type: "text", text: "no active turn" }],
  };
  for (const [code, label] of [
    [-32602, "rpc-invalid-params"],
    [-32601, "unsupported-method"],
    [-32603, "rpc-internal-error"],
    [-32000, "request-denied-or-failed"],
  ]) {
    const r = await fake(5, {
      id: 5,
      error: { code, message: "private permission denied" },
      result,
    });
    assert.equal(r.result, label);
  }
  assert.equal(
    (await fake(5, { method: "elicitation/create", id: 90, result })).result,
    "interaction-required",
  );
  for (const content of [
    null,
    [{ type: "text", text: 123 }],
    [{ type: "text", text: "permission denied" + "x".repeat(9000) }],
    Array(33).fill({ type: "text", text: "permission denied" }),
  ]) {
    assert.equal(
      (await fake(5, { id: 5, result: { isError: true, content } })).result,
      "tool-unknown",
    );
  }
});
