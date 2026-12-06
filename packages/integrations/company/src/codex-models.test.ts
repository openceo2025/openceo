import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { codexModels } from "./codex-models.ts";
import { HttpBridge } from "./bridge.ts";

test("the CLI cache lists public models only, with their exact IDs and efforts", async () => {
  const dir = await mkdtemp(join(tmpdir(), "codex-catalog-"));
  const file = join(dir, "models_cache.json");
  try {
    const model = (slug: string, visibility = "list") => ({
      slug,
      visibility,
      display_name: slug,
      supported_reasoning_levels: [{ effort: "low" }, { effort: "xhigh" }],
    });
    await writeFile(
      file,
      JSON.stringify({
        models: [
          model("gpt-6.2-sol"),
          model("gpt-6.2-astra"),
          model("gpt-6.1-sol"),
          model("codex-auto-review", "hide"),
          model("gpt-reserve", "hide"),
          model("internal", "internal"),
          model("bad/id"),
          null,
        ],
      }),
    );
    const models = await codexModels(file);
    assert.deepEqual(
      models?.map((one) => one.model),
      ["gpt-6.2-sol", "gpt-6.2-astra", "gpt-6.1-sol"],
    );
    assert.deepEqual(models?.[0]?.efforts, ["low", "xhigh"]);
    await writeFile(file, "{}");
    assert.equal(await codexModels(file), null);
    await writeFile(file, "broken");
    assert.equal(await codexModels(file), null);
    assert.equal(await codexModels(join(dir, "missing")), null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a newer CLI catalog replaces stale Bridge Codex choices but preserves other providers", async () => {
  const original = globalThis.fetch;
  const restore = () => {
    globalThis.fetch = original;
  };
  globalThis.fetch = async (url) =>
    Response.json(
      String(url).endsWith("/api/agent-capabilities")
        ? {
            providers: [
              {
                provider: "codex",
                available: true,
                models: [
                  {
                    model: "gpt-6.2-sol",
                    displayName: "GPT-6.2 Sol",
                    supportedEfforts: ["high"],
                    isDefault: true,
                  },
                  { model: "gpt-reserve", hidden: true },
                ],
              },
            ],
          }
        : {
            models: [{ model: "old" }],
            defaultModel: "gpt-6.1-sol",
            claudeSubscriptionModels: {
              options: [{ model: "claude-opus-5-5" }],
            },
          },
    );
  try {
    const latest = [
      {
        model: "gpt-6.2-sol",
        label: "GPT-6.2 Sol",
        vendor: "openai",
        efforts: ["high"],
      },
    ];
    const bridge = new HttpBridge("http://127.0.0.1:8787", async () => latest);
    const options = await bridge.modelOptions();
    assert.deepEqual(options.codex, latest);
    assert.equal(options.codexDefault, "gpt-6.2-sol");
    assert.equal(options.claudePlan[0]?.model, "claude-opus-5-5");
    assert.equal(
      (
        await new HttpBridge(
          "http://127.0.0.1:8787",
          async () => null,
        ).modelOptions()
      ).codex[0]?.model,
      "gpt-6.2-sol",
    );
    assert.deepEqual(
      (
        await new HttpBridge(
          "http://127.0.0.1:8787",
          async () => [],
        ).modelOptions()
      ).codex,
      [],
    );
    const cacheOnly = new HttpBridge("http://127.0.0.1:8787", async () => [
      {
        model: "gpt-6.2-astra",
        label: "Astra",
        vendor: "openai",
        efforts: [],
      },
    ]);
    const unavailable = await cacheOnly.modelOptions();
    assert.deepEqual(unavailable.codex, []);
    assert.equal(unavailable.codexDefault, "");
  } finally {
    restore();
  }
});
