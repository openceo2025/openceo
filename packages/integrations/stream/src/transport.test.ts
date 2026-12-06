import assert from "node:assert/strict";
import { test } from "node:test";

import { FetchStreamTransport } from "./transport.ts";
import type { StreamTarget } from "./transport.ts";

/**
 * The one place the browser touches the network.
 *
 * No socket is opened here. `fetch` is injected, so what these fix is what the
 * transport asks for and how it reads the answer — which is the part that can
 * be wrong in a way a running server would not reveal (INV-018).
 */

const TARGET: StreamTarget = {
  companyId: "company-demo-0001",
  projectId: "project-demo-0001",
  aggregateType: "run",
  aggregateId: "run_demo_0001",
  consumerId: "office-demo-0001",
};

/** A fetch that answers with a body built from the given chunks. */
function answering(
  chunks: readonly (string | Uint8Array)[],
  init: { status?: number } = {},
): { fetch: typeof globalThis.fetch; calls: Request[] } {
  const calls: Request[] = [];
  const encoder = new TextEncoder();
  const fetch = (async (input: unknown, options: unknown) => {
    calls.push(new Request(String(input), options as RequestInit));
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) {
          controller.enqueue(
            typeof chunk === "string" ? encoder.encode(chunk) : chunk,
          );
        }
        controller.close();
      },
    });
    return new Response(body, { status: init.status ?? 200 });
  }) as unknown as typeof globalThis.fetch;
  return { fetch, calls };
}

async function collect(
  chunks: readonly (string | Uint8Array)[],
): Promise<string[]> {
  const { fetch } = answering(chunks);
  const transport = new FetchStreamTransport({
    endpoint: "https://control.example",
    fetch,
  });
  const opened = await transport.open(TARGET);
  assert.equal(opened.kind, "opened");
  if (opened.kind !== "opened") return [];
  const lines: string[] = [];
  for await (const line of opened.connection.lines()) lines.push(line);
  return lines;
}

test("the target is asked for by name, all five parts of it", async () => {
  const { fetch, calls } = answering([]);
  const transport = new FetchStreamTransport({
    endpoint: "https://control.example/",
    fetch,
  });
  await transport.open(TARGET);

  const url = new URL(calls[0]?.url ?? "");
  assert.equal(url.pathname, "/v1/events");
  assert.equal(url.searchParams.get("companyId"), TARGET.companyId);
  assert.equal(url.searchParams.get("projectId"), TARGET.projectId);
  assert.equal(url.searchParams.get("aggregateType"), TARGET.aggregateType);
  assert.equal(url.searchParams.get("aggregateId"), TARGET.aggregateId);
  assert.equal(url.searchParams.get("consumerId"), TARGET.consumerId);
});

test("a credential travels in a header and never in the query", async () => {
  // Every proxy between here and the server logs the query string.
  const { fetch, calls } = answering([]);
  const transport = new FetchStreamTransport({
    endpoint: "https://control.example",
    headers: { "x-openceo-actor": "user-demo-0001" },
    fetch,
  });
  await transport.open(TARGET);

  const request = calls[0];
  assert.ok(request);
  assert.equal(request.headers.get("x-openceo-actor"), "user-demo-0001");
  assert.ok(
    !request.url.includes("user-demo-0001"),
    "the actor must not appear in the URL",
  );
});

test("lines are split on newlines, whatever the chunks were", async () => {
  const lines = await collect(['{"kind":"heart', 'beat"}\n{"kind":"x"}\n']);
  assert.deepEqual(lines, ['{"kind":"heartbeat"}', '{"kind":"x"}']);
});

test("a character split across two chunks survives", async () => {
  // A chunk boundary lands anywhere, including the middle of a multi-byte
  // character. Decoding per chunk would turn 承 into two replacement marks.
  const encoded = new TextEncoder().encode('{"note":"承認"}\n');
  const cut = 12;
  const lines = await collect([encoded.slice(0, cut), encoded.slice(cut)]);
  assert.deepEqual(lines, ['{"note":"承認"}']);
});

test("half a line at the end is not half a fact", async () => {
  const lines = await collect(['{"kind":"heartbeat"}\n{"kind":"trun']);
  assert.deepEqual(lines, ['{"kind":"heartbeat"}']);
});

test("a refusal is a code, not an exception", async () => {
  const { fetch } = answering([], { status: 401 });
  const transport = new FetchStreamTransport({
    endpoint: "https://control.example",
    fetch,
  });
  assert.deepEqual(await transport.open(TARGET), {
    kind: "failed",
    reason: "NOT_AUTHORIZED",
  });
});

test("a server error is distinguishable from a refusal", async () => {
  const { fetch } = answering([], { status: 503 });
  const transport = new FetchStreamTransport({
    endpoint: "https://control.example",
    fetch,
  });
  assert.deepEqual(await transport.open(TARGET), {
    kind: "failed",
    reason: "STREAM_UNAVAILABLE",
  });
});

test("a fetch that throws does not carry the URL back out", async () => {
  const fetch = (async () => {
    throw new Error("getaddrinfo ENOTFOUND control.example private-token-1234");
  }) as unknown as typeof globalThis.fetch;
  const transport = new FetchStreamTransport({
    endpoint: "https://control.example",
    fetch,
  });
  const result = await transport.open(TARGET);
  assert.deepEqual(result, { kind: "failed", reason: "CONNECTION_LOST" });
  assert.ok(
    !JSON.stringify(result).includes("private-token"),
    "provider text is not a value this adapter passes on (INV-008)",
  );
});

test("it refuses to exist in a runtime with no fetch", () => {
  // A constructor that succeeds and fails on first use has already told the
  // caller it works. The global is put back whatever happens.
  const held = globalThis.fetch;
  Reflect.deleteProperty(globalThis, "fetch");
  try {
    assert.throws(
      () => new FetchStreamTransport({ endpoint: "https://control.example" }),
      /fetch/,
    );
  } finally {
    globalThis.fetch = held;
  }
});

test("fetch is called with the global as its receiver", () => {
  // A browser's `fetch` throws "Illegal invocation" for any other receiver.
  // Held as a class field and called as a method, an unbound one fails on
  // every attempt and the client reports it as a lost connection — a server
  // that is answering perfectly, and an office that never connects.
  const receivers: unknown[] = [];
  const held = globalThis.fetch;
  const recording = function (this: unknown) {
    receivers.push(this);
    return Promise.resolve(new Response(null, { status: 503 }));
  } as unknown as typeof globalThis.fetch;
  globalThis.fetch = recording;
  try {
    const transport = new FetchStreamTransport({
      endpoint: "https://control.example",
    });
    void transport.open(TARGET);
  } finally {
    globalThis.fetch = held;
  }
  assert.deepEqual(receivers, [globalThis]);
});
