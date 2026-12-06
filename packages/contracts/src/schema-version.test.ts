import assert from "node:assert/strict";
import test from "node:test";
import { ContractError, isContractError } from "./errors.ts";
import {
  assertSupportedSchemaVersion,
  CONTRACT_NAMES,
  isSupportedSchemaVersion,
  supportedSchemaVersions,
} from "./schema-version.ts";

function captureContractError(run: () => void): ContractError {
  try {
    run();
  } catch (error) {
    assert.ok(
      isContractError(error),
      `expected a ContractError, got ${String(error)}`,
    );
    return error;
  }
  throw new Error("Expected the call to throw a ContractError.");
}

test("every contract declares at least one supported version", () => {
  assert.ok(CONTRACT_NAMES.length > 0);
  for (const contract of CONTRACT_NAMES) {
    const versions = supportedSchemaVersions(contract);
    assert.ok(versions.length > 0, `${contract} has no supported version`);
    for (const version of versions) {
      assert.ok(Number.isInteger(version) && version >= 1);
    }
  }
});

test("a known version is accepted and an unknown version is not", () => {
  assert.equal(isSupportedSchemaVersion("runtimeEvent", 1), true);
  assert.equal(isSupportedSchemaVersion("runtimeEvent", 2), false);
});

test("a non-numeric version is rejected without coercion", () => {
  const values: unknown[] = ["1", null, undefined, true, { schemaVersion: 1 }];
  for (const value of values) {
    assert.equal(isSupportedSchemaVersion("commandEnvelope", value), false);
  }
});

test("asserting an unsupported version fails closed", () => {
  assert.doesNotThrow(() => {
    assertSupportedSchemaVersion("runtimeEvent", 1);
  });

  const error = captureContractError(() => {
    assertSupportedSchemaVersion("runtimeEvent", 99);
  });

  assert.equal(error.code, "UNSUPPORTED_SCHEMA_VERSION");
  assert.deepEqual(
    { ...error.details },
    {
      contract: "runtimeEvent",
      received: "99",
      supported: "1",
    },
  );
});

test("a malformed version is reported by type, not by value", () => {
  const error = captureContractError(() => {
    assertSupportedSchemaVersion("runtimeEvent", "an-untrusted-value");
  });

  assert.equal(error.details["received"], "string");
  assert.ok(!error.message.includes("an-untrusted-value"));
  assert.ok(!JSON.stringify(error.details).includes("an-untrusted-value"));
});

test("error details cannot be mutated after construction", () => {
  const error = new ContractError("EXAMPLE_CODE", "Example.", { key: "value" });
  assert.throws(() => {
    (error.details as Record<string, string>)["key"] = "changed";
  }, TypeError);
});
