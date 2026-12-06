import assert from "node:assert/strict";
import test from "node:test";

import { partsOf, shapeOf } from "./reply.ts";

test("the first line is the head, and a long rest is folded (ADR 0095)", () => {
  const shape = shapeOf(
    "直しました。テストは全部通っています。\n\n変えたこと\n- a\n- b",
  );
  assert.equal(shape.head, "直しました。テストは全部通っています。");
  assert.equal(shape.body, "変えたこと\n- a\n- b");
  assert.equal(shape.fold, true);
  assert.deepEqual(shape.choices, []);
});

test("a short reply is not folded", () => {
  assert.deepEqual(shapeOf("はい、社長。"), {
    head: "はい、社長。",
    body: "",
    choices: [],
    fold: false,
  });
  assert.equal(shapeOf("終わりました。\n明日また見ます。").fold, false);
});

test("a choices block becomes buttons and leaves the text", () => {
  const shape = shapeOf(
    "X に出してよいですか？\n本文は下のとおりです。\n\n```choices\nはい\nいいえ\n- 直してから\n```\n",
  );
  assert.equal(shape.head, "X に出してよいですか？");
  assert.deepEqual(shape.choices, ["はい", "いいえ", "直してから"]);
  assert.doesNotMatch(shape.body, /choices|はい/u);
});

test("a block that is not choices is kept as it is", () => {
  const long = `決めてください。\n\n\`\`\`choices\n${"あ".repeat(60)}\n\`\`\``;
  assert.deepEqual(shapeOf(long).choices, []);
  assert.match(shapeOf(long).body, /```choices/u);
  const many = "決めてください。\n```choices\n1\n2\n3\n4\n5\n```";
  assert.deepEqual(shapeOf(many).choices, []);
});

test("the head's own markdown marks are not shown", () => {
  assert.equal(shapeOf("## 結論\nくわしく").head, "結論");
  assert.equal(shapeOf("**通りました**\nくわしく").head, "通りました");
});

test("a reply that starts with a block to copy has no head", () => {
  const shape = shapeOf("```\nnpm test\n```\nこれを貼ってください。");
  assert.equal(shape.head, "");
  assert.match(shape.body, /npm test/u);
});

test("``` blocks are pieces to copy, between the text", () => {
  assert.deepEqual(partsOf("前\n```ts\nconst a = 1;\n```\n後"), [
    { kind: "text", text: "前\n" },
    { kind: "code", lang: "ts", text: "const a = 1;" },
    { kind: "text", text: "\n後" },
  ]);
  assert.deepEqual(partsOf("```\nまだ閉じていない"), [
    { kind: "code", lang: "", text: "まだ閉じていない" },
  ]);
  assert.deepEqual(partsOf("ふつうの文"), [
    { kind: "text", text: "ふつうの文" },
  ]);
});
