import assert from "node:assert/strict";
import test from "node:test";
import { ConfigurationError, isConfigurationError } from "./errors.ts";

test("the message lists every variable once, sorted, with no values", () => {
  const error = new ConfigurationError("INVALID_CONFIGURATION", [
    { variable: "OPENCEO_SANDBOX", expectation: "must be one of fake, live" },
    { variable: "OPENCEO_PROFILE", expectation: "is required" },
    { variable: "OPENCEO_SANDBOX", expectation: "must not be fake" },
  ]);

  assert.equal(error.name, "ConfigurationError");
  assert.equal(error.code, "INVALID_CONFIGURATION");
  assert.deepEqual(
    [...error.variables],
    ["OPENCEO_PROFILE", "OPENCEO_SANDBOX"],
  );
  assert.equal(
    error.message,
    "Configuration is invalid. Check these environment variables: OPENCEO_PROFILE, OPENCEO_SANDBOX.",
  );
});

test("each issue keeps its own expectation", () => {
  const error = new ConfigurationError("INVALID_CONFIGURATION", [
    { variable: "OPENCEO_SANDBOX", expectation: "must be one of fake, live" },
    { variable: "OPENCEO_SANDBOX", expectation: "must not be fake" },
  ]);

  assert.deepEqual(
    [...error.issues],
    [
      "OPENCEO_SANDBOX: must be one of fake, live",
      "OPENCEO_SANDBOX: must not be fake",
    ],
  );
});

test("the reported lists cannot be edited after construction", () => {
  const error = new ConfigurationError("INVALID_CONFIGURATION", [
    { variable: "OPENCEO_PROFILE", expectation: "is required" },
  ]);

  assert.throws(() => {
    (error.variables as string[]).push("OPENCEO_OTHER");
  }, TypeError);
  assert.throws(() => {
    (error.issues as string[]).push("injected");
  }, TypeError);
});

test("an unrelated error is not treated as a configuration error", () => {
  const values: unknown[] = [new Error("plain"), { code: "X" }, null];
  for (const value of values) {
    assert.equal(isConfigurationError(value), false);
  }
});
