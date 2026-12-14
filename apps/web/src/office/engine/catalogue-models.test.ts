import assert from "node:assert/strict";
import { test } from "node:test";

import type { ModelChoices } from "@openceo/integration-company";

import {
  MODELS,
  modelOrder,
  modelReference,
  type ModelShelf,
} from "./catalogue.ts";
import { screenOf, type OfficeFacts, type Row, type Where } from "./screens.ts";

/**
 * The 図鑑's AIモデル (ADR 0158).
 *
 * They are built from the same lists the model pickers offer, read from the
 * bridge, and never from names written in the repository. These ask the pure
 * screen builder what it shows for a given shelf, so they need no office.
 */

const BASE: OfficeFacts = {
  company: "OpenCEO",
  day: 1,
  credits: 0,
  artifacts: 0,
  events: 0,
  activities: {},
  load: {},
  staff: [],
};

/** What the bridge listed, shaped as the company service returns it. */
const LISTED: readonly ModelChoices[] = [
  {
    agency: "anthropic-plan",
    options: [
      { model: "", label: "既定のモデル" },
      {
        model: "claude-fable-5-2",
        label: "Claude Fable 5.2",
        efforts: ["high"],
      },
      {
        model: "claude-opus-5-5",
        label: "Claude Opus 5.5",
        efforts: ["low", "max"],
      },
    ],
    detail: "",
  },
  {
    agency: "anthropic-api",
    options: [
      { model: "", label: "既定のモデル" },
      {
        model: "claude-opus-5-5",
        label: "Claude Opus 5.5",
        efforts: ["low", "max"],
      },
      { model: "claude-haiku-5-5", label: "Claude Haiku 5.5", efforts: [] },
      {
        model: "claude-haiku-4-5-20251001",
        label: "Claude Haiku 4.5 (2025-10-01)",
        efforts: [],
      },
    ],
    detail: "",
  },
  {
    agency: "openai-api",
    options: [
      { model: "", label: "既定（gpt-6.3-astra）" },
      { model: "gpt-6.3-astra", label: "GPT-6.3-Astra", efforts: ["ultra"] },
    ],
    detail: "",
    defaultModel: "gpt-6.3-astra",
  },
  {
    agency: "glm-api",
    options: [{ model: "", label: "既定のモデル" }],
    detail: "",
  },
];

const ready: ModelShelf = { state: "ready", agencies: LISTED };

const show = (at: Where, models?: ModelShelf) =>
  screenOf(at, models ? { ...BASE, models } : BASE);

const sheet = (agency: string, model: string, models: ModelShelf = ready) =>
  show({ id: "entry", ref: modelReference(agency, model) }, models);

const valueOf = (rows: readonly Row[], label: string) =>
  rows.find((row) => row.label === label);

const prose = (rows: readonly Row[]) =>
  rows.map((row) => String(row.text ?? "")).join("\n");

test("the AIモデル are the agencies and models the bridge listed, in its order", () => {
  const category = show({ id: "category", category: MODELS }, ready);
  assert.deepEqual(
    category.rows.filter((row) => row.into).map((row) => row.label),
    [
      "Anthropic（月額プラン）",
      "Anthropic（API）",
      "OpenAI（API）",
      "GLM（API）",
    ],
  );
  assert.equal(valueOf(category.rows, "GLM（API）")?.value, "一覧なし");

  const plan = show(
    { id: "provider", category: MODELS, provider: "anthropic-plan" },
    ready,
  );
  // "Use the default" is a choice in the picker, not a model in the 図鑑.
  assert.deepEqual(
    plan.rows.filter((row) => row.into).map((row) => row.label),
    ["Claude Fable 5.2", "Claude Opus 5.5"],
  );

  // Paging walks the bridge's models, across agencies, and nothing else.
  assert.deepEqual(modelOrder(ready), [
    "models/anthropic-plan/claude-fable-5-2",
    "models/anthropic-plan/claude-opus-5-5",
    "models/anthropic-api/claude-opus-5-5",
    "models/anthropic-api/claude-haiku-5-5",
    "models/anthropic-api/claude-haiku-4-5-20251001",
    "models/openai-api/gpt-6.3-astra",
  ]);

  const fable = sheet("anthropic-plan", "claude-fable-5-2");
  assert.equal(fable.title, "Anthropic（月額プラン）／Claude Fable 5.2");
  assert.equal(valueOf(fable.rows, "モデルID")?.value, "claude-fable-5-2");
  assert.equal(fable.counter, "1 / 6");
  assert.equal(
    fable.rows.some((row) => row.bar !== undefined),
    false,
    "no made-up ratings",
  );
});

test("a model the rate card prices shows that price, with where it came from", () => {
  const opus = sheet("anthropic-api", "claude-opus-5-5");
  assert.match(
    String(valueOf(opus.rows, "料金")?.value),
    /入力 \$4・出力 \$20/u,
  );
  assert.match(
    String(valueOf(opus.rows, "料金")?.value),
    /キャッシュ読み \$0\.20/u,
  );
  assert.equal(valueOf(opus.rows, "料金")?.soft, undefined);
  assert.match(
    String(valueOf(opus.rows, "料金の出典")?.value),
    /^https:\/\/.+（\d{4}-\d{2}-\d{2} 確認）$/u,
  );
});

test("a listed model with no price says 料金未登録, never a near model's price", () => {
  for (const [agency, model] of [
    ["anthropic-api", "claude-haiku-5-5"],
    // The card has claude-haiku-4-5; the bridge names it with its date.
    ["anthropic-api", "claude-haiku-4-5-20251001"],
    ["openai-api", "gpt-6.3-astra"],
  ] as const) {
    const price = valueOf(sheet(agency, model).rows, "料金");
    assert.equal(price?.value, "料金未登録", `${model} borrowed a price`);
    assert.equal(price?.soft, true);
  }
  // A plan's models are not priced per token at all.
  assert.equal(
    valueOf(sheet("anthropic-plan", "claude-opus-5-5").rows, "料金")?.value,
    "月額プランの枠で使う（トークンごとの請求なし）",
  );
  assert.match(
    prose(sheet("openai-api", "gpt-6.3-astra").rows),
    /既定のモデル/u,
  );
});

test("with the bridge down, no model is named and the 図鑑 says it cannot list them", () => {
  const down: ModelShelf = {
    state: "ready",
    agencies: LISTED.map((one) => ({
      agency: one.agency,
      options: [{ model: "", label: "既定のモデル" }],
      detail:
        "モデルの一覧を読めるのは、Mind Atlas のブリッジが動いているときだけです。",
    })),
  };
  const root = show({ id: "catalogue" }, down);
  assert.equal(valueOf(root.rows, "AIモデル")?.value, "0 件");
  const category = show({ id: "category", category: MODELS }, down);
  assert.match(prose(category.rows), /いまは一覧を取れません/u);
  const provider = show(
    { id: "provider", category: MODELS, provider: "anthropic-api" },
    down,
  );
  assert.equal(provider.rows.filter((row) => row.into).length, 0);
  assert.match(prose(provider.rows), /いまは一覧を取れません（.*ブリッジ/u);
  // A sheet kept from before the bridge went down shows nothing stale.
  assert.match(
    prose(sheet("anthropic-api", "claude-opus-5-5", down).rows),
    /いまは一覧を取れません/u,
  );
});

test("while reading, after a failed read, and with no company, it says so", () => {
  const loading = show(
    { id: "category", category: MODELS },
    { state: "loading" },
  );
  assert.match(prose(loading.rows), /読んでいます/u);

  const failed = show(
    { id: "category", category: MODELS },
    { state: "failed", detail: "OpenCEO のサーバーに届きません。" },
  );
  assert.match(
    prose(failed.rows),
    /いまは一覧を取れません（OpenCEO のサーバーに届きません。）/u,
  );

  const none = show({ id: "category", category: MODELS });
  assert.equal(none.rows.filter((row) => row.into).length, 0);
  assert.match(prose(none.rows), /いまは一覧を取れません/u);
});

test("somebody's model opens its sheet when the bridge lists it under their agency", () => {
  const person = {
    id: "e1",
    name: "ハル",
    role: "エンジニア",
    palette: { skin: "#000000", hair: "#000000", shirt: "#000000" },
    row: 0,
    lines: null,
    said: -1,
    model: "claude-opus-5-5",
    agency: "anthropic-api",
    effort: null,
    x: 0,
    y: 0,
    face: "down" as const,
  };
  const facts: OfficeFacts = { ...BASE, staff: [person], models: ready };
  const row = valueOf(
    screenOf({ id: "person", who: "e1" }, facts).rows,
    "使用モデル",
  );
  assert.equal(row?.value, "Claude Opus 5.5");
  assert.deepEqual(row?.into, {
    id: "entry",
    ref: "models/anthropic-api/claude-opus-5-5",
  });
  const unlisted = valueOf(
    screenOf({ id: "person", who: "e1" }, { ...facts, models: undefined }).rows,
    "使用モデル",
  );
  assert.equal(unlisted?.value, "claude-opus-5-5");
  assert.equal(unlisted?.into, undefined);
});
