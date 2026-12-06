import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readJson } from "../scripts/lib/backlog.mjs";
import {
  validateCommandEnvelope,
  validateRuntimeEvent,
} from "../scripts/lib/contracts.mjs";
import { CONTRACT_SCHEMA_VERSIONS } from "../packages/contracts/src/schema-version.ts";

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

const runtimeEvent = readJson(
  path.join(
    repositoryRoot,
    "contracts",
    "events",
    "v1",
    "examples",
    "file-written.json",
  ),
);
const command = readJson(
  path.join(
    repositoryRoot,
    "contracts",
    "commands",
    "v1",
    "examples",
    "start-work-item.json",
  ),
);

test("the published schemas and @openceo/contracts agree on the wire version", () => {
  const schemas = {
    runtimeEvent: readJson(
      path.join(
        repositoryRoot,
        "contracts",
        "events",
        "v1",
        "runtime-event.schema.json",
      ),
    ),
    commandEnvelope: readJson(
      path.join(
        repositoryRoot,
        "contracts",
        "commands",
        "v1",
        "command-envelope.schema.json",
      ),
    ),
    commandResult: readJson(
      path.join(
        repositoryRoot,
        "contracts",
        "commands",
        "v1",
        "command-result.schema.json",
      ),
    ),
  };

  for (const [contract, schema] of Object.entries(schemas)) {
    const declared = CONTRACT_SCHEMA_VERSIONS[contract];
    assert.ok(
      Array.isArray(declared) && declared.length > 0,
      `@openceo/contracts declares no version for ${contract}`,
    );
    assert.ok(
      declared.includes(schema.properties.schemaVersion.const),
      `${contract} schema pins version ${schema.properties.schemaVersion.const}, which @openceo/contracts does not support`,
    );
  }

  assert.deepEqual(
    Object.keys(CONTRACT_SCHEMA_VERSIONS).sort(),
    Object.keys(schemas).sort(),
    "every wire contract needs both a JSON Schema and a declared version",
  );
});

test("the runtime event example is valid", () => {
  assert.deepEqual(validateRuntimeEvent(runtimeEvent), []);
});

test("runtime events reject unknown versions and extra properties", () => {
  const invalid = {
    ...runtimeEvent,
    schemaVersion: 2,
    secret: "must-not-pass",
  };
  const errors = validateRuntimeEvent(invalid);
  assert.ok(errors.some((error) => error.includes("schemaVersion")));
  assert.ok(
    errors.some((error) => error.includes("unsupported property secret")),
  );
});

test("runtime events require positive sequence and UTC timestamps", () => {
  const invalid = {
    ...runtimeEvent,
    sequence: 0,
    occurredAt: "2026-08-09T09:00:04+09:00",
  };
  const errors = validateRuntimeEvent(invalid);
  assert.ok(errors.some((error) => error.includes("positive integer")));
  assert.ok(errors.some((error) => error.includes("UTC date-time")));
});

test("the command example is valid", () => {
  assert.deepEqual(validateCommandEnvelope(command), []);
});

test("commands reject short idempotency keys and invalid actors", () => {
  const invalid = {
    ...command,
    idempotencyKey: "short",
    actor: {
      kind: "browser",
      id: command.actor.id,
    },
  };
  const errors = validateCommandEnvelope(invalid);
  assert.ok(errors.some((error) => error.includes("idempotencyKey")));
  assert.ok(errors.some((error) => error.includes("actor kind")));
});
