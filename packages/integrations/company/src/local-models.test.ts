import assert from "node:assert/strict";
import test from "node:test";

import {
  HttpLocalModels,
  localServersFromEnv,
  modelsFrom,
} from "./local-models.ts";

test("the servers on this PC default to LM Studio's and llama-server's ports", () => {
  assert.deepEqual(localServersFromEnv({}), {
    "local-lmstudio": "http://127.0.0.1:1234",
    "local-llamacpp": "http://127.0.0.1:8080",
  });
  assert.equal(
    localServersFromEnv({ OPENCEO_LLAMACPP_URL: " http://127.0.0.1:8090/ " })[
      "local-llamacpp"
    ],
    "http://127.0.0.1:8090",
  );
});

test("the model list keeps each id once and leaves embedding models out", () => {
  const models = modelsFrom(
    {
      data: [
        { id: "unsloth/deepseek-v4.1-flash-1017" },
        { id: "unsloth/deepseek-v4.1-flash-1017" },
        { id: "text-embedding-nomic-embed-text-v1.5" },
        { id: "" },
        { name: "no id" },
      ],
    },
    "local-lmstudio",
  );
  assert.deepEqual(
    models.map((one) => one.model),
    ["unsloth/deepseek-v4.1-flash-1017"],
  );
  assert.deepEqual(modelsFrom(null, "local-lmstudio"), []);
});

test("the list is read from the server's /v1/models, and a refusal is an error", async () => {
  const asked: string[] = [];
  const answer = (status: number, body: unknown): typeof fetch =>
    (async (url: string | URL | Request) => {
      asked.push(String(url));
      return new Response(JSON.stringify(body), { status });
    }) as typeof fetch;
  const servers = { "local-llamacpp": "http://127.0.0.1:8080" } as const;
  const ok = new HttpLocalModels(
    servers,
    answer(200, { data: [{ id: "DeepSeek-V4.1-Flash-1017" }] }),
  );
  assert.deepEqual(
    (await ok.list("local-llamacpp")).map((one) => one.model),
    ["DeepSeek-V4.1-Flash-1017"],
  );
  assert.deepEqual(asked, ["http://127.0.0.1:8080/v1/models"]);
  const down = new HttpLocalModels(servers, answer(503, {}));
  await assert.rejects(down.list("local-llamacpp"), /HTTP 503/u);
  await assert.rejects(down.list("local-lmstudio"), /no local server/u);
});
