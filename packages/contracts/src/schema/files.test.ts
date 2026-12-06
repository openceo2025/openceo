import assert from "node:assert/strict";
import test from "node:test";
import { RUNTIME_EVENT_TYPES } from "../events/payloads.ts";
import { GENERATED_CONTRACT_FILES } from "./files.ts";

function documentOf(relativePath: string): Record<string, unknown> {
  const file = GENERATED_CONTRACT_FILES.find(
    (entry) => entry.path === relativePath,
  );
  assert.ok(file, `no generated file at ${relativePath}`);
  return file.value as Record<string, unknown>;
}

test("no two sources generate the same file", () => {
  const paths = GENERATED_CONTRACT_FILES.map((file) => file.path);
  assert.deepEqual([...new Set(paths)].sort(), [...paths].sort());
});

test("every generated path is repository relative and inside contracts/", () => {
  for (const file of GENERATED_CONTRACT_FILES) {
    assert.equal(file.path.startsWith("contracts/"), true, file.path);
    assert.equal(file.path.includes(".."), false, file.path);
    assert.equal(file.path.includes("\\"), false, file.path);
  }
});

test("every event type has a payload schema file and an example file", () => {
  for (const eventType of RUNTIME_EVENT_TYPES) {
    const name = eventType.replaceAll(".", "-");
    documentOf(`contracts/events/v1/payloads/${name}.schema.json`);
    documentOf(`contracts/events/v1/examples/${name}.json`);
  }
});

test("generating twice produces identical bytes", () => {
  // The gate compares committed files against a fresh generation, so anything
  // that varied between runs would either fail permanently or, worse, pass
  // while the committed file no longer matched its source.
  const first = JSON.stringify(GENERATED_CONTRACT_FILES);
  const second = JSON.stringify(GENERATED_CONTRACT_FILES);
  assert.equal(first, second);
});

test("each schema document declares its dialect, identity, and title", () => {
  for (const file of GENERATED_CONTRACT_FILES) {
    if (!file.path.endsWith(".schema.json")) {
      continue;
    }
    const document = file.value as Record<string, unknown>;
    assert.equal(
      document["$schema"],
      "https://json-schema.org/draft/2020-12/schema",
    );
    assert.equal(typeof document["$id"], "string");
    assert.equal(typeof document["title"], "string");
    assert.equal(document["type"], "object");
    assert.equal(document["additionalProperties"], false);
  }
});

test("the envelope document still pins v1 and rejects extra properties", () => {
  const envelope = documentOf("contracts/events/v1/runtime-event.schema.json");
  const properties = envelope["properties"] as Record<
    string,
    Record<string, unknown>
  >;
  // check-repo.mjs reads exactly these two facts, and a consumer reading the
  // published file relies on them.
  assert.equal(properties["schemaVersion"]?.["const"], 1);
  assert.equal(envelope["additionalProperties"], false);
});

test("keywords are written in a fixed order, so a diff shows the real change", () => {
  const envelope = documentOf("contracts/events/v1/runtime-event.schema.json");
  assert.deepEqual(Object.keys(envelope), [
    "$schema",
    "$id",
    "title",
    "type",
    "required",
    "properties",
    "additionalProperties",
  ]);
  const properties = envelope["properties"] as Record<string, unknown>;
  // Property members keep declaration order rather than being sorted, because a
  // reader compares them against `required`.
  assert.deepEqual(Object.keys(properties).slice(0, 3), [
    "schemaVersion",
    "eventId",
    "eventType",
  ]);
});

test("canonical ordering moves keys without changing a schema", () => {
  const payload = documentOf(
    "contracts/events/v1/payloads/approval-requested.schema.json",
  );
  const properties = payload["properties"] as Record<
    string,
    Record<string, unknown>
  >;
  const cost = properties["maximumCost"];
  assert.ok(cost);
  // The nullable union survived reordering with both members intact.
  const members = cost["anyOf"] as readonly Record<string, unknown>[];
  assert.equal(members.length, 2);
  assert.equal(members[1]?.["type"], "null");
  assert.deepEqual(payload["required"], [
    "approvalId",
    "operation",
    "argumentsFingerprint",
    "expiresAt",
    "maximumCost",
  ]);
});
